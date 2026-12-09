use crate::error::{CoreError, Result};
use crate::models::{OfficialActionFull, RobAction, RobFrame, RobTag, SpliceSegmentInput};

pub const HEADER_SIZE: usize = 16;
pub const FRAME_SIZE: usize = 248;
pub const FRAME_MARKER: u16 = 0x5555;
pub const ACTIVE_SERVOS: usize = 16;
pub const TOTAL_CHANNELS: usize = 40;

const MAGIC: &[u8; 6] = b"ACT-40";
const EYPT_TAG: &[u8; 4] = b"EYPT";
const TEA_DELTA: u32 = 0x9E37_79B9;
const TEA_ROUNDS: u32 = 32;
const TEA_KEY: [u32; 4] = [0x0000_3D09, 0x0000_0017, 0x0000_1CCD, 0x3B7B_8488];

pub fn tea_encrypt_block(v: &mut [u32; 2]) {
    let mut v0 = v[0];
    let mut v1 = v[1];
    let mut sum: u32 = 0;
    for _ in 0..TEA_ROUNDS {
        sum = sum.wrapping_add(TEA_DELTA);
        v0 = v0.wrapping_add(
            ((v1 << 4).wrapping_add(TEA_KEY[0]))
                ^ (v1.wrapping_add(sum))
                ^ ((v1 >> 5).wrapping_add(TEA_KEY[1])),
        );
        v1 = v1.wrapping_add(
            ((v0 << 4).wrapping_add(TEA_KEY[2]))
                ^ (v0.wrapping_add(sum))
                ^ ((v0 >> 5).wrapping_add(TEA_KEY[3])),
        );
    }
    v[0] = v0;
    v[1] = v1;
}

pub fn tea_decrypt_block(v: &mut [u32; 2]) {
    let mut v0 = v[0];
    let mut v1 = v[1];
    let mut sum: u32 = TEA_DELTA.wrapping_mul(TEA_ROUNDS);
    for _ in 0..TEA_ROUNDS {
        v1 = v1.wrapping_sub(
            ((v0 << 4).wrapping_add(TEA_KEY[2]))
                ^ (v0.wrapping_add(sum))
                ^ ((v0 >> 5).wrapping_add(TEA_KEY[3])),
        );
        v0 = v0.wrapping_sub(
            ((v1 << 4).wrapping_add(TEA_KEY[0]))
                ^ (v1.wrapping_add(sum))
                ^ ((v1 >> 5).wrapping_add(TEA_KEY[1])),
        );
        sum = sum.wrapping_sub(TEA_DELTA);
    }
    v[0] = v0;
    v[1] = v1;
}

fn transform_payload(payload: &mut [u8], encrypt: bool) -> Result<()> {
    if payload.len() % 8 != 0 {
        return Err(CoreError::Codec(format!(
            "TEA payload length {} is not a multiple of 8",
            payload.len()
        )));
    }
    for chunk in payload.chunks_exact_mut(8) {
        let mut v = [
            u32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]),
            u32::from_le_bytes([chunk[4], chunk[5], chunk[6], chunk[7]]),
        ];
        if encrypt {
            tea_encrypt_block(&mut v);
        } else {
            tea_decrypt_block(&mut v);
        }
        chunk[0..4].copy_from_slice(&v[0].to_le_bytes());
        chunk[4..8].copy_from_slice(&v[1].to_le_bytes());
    }
    Ok(())
}

fn read_u16_le(buf: &[u8], offset: usize) -> u16 {
    u16::from_le_bytes([buf[offset], buf[offset + 1]])
}

