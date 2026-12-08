import React from "react";
import { motion } from "framer-motion";
import type { ServoMapDocument } from "../types/studio";

interface Props {
  pose: number[]; // 16 values (0..1000)
  servoMap: ServoMapDocument;
  selectedServoChannel?: number;
  onSelectServo?: (channel: number) => void;
  className?: string;
}

// Convert servo value (0..1000) to angle in degrees relative to neutral 500
function toAngle(val: number, neutral = 500, sign = 1, maxDeg = 85): number {
  const norm = (val - neutral) / 500;
  return Math.max(-maxDeg, Math.min(maxDeg, norm * maxDeg * sign));
}

export const KinematicPuppet2D: React.FC<Props> = ({
  pose,
  selectedServoChannel,
  onSelectServo,
  className = "",
}) => {
  // Servo angles mapping for 16 channels (0-indexed channel 0..15 -> servo ID 1..16)
  // Right Leg: ID 1~5 (channel 0~4)
  // Left Arm:  ID 6~8 (channel 5~7)
  // Left Leg:  ID 9~13 (channel 8~12)
  // Right Arm: ID 14~16 (channel 13~15)
  const rArmShoulderPitch = toAngle(pose[13] ?? 500, 500, 1, 90);
  const rArmShoulderRoll = toAngle(pose[14] ?? 500, 500, 1, 60);
  const rArmElbow = toAngle(pose[15] ?? 500, 500, -1, 100);

  const lArmShoulderPitch = toAngle(pose[5] ?? 500, 500, -1, 90);
  const lArmShoulderRoll = toAngle(pose[6] ?? 500, 500, -1, 60);
  const lArmElbow = toAngle(pose[7] ?? 500, 500, 1, 100);

  const rLegHipPitch = toAngle(pose[2] ?? 500, 500, 1, 65);
  const rLegKnee = toAngle(pose[3] ?? 500, 500, -1, 90);
  const rLegAnkle = toAngle(pose[4] ?? 500, 500, 1, 45);

  const lLegHipPitch = toAngle(pose[10] ?? 500, 500, -1, 65);
  const lLegKnee = toAngle(pose[11] ?? 500, 500, 1, 90);
  const lLegAnkle = toAngle(pose[12] ?? 500, 500, -1, 45);

  const isSelected = (channel: number) => selectedServoChannel === channel;

  return (
    <div className={`relative flex flex-col items-center justify-center p-3 select-none ${className}`}>
      {/* Top Tag */}
      <div className="absolute top-2 left-3 flex items-center gap-1.5 text-[10px] font-mono tracking-wider text-sky-400/80 uppercase">
        <span className="w-1.5 h-1.5 rounded-full bg-sky-400 animate-pulse" />
        Kinematic Silhouette · 16 DOF
      </div>

      <svg
        viewBox="0 0 340 380"
        className="w-full max-w-[280px] h-auto drop-shadow-[0_0_25px_rgba(56,189,248,0.15)]"
      >
        <defs>
          <linearGradient id="cyberArmorGrad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#0f172a" />
            <stop offset="100%" stopColor="#1e293b" />
          </linearGradient>
          <linearGradient id="coreReactorGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#38bdf8" />
            <stop offset="100%" stopColor="#0284c7" />
          </linearGradient>
          <filter id="neonGlow" x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur stdDeviation="3" result="blur" />
            <feComposite in="SourceGraphic" in2="blur" operator="over" />
          </filter>
        </defs>

        {/* Ground grid shadow */}
        <ellipse cx="170" cy="355" rx="90" ry="14" fill="rgba(14, 165, 233, 0.08)" />

        {/* === TORSO & PELVIS (Base Origin x=170, y=140) === */}
        {/* Chest Plate */}
        <g id="torso">
          <polygon
            points="145,95 195,95 205,145 135,145"
            fill="url(#cyberArmorGrad)"
            stroke="#38bdf8"
            strokeWidth="2"
            strokeOpacity="0.7"
          />
          {/* Reactor Core */}
          <circle
            cx="170"
            cy="118"
            r="8"
            fill="url(#coreReactorGrad)"
            filter="url(#neonGlow)"
            className="animate-pulse"
          />
          {/* Pelvis */}
          <polygon
            points="140,145 200,145 185,175 155,175"
            fill="#0f172a"
            stroke="#64748b"
            strokeWidth="1.5"
          />
        </g>

        {/* === HEAD (Origin x=170, y=95) === */}
        <g id="head">
          <rect
            x="152"
            y="55"
            width="36"
            height="35"
            rx="6"
            fill="#0f172a"
            stroke="#38bdf8"
            strokeWidth="2"
          />
          {/* Visor */}
          <rect
            x="157"
            y="65"
            width="26"
            height="7"
            rx="2"
            fill="#38bdf8"
            filter="url(#neonGlow)"
          />
          {/* Antennas */}
          <line x1="156" y1="55" x2="150" y2="42" stroke="#38bdf8" strokeWidth="2" />
          <line x1="184" y1="55" x2="190" y2="42" stroke="#38bdf8" strokeWidth="2" />
        </g>

        {/* === RIGHT ARM (Viewer Left) Servos 14, 15, 16 (Channels 13, 14, 15) === */}
        <motion.g
          id="right-shoulder"
          style={{ originX: "135px", originY: "105px" }}
          animate={{ rotate: rArmShoulderPitch + rArmShoulderRoll * 0.5 }}
          transition={{ type: "spring", stiffness: 260, damping: 22 }}
          onClick={() => onSelectServo?.(13)}
          className="cursor-pointer"
        >
          {/* Shoulder Joint Circle */}
          <circle
            cx="135"
            cy="105"
            r="9"
            fill={isSelected(13) ? "#38bdf8" : "#1e293b"}
            stroke="#38bdf8"
            strokeWidth="2"
          />
          {/* Upper Arm Bone */}
          <line x1="135" y1="105" x2="105" y2="135" stroke="#38bdf8" strokeWidth="6" strokeLinecap="round" />

          {/* Elbow Joint & Forearm */}
          <motion.g
            id="right-elbow"
            style={{ originX: "105px", originY: "135px" }}
            animate={{ rotate: rArmElbow }}
            transition={{ type: "spring", stiffness: 260, damping: 22 }}
            onClick={(e) => {
              e.stopPropagation();
              onSelectServo?.(15);
            }}
          >
            <circle
              cx="105"
              cy="135"
              r="7"
              fill={isSelected(15) ? "#38bdf8" : "#0f172a"}
              stroke="#38bdf8"
              strokeWidth="2"
            />
            {/* Forearm */}
            <line x1="105" y1="135" x2="80" y2="165" stroke="#38bdf8" strokeWidth="5" strokeLinecap="round" />
            {/* Hand */}
            <rect x="74" y="162" width="10" height="12" rx="3" fill="#38bdf8" />
          </motion.g>
        </motion.g>

        {/* === LEFT ARM (Viewer Right) Servos 6, 7, 8 (Channels 5, 6, 7) === */}
        <motion.g
          id="left-shoulder"
          style={{ originX: "205px", originY: "105px" }}
          animate={{ rotate: lArmShoulderPitch + lArmShoulderRoll * 0.5 }}
          transition={{ type: "spring", stiffness: 260, damping: 22 }}
          onClick={() => onSelectServo?.(5)}
          className="cursor-pointer"
        >
          {/* Shoulder Joint */}
          <circle
            cx="205"
            cy="105"
            r="9"
            fill={isSelected(5) ? "#a855f7" : "#1e293b"}
            stroke="#a855f7"
            strokeWidth="2"
          />
          {/* Upper Arm Bone */}
          <line x1="205" y1="105" x2="235" y2="135" stroke="#a855f7" strokeWidth="6" strokeLinecap="round" />

          {/* Elbow Joint & Forearm */}
          <motion.g
            id="left-elbow"
            style={{ originX: "235px", originY: "135px" }}
            animate={{ rotate: lArmElbow }}
            transition={{ type: "spring", stiffness: 260, damping: 22 }}
            onClick={(e) => {
              e.stopPropagation();
              onSelectServo?.(7);
            }}
          >
            <circle
              cx="235"
              cy="135"
              r="7"
              fill={isSelected(7) ? "#a855f7" : "#0f172a"}
              stroke="#a855f7"
              strokeWidth="2"
            />
            {/* Forearm */}
            <line x1="235" y1="135" x2="260" y2="165" stroke="#a855f7" strokeWidth="5" strokeLinecap="round" />
            {/* Hand */}
            <rect x="256" y="162" width="10" height="12" rx="3" fill="#a855f7" />
          </motion.g>
        </motion.g>

        {/* === RIGHT LEG (Viewer Left) Servos 1, 2, 3, 4, 5 (Channels 0..4) === */}
        <motion.g
          id="right-hip"
          style={{ originX: "155px", originY: "175px" }}
          animate={{ rotate: rLegHipPitch }}
          transition={{ type: "spring", stiffness: 260, damping: 22 }}
          onClick={() => onSelectServo?.(2)}
          className="cursor-pointer"
        >
          {/* Hip Joint */}
          <circle
            cx="155"
            cy="175"
            r="8"
            fill={isSelected(2) ? "#34d399" : "#1e293b"}
            stroke="#34d399"
            strokeWidth="2"
          />
          {/* Thigh */}
          <line x1="155" y1="175" x2="145" y2="245" stroke="#34d399" strokeWidth="7" strokeLinecap="round" />

          {/* Knee Joint & Shin */}
          <motion.g
            id="right-knee"
            style={{ originX: "145px", originY: "245px" }}
            animate={{ rotate: rLegKnee }}
            transition={{ type: "spring", stiffness: 260, damping: 22 }}
            onClick={(e) => {
              e.stopPropagation();
              onSelectServo?.(3);
            }}
          >
            <circle
              cx="145"
              cy="245"
              r="7"
              fill={isSelected(3) ? "#34d399" : "#0f172a"}
              stroke="#34d399"
              strokeWidth="2"
            />
            {/* Shin */}
            <line x1="145" y1="245" x2="140" y2="315" stroke="#34d399" strokeWidth="6" strokeLinecap="round" />

            {/* Ankle & Foot */}
            <motion.g
              id="right-ankle"
              style={{ originX: "140px", originY: "315px" }}
              animate={{ rotate: rLegAnkle }}
              transition={{ type: "spring", stiffness: 260, damping: 22 }}
              onClick={(e) => {
                e.stopPropagation();
                onSelectServo?.(4);
              }}
            >
              <circle
                cx="140"
                cy="315"
                r="6"
                fill={isSelected(4) ? "#34d399" : "#1e293b"}
                stroke="#34d399"
                strokeWidth="2"
              />
              {/* Foot Plate */}
              <polygon points="120,332 165,332 160,342 115,342" fill="#34d399" opacity="0.9" />
            </motion.g>
          </motion.g>
        </motion.g>

        {/* === LEFT LEG (Viewer Right) Servos 9, 10, 11, 12, 13 (Channels 8..12) === */}
        <motion.g
          id="left-hip"
          style={{ originX: "185px", originY: "175px" }}
          animate={{ rotate: lLegHipPitch }}
          transition={{ type: "spring", stiffness: 260, damping: 22 }}
          onClick={() => onSelectServo?.(10)}
          className="cursor-pointer"
        >
          {/* Hip Joint */}
          <circle
            cx="185"
            cy="175"
            r="8"
            fill={isSelected(10) ? "#fbbf24" : "#1e293b"}
            stroke="#fbbf24"
            strokeWidth="2"
          />
          {/* Thigh */}
          <line x1="185" y1="175" x2="195" y2="245" stroke="#fbbf24" strokeWidth="7" strokeLinecap="round" />

          {/* Knee Joint & Shin */}
          <motion.g
            id="left-knee"
            style={{ originX: "195px", originY: "245px" }}
            animate={{ rotate: lLegKnee }}
            transition={{ type: "spring", stiffness: 260, damping: 22 }}
            onClick={(e) => {
              e.stopPropagation();
              onSelectServo?.(11);
            }}
          >
            <circle
              cx="195"
              cy="245"
              r="7"
              fill={isSelected(11) ? "#fbbf24" : "#0f172a"}
              stroke="#fbbf24"
              strokeWidth="2"
            />
            {/* Shin */}
            <line x1="195" y1="245" x2="200" y2="315" stroke="#fbbf24" strokeWidth="6" strokeLinecap="round" />

            {/* Ankle & Foot */}
            <motion.g
              id="left-ankle"
              style={{ originX: "200px", originY: "315px" }}
              animate={{ rotate: lLegAnkle }}
              transition={{ type: "spring", stiffness: 260, damping: 22 }}
              onClick={(e) => {
                e.stopPropagation();
                onSelectServo?.(12);
              }}
            >
              <circle
                cx="200"
                cy="315"
                r="6"
                fill={isSelected(12) ? "#fbbf24" : "#1e293b"}
                stroke="#fbbf24"
                strokeWidth="2"
              />
              {/* Foot Plate */}
              <polygon points="175,332 220,332 225,342 180,342" fill="#fbbf24" opacity="0.9" />
            </motion.g>
          </motion.g>
        </motion.g>
      </svg>

      {/* Legend & Instructions */}
      <div className="flex flex-wrap items-center justify-center gap-3 pt-2 text-[10px] font-mono text-slate-400">
        <span className="flex items-center gap-1">
          <span className="w-2 h-2 rounded-full bg-sky-400" /> 右臂
        </span>
        <span className="flex items-center gap-1">
          <span className="w-2 h-2 rounded-full bg-purple-400" /> 左臂
        </span>
        <span className="flex items-center gap-1">
          <span className="w-2 h-2 rounded-full bg-emerald-400" /> 右腿
        </span>
        <span className="flex items-center gap-1">
          <span className="w-2 h-2 rounded-full bg-amber-400" /> 左腿
        </span>
      </div>
      <div className="text-[10px] text-slate-500 pt-0.5">
        点击人偶肢体可快速聚焦对应关节滑块
      </div>
    </div>
  );
};
