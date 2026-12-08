use crate::error::{CoreError, Result};
use crate::fleet_udp::{dispatch_command, emergency_stop};
use crate::models::{
    CueProgram, CueRunReport, CueStepExecutionLog, DeviceRosterItem, DispatchTarget,
};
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
    for step in &program.steps {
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

pub fn resolve_targets_for_step(
    target_group: &str,
    roster: &[DeviceRosterItem],
) -> Vec<DispatchTarget> {
    roster
        .iter()
        .filter(|d| d.enabled)
        .filter(|d| {
            target_group == "ALL" || d.group_tag == target_group || d.alias == target_group
        })
        .map(|d| {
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
        })
        .collect()
}

pub fn play_cue_program(
    program: &CueProgram,
    roster: &[DeviceRosterItem],
    abort_flag: &Arc<AtomicBool>,
) -> Result<CueRunReport> {
    validate_cue_program(program, roster)?;

    let mut sorted_steps = program.steps.clone();
    sorted_steps.sort_by_key(|s| s.offset_ms);

    let start = Instant::now();
    let mut logs = Vec::with_capacity(sorted_steps.len());

    for step in &sorted_steps {
        loop {
            if abort_flag.load(Ordering::SeqCst) {
                let all_targets = resolve_targets_for_step("ALL", roster);
                let _ = emergency_stop(&all_targets);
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

        let targets = resolve_targets_for_step(&step.target_group, roster);
        let dispatches = dispatch_command(&targets, step.action, step.action_type)?;
        logs.push(CueStepExecutionLog {
            step_id: step.id.clone(),
            label: step.label.clone(),
            offset_ms: start.elapsed().as_millis() as u64,
            dispatches,
        });
    }

    Ok(CueRunReport {
        program_id: program.id.clone(),
        program_name: program.name.clone(),
        aborted: false,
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
                    hold_ms: 1200,
                },
                CueStep {
                    id: "s2".to_string(),
                    label: "前排挥手".to_string(),
                    offset_ms: 1500,
                    action: 12,
                    action_type: 1,
                    target_group: "front".to_string(),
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
}