pub fn parse_rob_bytes(bytes: &[u8], name: &str) -> Result<RobAction> {
    if bytes.len() < HEADER_SIZE {
        return Err(CoreError::Codec(format!(
            "File too small ({} bytes, minimum 16)",
            bytes.len()
        )));
    }
    if &bytes[0..6] != MAGIC {
        return Err(CoreError::Codec(
            "Invalid .rob header magic (expected ACT-40)".to_string(),
        ));
    }

    let frame_count = read_u16_le(bytes, 6) as usize;
    let tag_slice: [u8; 4] = bytes[8..12].try_into().map_err(|_| {
        CoreError::Codec("Invalid ACT-40 tag slice length".to_string())
    })?;
    let tag = match &tag_slice {
        b"\x00\x00\x00\x00" => RobTag::Plain,
        b"EYPT" => RobTag::Eypt,
        other => {
            return Err(CoreError::Codec(format!(
                "Unsupported ACT-40 tag bytes: {:02X?}",
                other
            )));
        }
    };
    let header_version = read_u16_le(bytes, 12);
    let header_reserved = read_u16_le(bytes, 14);

    let expected_len = HEADER_SIZE + frame_count * FRAME_SIZE;
    if bytes.len() != expected_len {
        return Err(CoreError::Codec(format!(
            "Length mismatch: expected {} bytes for {} frames, got {}",
            expected_len,
            frame_count,
            bytes.len()
        )));
    }

    let mut payload = bytes[HEADER_SIZE..].to_vec();
    if tag == RobTag::Eypt {
        transform_payload(&mut payload, false)?;
    }

    let mut frames = Vec::with_capacity(frame_count);
    for idx in 0..frame_count {
        let fb = &payload[idx * FRAME_SIZE..(idx + 1) * FRAME_SIZE];
        let duration_ms = read_u16_le(fb, 0);
        let marker = read_u16_le(fb, 2);
        // The original TypeScript exporter left these bytes and the file version at zero.
        let legacy_web_frame = header_version == 0 && header_reserved == 0 && marker == 0;
        if marker != FRAME_MARKER && !legacy_web_frame {
            return Err(CoreError::Codec(format!(
                "Frame {} invalid marker 0x{:04X} (expected 0x5555)",
                idx, marker
            )));
        }
        let reserved_a = read_u16_le(fb, 4);
        let reserved_b = read_u16_le(fb, 6);

        let mut pose = [0u16; ACTIVE_SERVOS];
        let mut extra_channels = Vec::with_capacity(TOTAL_CHANNELS - ACTIVE_SERVOS);
        for ch in 0..TOTAL_CHANNELS {
            let base = 8 + ch * 6;
            let w0 = read_u16_le(fb, base);
            let w1 = read_u16_le(fb, base + 2);
            let w2 = read_u16_le(fb, base + 4);
            if ch < ACTIVE_SERVOS {
                pose[ch] = w0;
            } else {
                extra_channels.push([w0, w1, w2]);
            }
        }

        frames.push(RobFrame {
            index: idx,
            duration_ms,
            reserved_a,
            reserved_b,
            pose,
            extra_channels,
        });
    }

    Ok(RobAction {
        name: name.to_string(),
        tag,
        header_version,
        header_reserved,
        frames,
    })
}

pub fn encode_rob_bytes(action: &RobAction, encrypt_eypt: bool) -> Result<Vec<u8>> {
    if action.frames.len() > u16::MAX as usize {
        return Err(CoreError::Validation("Frame count exceeds u16::MAX".to_string()));
    }
    let frame_count = action.frames.len();
    let mut out = Vec::with_capacity(HEADER_SIZE + frame_count * FRAME_SIZE);

    out.extend_from_slice(MAGIC);
    out.extend_from_slice(&(frame_count as u16).to_le_bytes());
    if encrypt_eypt {
        out.extend_from_slice(EYPT_TAG);
    } else {
        out.extend_from_slice(&[0u8; 4]);
    }
    out.extend_from_slice(&action.header_version.to_le_bytes());
    out.extend_from_slice(&action.header_reserved.to_le_bytes());

    let mut payload = Vec::with_capacity(frame_count * FRAME_SIZE);
    for frame in &action.frames {
        payload.extend_from_slice(&frame.duration_ms.to_le_bytes());
        payload.extend_from_slice(&FRAME_MARKER.to_le_bytes());
        payload.extend_from_slice(&frame.reserved_a.to_le_bytes());
        payload.extend_from_slice(&frame.reserved_b.to_le_bytes());

        for ch in 0..TOTAL_CHANNELS {
            if ch < ACTIVE_SERVOS {
                payload.extend_from_slice(&frame.pose[ch].to_le_bytes());
                payload.extend_from_slice(&0u16.to_le_bytes());
                payload.extend_from_slice(&0u16.to_le_bytes());
            } else {
                let extra_idx = ch - ACTIVE_SERVOS;
                let words = frame
                    .extra_channels
                    .get(extra_idx)
                    .copied()
                    .unwrap_or([FRAME_MARKER, 0, 0]);
                payload.extend_from_slice(&words[0].to_le_bytes());
                payload.extend_from_slice(&words[1].to_le_bytes());
                payload.extend_from_slice(&words[2].to_le_bytes());
            }
        }
    }

    if encrypt_eypt {
        transform_payload(&mut payload, true)?;
    }

    out.extend_from_slice(&payload);
    Ok(out)
}

pub fn default_filler_channels() -> Vec<[u16; 3]> {
    vec![[FRAME_MARKER, 0, 0]; TOTAL_CHANNELS - ACTIVE_SERVOS]
}

pub fn official_to_rob_action(official: &OfficialActionFull) -> RobAction {
    let frames = official
        .frames
        .iter()
        .enumerate()
        .map(|(i, f)| RobFrame {
            index: i,
            duration_ms: f.duration,
            reserved_a: 0,
            reserved_b: 0,
            pose: f.pose,
            extra_channels: default_filler_channels(),
        })
        .collect();
    RobAction {
        name: official.name.clone(),
        tag: RobTag::Plain,
        header_version: 2,
        header_reserved: 0,
        frames,
    }
}

