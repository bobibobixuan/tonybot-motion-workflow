use crate::error::{CoreError, Result};
use crate::fleet_udp::{dispatch_command, emergency_stop};
use crate::models::{
    CueProgram, CueRunReport, CueStepExecutionLog, DeviceRosterItem, DispatchTarget, RobotModel,
};
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};

pub fn validate_cue_program(program: &CueProgram, roster: &[DeviceRosterItem]) -> Result<u64> {
    if program.steps.is_empty() {
        return Err(CoreError::Validation(
            "Cue program must contain at least 1 step".to_string(),
        ));
    }
    let enabled_count = roster.iter().filter(|d| d.enabled).count();
    if enabled_count == 0 {
        return Err(CoreError::Validation(
            "No enabled robots in fleet roster".to_string(),
        ));
    }

    let mut max_end_ms = 0u64;
    let mut steps: Vec<_> = program.steps.iter().collect();
    steps.sort_by_key(|step| step.offset_ms);
    let exact_plan = steps.iter().any(|step| step.target_uids.is_some());
    let mut end_by_uid = HashMap::new();
    for step in steps {
        if exact_plan {
            let uids = step.target_uids.as_deref().unwrap_or_default();
            validate_exact_cue_step(
                uids,
                Some(step.action),
                step.offset_ms,
                step.hold_ms,
                &mut end_by_uid,
            )?;
            let targets = resolve_exact_cue_robots(uids, roster)?;
            if targets
                .iter()
                .any(|robot| dispatch_target(robot).copies == 0)
            {
                return Err(CoreError::Validation(
                    "Formation target has a UDP calibration mismatch".into(),
                ));
            }
            max_end_ms = max_end_ms.max(step.offset_ms.saturating_add(step.hold_ms));
            continue;
        }
        if step.target_group != "ALL" {
            let matches = roster.iter().any(|d| {
                d.enabled && (d.group_tag == step.target_group || d.alias == step.target_group)
            });
            if !matches {
                return Err(CoreError::Validation(format!(
                    "Step `{}` targets `{}`, which matches no enabled robot",
                    step.label, step.target_group
                )));
            }
        }
        max_end_ms = max_end_ms.max(step.offset_ms.saturating_add(step.hold_ms));
    }
    Ok(max_end_ms)
}

pub(crate) fn validate_exact_cue_step<'a>(
    uids: &'a [String],
    action: Option<i32>,
    offset: u64,
    hold: u64,
    end_by_uid: &mut HashMap<&'a str, u64>,
) -> Result<()> {
    if uids.is_empty() || !matches!(action, Some(0 | 9 | 10 | 19 | 27 | 48)) || hold == 0 {
        return Err(CoreError::Validation(
            "Formation step requires bound Tonybots and a supported board action".into(),
        ));
    }
    let end = offset
        .checked_add(hold)
        .ok_or_else(|| CoreError::Validation("Invalid formation timing".into()))?;
    for uid in uids {
        if end_by_uid
            .insert(uid, end)
            .is_some_and(|previous_end| previous_end > offset)
        {
            return Err(CoreError::Validation(format!(
                "Formation steps overlap for target {uid}"
            )));
        }
    }
    Ok(())
}

pub(crate) fn resolve_exact_cue_robots<'a>(
    uids: &[String],
    roster: &'a [DeviceRosterItem],
) -> Result<Vec<&'a DeviceRosterItem>> {
    let mut addresses = HashSet::new();
    uids.iter()
        .map(|uid| {
            let mut matches = roster.iter().filter(|robot| robot.uid == *uid);
            let robot = matches.next().filter(|robot| {
                robot.enabled
                    && robot.model == RobotModel::Tonybot
                    && robot.ip.parse::<std::net::Ipv4Addr>().is_ok_and(|ip| {
                        !ip.is_unspecified()
                            && !ip.is_broadcast()
                            && !ip.is_multicast()
                            && addresses.insert(ip)
                    })
            });
            match (robot, matches.next()) {
                (Some(robot), None) => Ok(robot),
                _ => Err(CoreError::Validation(format!(
                    "Invalid or duplicate Tonybot target {uid}"
                ))),
            }
        })
        .collect()
}

