use crate::models::{RobAction, SafetyIssue, SafetyReport, SafetySeverity};

pub const MAX_HW_FRAMES: usize = 510;
pub const MIN_SAFE_DURATION_MS: u16 = 40;
pub const MAX_SAFE_DURATION_MS: u16 = 1800;
pub const MAX_SERVO_POS: u16 = 1000;
pub const MAX_STEP_DELTA_WARNING: u16 = 320;
pub const NEUTRAL_POSE: [u16; 16] = [
    500, 387, 500, 593, 500, 575, 800, 724, 500, 612, 500, 406, 500, 425, 200, 275,
];

/// Audits a `.rob` action against documented Hiwonder sub-board and Tonybot hardware limits.
pub fn audit_rob_action(action: &RobAction) -> SafetyReport {
    let mut issues = Vec::new();
    let frame_count = action.frames.len();
    let total_duration_ms: u64 = action.frames.iter().map(|f| f.duration_ms as u64).sum();

    if frame_count == 0 {
        issues.push(SafetyIssue {
            severity: SafetySeverity::Error,
            frame_index: None,
            servo_id: None,
            code: "EMPTY_ACTION".to_string(),
            message: "动作帧数为 0，至少需要 1 个关键帧".to_string(),
        });
    }

    if frame_count > MAX_HW_FRAMES {
        issues.push(SafetyIssue {
            severity: SafetySeverity::Error,
            frame_index: Some(MAX_HW_FRAMES),
            servo_id: None,
            code: "FRAME_COUNT_OVER_LIMIT".to_string(),
            message: format!(
                "总帧数 {} 超过上位机舵机板 510 帧上限，请拆分或裁剪动作",
                frame_count
            ),
        });
    }

    for (idx, frame) in action.frames.iter().enumerate() {
        if frame.duration_ms < 20 || frame.duration_ms > 5000 {
            issues.push(SafetyIssue {
                severity: SafetySeverity::Error,
                frame_index: Some(idx),
                servo_id: None,
                code: "DURATION_OUT_OF_RANGE".to_string(),
                message: format!(
                    "第 {} 帧耗时 {}ms 超出允许区间 (建议 {}..{}ms)",
                    idx + 1,
                    frame.duration_ms,
                    MIN_SAFE_DURATION_MS,
                    MAX_SAFE_DURATION_MS
                ),
            });
        } else if frame.duration_ms < MIN_SAFE_DURATION_MS || frame.duration_ms > MAX_SAFE_DURATION_MS
        {
            issues.push(SafetyIssue {
                severity: SafetySeverity::Warning,
                frame_index: Some(idx),
                servo_id: None,
                code: "DURATION_ADVISORY".to_string(),
                message: format!(
                    "第 {} 帧耗时 {}ms 超出推荐区间 ({}..{}ms)",
                    idx + 1,
                    frame.duration_ms,
                    MIN_SAFE_DURATION_MS,
                    MAX_SAFE_DURATION_MS
                ),
            });
        }

        for (ch, &pos) in frame.pose.iter().enumerate() {
            if pos > MAX_SERVO_POS {
                issues.push(SafetyIssue {
                    severity: SafetySeverity::Error,
                    frame_index: Some(idx),
                    servo_id: Some((ch + 1) as u8),
                    code: "SERVO_OVER_1000".to_string(),
                    message: format!(
                        "第 {} 帧 ID{} 舵机值 {} 超过 0..1000 安全范围",
                        idx + 1,
                        ch + 1,
                        pos
                    ),
                });
            }
            if idx > 0 {
                let prev = action.frames[idx - 1].pose[ch];
                let delta = pos.abs_diff(prev);
                if delta > MAX_STEP_DELTA_WARNING && frame.duration_ms < 150 {
                    issues.push(SafetyIssue {
                        severity: SafetySeverity::Warning,
                        frame_index: Some(idx),
                        servo_id: Some((ch + 1) as u8),
                        code: "FAST_LARGE_JUMP".to_string(),
                        message: format!(
                            "第 {} 帧 ID{} 在 {}ms 内跳变 {}，存在机械冲击风险",
                            idx + 1,
                            ch + 1,
                            frame.duration_ms,
                            delta
                        ),
                    });
                }
            }
        }
    }

    if let (Some(first), Some(last)) = (action.frames.first(), action.frames.last()) {
        let start_diff = max_pose_diff(&first.pose, &NEUTRAL_POSE);
        let end_diff = max_pose_diff(&last.pose, &NEUTRAL_POSE);
        if start_diff > 40 {
            issues.push(SafetyIssue {
                severity: SafetySeverity::Warning,
                frame_index: Some(0),
                servo_id: None,
                code: "START_NOT_NEUTRAL".to_string(),
                message: format!(
                    "首帧与 Tonybot 0号立正最大偏差 {}，建议在开头留过渡帧",
                    start_diff
                ),
            });
        }
        if end_diff > 40 {
            issues.push(SafetyIssue {
                severity: SafetySeverity::Warning,
                frame_index: Some(action.frames.len() - 1),
                servo_id: None,
                code: "END_NOT_NEUTRAL".to_string(),
                message: format!(
                    "尾帧与 Tonybot 0号立正最大偏差 {}，建议收尾回到立正姿态",
                    end_diff
                ),
            });
        }
    }

    let error_count = issues
        .iter()
        .filter(|i| i.severity == SafetySeverity::Error)
        .count();
    let warning_count = issues
        .iter()
        .filter(|i| i.severity == SafetySeverity::Warning)
        .count();

    SafetyReport {
        safe: error_count == 0,
        frame_count,
        total_duration_ms,
        error_count,
        warning_count,
        issues,
    }
}

fn max_pose_diff(a: &[u16; 16], b: &[u16; 16]) -> u16 {
    a.iter()
        .zip(b.iter())
        .map(|(x, y)| x.abs_diff(*y))
        .max()
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{RobFrame, RobTag};
    use crate::rob_codec::default_filler_channels;

    #[test]
    fn detects_frame_limit_and_servo_bounds() {
        let bad = RobAction {
            name: "bad".to_string(),
            tag: RobTag::Plain,
            header_version: 2,
            header_reserved: 0,
            frames: vec![RobFrame {
                index: 0,
                duration_ms: 10,
                reserved_a: 0,
                reserved_b: 0,
                pose: [1200; 16],
                extra_channels: default_filler_channels(),
            }],
        };
        let report = audit_rob_action(&bad);
        assert!(!report.safe);
        assert!(report.error_count >= 17);
    }
}