pub fn splice_official_segments(
    name: &str,
    segments: &[(OfficialActionFull, SpliceSegmentInput)],
) -> Result<RobAction> {
    if segments.is_empty() {
        return Err(CoreError::Validation(
            "Splice requires at least one segment".to_string(),
        ));
    }

    let mut frames = Vec::new();
    for (official, spec) in segments {
        let repeat = spec.repeat.max(1).min(50);
        let speed = if spec.speed_scale <= 0.0 {
            1.0
        } else {
            spec.speed_scale.clamp(0.25, 4.0)
        };
        for _ in 0..repeat {
            for f in &official.frames {
                let scaled = ((f.duration as f32) / speed).round() as i64;
                let duration_ms = scaled.clamp(20, 5000) as u16;
                frames.push(RobFrame {
                    index: frames.len(),
                    duration_ms,
                    reserved_a: 0,
                    reserved_b: 0,
                    pose: f.pose,
                    extra_channels: default_filler_channels(),
                });
            }
        }
    }

    Ok(RobAction {
        name: name.to_string(),
        tag: RobTag::Plain,
        header_version: 2,
        header_reserved: 0,
        frames,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn imports_legacy_web_actions_and_reexports_canonical_markers() {
        let bytes = include_bytes!("../../../../../../custom-actions/巧劲-科目三.rob");
        assert_eq!(&bytes[12..16], &[0; 4]);
        assert_eq!(read_u16_le(bytes, HEADER_SIZE + 2), 0);
        let plain = parse_rob_bytes(bytes, "巧劲-科目三").unwrap();
        assert_eq!(plain.frames.len(), 65);
        assert_eq!(plain.frames[0].duration_ms, read_u16_le(bytes, HEADER_SIZE));
        assert_eq!(plain.frames[0].pose[0], read_u16_le(bytes, HEADER_SIZE + 8));

        let mut encrypted = bytes.to_vec();
        encrypted[8..12].copy_from_slice(EYPT_TAG);
        transform_payload(&mut encrypted[HEADER_SIZE..], true).unwrap();
        let eypt = parse_rob_bytes(&encrypted, "legacy-encrypted").unwrap();
        assert_eq!(eypt.tag, RobTag::Eypt);
        assert_eq!(eypt.frames[0].pose, plain.frames[0].pose);

        let canonical = encode_rob_bytes(&plain, false).unwrap();
        for frame in canonical[HEADER_SIZE..].chunks_exact(FRAME_SIZE) {
            assert_eq!(read_u16_le(frame, 2), FRAME_MARKER);
        }

        let mut invalid = bytes.to_vec();
        invalid[HEADER_SIZE + 2] = 1;
        assert!(parse_rob_bytes(&invalid, "invalid-marker").is_err());
        invalid[HEADER_SIZE + 2] = 0;
        invalid[12] = 2;
        assert!(parse_rob_bytes(&invalid, "nonlegacy-zero-marker").is_err());
    }

    #[test]
    fn tea_block_roundtrip_and_rob_codec_roundtrip() {
        let orig_block = [0x1234_5678, 0x9ABC_DEF0];
        let mut block = orig_block;
        tea_encrypt_block(&mut block);
        assert_ne!(block, orig_block);
        tea_decrypt_block(&mut block);
        assert_eq!(block, orig_block);

        let action = RobAction {
            name: "test-stand".to_string(),
            tag: RobTag::Plain,
            header_version: 2,
            header_reserved: 0,
            frames: vec![RobFrame {
                index: 0,
                duration_ms: 500,
                reserved_a: 0,
                reserved_b: 0,
                pose: [
                    500, 387, 500, 593, 500, 575, 800, 724, 500, 612, 500, 406, 500, 425, 200,
                    275,
                ],
                extra_channels: default_filler_channels(),
            }],
        };

        let plain_bytes = encode_rob_bytes(&action, false).unwrap();
        assert_eq!(plain_bytes.len(), HEADER_SIZE + FRAME_SIZE);
        let parsed_plain = parse_rob_bytes(&plain_bytes, "plain").unwrap();
        assert_eq!(parsed_plain.tag, RobTag::Plain);
        assert_eq!(parsed_plain.frames[0].pose, action.frames[0].pose);

        let eypt_bytes = encode_rob_bytes(&action, true).unwrap();
        assert_eq!(&eypt_bytes[8..12], b"EYPT");
        assert_ne!(&eypt_bytes[16..], &plain_bytes[16..]);

        let parsed_eypt = parse_rob_bytes(&eypt_bytes, "eypt").unwrap();
        assert_eq!(parsed_eypt.tag, RobTag::Eypt);
        assert_eq!(parsed_eypt.frames[0].duration_ms, 500);
        assert_eq!(parsed_eypt.frames[0].pose, action.frames[0].pose);
    }
}