pub fn resolve_targets_for_step(
    target_group: &str,
    roster: &[DeviceRosterItem],
) -> Vec<DispatchTarget> {
    roster
        .iter()
        .filter(|d| d.enabled)
        .filter(|d| target_group == "ALL" || d.group_tag == target_group || d.alias == target_group)
        .map(dispatch_target)
        .collect()
}

fn dispatch_target(d: &DeviceRosterItem) -> DispatchTarget {
    let (copies, delay_ms) = d
        .last_calibration
        .as_ref()
        .map(|c| {
            if c.recommended_plan.copies == 0 && c.status == "device-mismatch" {
                (0, 0)
            } else if c.recommended_plan.copies == 0 {
                (1, 50)
            } else {
                (c.recommended_plan.copies, c.recommended_plan.delay_ms)
            }
        })
        .unwrap_or((1, 50));

    DispatchTarget {
        ip: d.ip.clone(),
        alias: d.alias.clone(),
        model: d.model,
        copies,
        delay_ms,
    }
}

pub fn play_cue_program(
    program: &CueProgram,
    roster: &[DeviceRosterItem],
    abort_flag: &Arc<AtomicBool>,
) -> Result<CueRunReport> {
    let end_ms = validate_cue_program(program, roster)?;

    let mut sorted_steps = program.steps.clone();
    sorted_steps.sort_by_key(|s| s.offset_ms);
    let exact_plan = sorted_steps.iter().any(|step| step.target_uids.is_some());
    let mut stop_targets = resolve_targets_for_step("ALL", roster);
    if exact_plan {
        let mut uids: Vec<_> = sorted_steps
            .iter()
            .filter_map(|step| step.target_uids.as_ref())
            .flatten()
            .cloned()
            .collect();
        uids.sort();
        uids.dedup();
        stop_targets = resolve_exact_cue_robots(&uids, roster)?
            .into_iter()
            .map(dispatch_target)
            .collect();
    }

    let start = Instant::now();
    let mut logs = Vec::with_capacity(sorted_steps.len());

    let mut aborted = false;
    for step in &sorted_steps {
        loop {
            if abort_flag.load(Ordering::SeqCst) {
                let _ = emergency_stop(&stop_targets);
                return Ok(CueRunReport {
                    program_id: program.id.clone(),
                    program_name: program.name.clone(),
                    aborted: true,
                    executed_steps: logs,
                    total_elapsed_ms: start.elapsed().as_millis() as u64,
                });
            }
            let elapsed = start.elapsed().as_millis() as u64;
            if elapsed >= step.offset_ms {
                break;
            }
            let remaining = (step.offset_ms - elapsed).min(50);
            thread::sleep(Duration::from_millis(remaining));
        }

        let targets = match &step.target_uids {
            Some(uids) => resolve_exact_cue_robots(uids, roster)?
                .into_iter()
                .map(dispatch_target)
                .collect(),
            None => resolve_targets_for_step(&step.target_group, roster),
        };
        let dispatches = match dispatch_command(&targets, step.action, step.action_type) {
            Ok(dispatches) => dispatches,
            Err(err) => {
                if exact_plan {
                    let _ = emergency_stop(&stop_targets);
                }
                return Err(err);
            }
        };
        let failed =
            dispatches.len() != targets.len() || dispatches.iter().any(|dispatch| !dispatch.ok);
        logs.push(CueStepExecutionLog {
            step_id: step.id.clone(),
            label: step.label.clone(),
            offset_ms: start.elapsed().as_millis() as u64,
            dispatches,
        });
        if exact_plan && failed {
            aborted = true;
            break;
        }
    }
    if exact_plan {
        while !aborted && start.elapsed().as_millis() < end_ms as u128 {
            aborted = abort_flag.load(Ordering::SeqCst);
            if !aborted {
                thread::sleep(Duration::from_millis(20));
            }
        }
        aborted |= abort_flag.load(Ordering::SeqCst);
        if aborted {
            let _ = emergency_stop(&stop_targets);
        }
    }

    Ok(CueRunReport {
        program_id: program.id.clone(),
        program_name: program.name.clone(),
        aborted,
        executed_steps: logs,
        total_elapsed_ms: start.elapsed().as_millis() as u64,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{CueStep, RobotModel};

    fn sample_roster() -> Vec<DeviceRosterItem> {
        vec![
            DeviceRosterItem {
                uid: "r1".to_string(),
                alias: "lead-01".to_string(),
                model: RobotModel::Tonybot,
                ip: "192.168.1.101".to_string(),
                esp32_id: Some("tonybot_A1".to_string()),
                serial_port_hint: None,
                group_tag: "front".to_string(),
                enabled: true,
                last_calibration: None,
                updated_at: "2026-11-12T00:00:00Z".to_string(),
            },
            DeviceRosterItem {
                uid: "r2".to_string(),
                alias: "wing-02".to_string(),
                model: RobotModel::Tonybot,
                ip: "192.168.1.102".to_string(),
                esp32_id: Some("tonybot_B2".to_string()),
                serial_port_hint: None,
                group_tag: "back".to_string(),
                enabled: true,
                last_calibration: None,
                updated_at: "2026-11-12T00:00:00Z".to_string(),
            },
        ]
    }

    #[test]
    fn validates_and_resolves_group_targets() {
        let roster = sample_roster();
        let prog = CueProgram {
            id: "c1".to_string(),
            name: "开场齐舞".to_string(),
            model: RobotModel::Tonybot,
            description: "".to_string(),
            steps: vec![
                CueStep {
                    id: "s1".to_string(),
                    label: "立正".to_string(),
                    offset_ms: 0,
                    action: 0,
                    action_type: 1,
                    target_group: "ALL".to_string(),
                    target_uids: None,
                    hold_ms: 1200,
                },
                CueStep {
                    id: "s2".to_string(),
                    label: "前排挥手".to_string(),
                    offset_ms: 1500,
                    action: 12,
                    action_type: 1,
                    target_group: "front".to_string(),
                    target_uids: None,
                    hold_ms: 2000,
                },
            ],
            updated_at: "2026-11-12T00:00:00Z".to_string(),
        };

        let total = validate_cue_program(&prog, &roster).unwrap();
        assert_eq!(total, 3500);
        let front_targets = resolve_targets_for_step("front", &roster);
        assert_eq!(front_targets.len(), 1);
        assert_eq!(front_targets[0].alias, "lead-01");
    }

    #[test]
    fn exact_formation_targets_never_fall_back_to_roster_group_or_alias() {
        let mut roster = sample_roster();
        roster[1].alias = "r1".into();
        roster[1].group_tag = "ALL".into();
        let uids = vec!["r1".to_string()];
        let exact = resolve_exact_cue_robots(&uids, &roster).unwrap();
        assert_eq!(exact.len(), 1);
        assert_eq!(exact[0].ip, roster[0].ip);

        let mut end_by_uid = HashMap::new();
        validate_exact_cue_step(&uids, Some(9), 0, 800, &mut end_by_uid).unwrap();
        assert!(validate_exact_cue_step(&uids, Some(10), 799, 800, &mut end_by_uid).is_err());
        assert!(validate_exact_cue_step(&[], Some(9), 900, 800, &mut end_by_uid).is_err());
        assert!(validate_exact_cue_step(&uids, Some(17), 900, 800, &mut end_by_uid).is_err());

        roster[0].enabled = false;
        assert!(resolve_exact_cue_robots(&uids, &roster).is_err());
        roster[0].enabled = true;
        roster[1].ip = roster[0].ip.clone();
        assert!(resolve_exact_cue_robots(&["r1".into(), "r2".into()], &roster).is_err());
        roster[0].ip = "255.255.255.255".into();
        assert!(resolve_exact_cue_robots(&uids, &roster).is_err());
    }
}
