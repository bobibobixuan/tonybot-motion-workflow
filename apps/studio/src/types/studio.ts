export type RobotModel = "Tonybot" | "MechDog" | "LeArm";

export interface CommandSpec {
  id: number;
  model: RobotModel;
  title: string;
  titleEn: string;
  titleTw: string;
  action: number;
  actionType: number;
}

export interface DiscoveredDevice {
  id: string;
  ip: string;
  model: RobotModel | null;
  rawReply: string;
  rttMs: number;
}

export interface DeliveryPlan {
  copies: number;
  delayMs: number;
}

export interface DeviceCalibration {
  ip: string;
  targetModel: RobotModel;
  probed: number;
  replies: number;
  replyId: string | null;
  detectedModel: RobotModel | null;
  medianRttMs: number | null;
  status: "ready" | "degraded" | "offline" | "device-mismatch" | string;
  recommendedPlan: DeliveryPlan;
}

export interface DeviceRosterItem {
  uid: string;
  alias: string;
  model: RobotModel;
  ip: string;
  esp32Id: string | null;
  serialPortHint: string | null;
  groupTag: string;
  enabled: boolean;
  lastCalibration: DeviceCalibration | null;
  updatedAt: string;
}

export interface DispatchTarget {
  ip: string;
  alias: string;
  model: RobotModel;
  copies: number;
  delayMs: number;
}

export interface DispatchResult {
  ip: string;
  alias: string;
  payload: string;
  copiesSent: number;
  ok: boolean;
  error: string | null;
}

export interface CueStep {
  id: string;
  label: string;
  offsetMs: number;
  action: number;
  actionType: number;
  targetGroup: string;
  targetUids?: string[];
  holdMs: number;
}

export interface CueProgram {
  id: string;
  name: string;
  model: RobotModel;
  description: string;
  steps: CueStep[];
  updatedAt: string;
}

export interface CueStepExecutionLog {
  stepId: string;
  label: string;
  offsetMs: number;
  dispatches: DispatchResult[];
}

export interface CueRunReport {
  programId: string;
  programName: string;
  aborted: boolean;
  executedSteps: CueStepExecutionLog[];
  totalElapsedMs: number;
}

export interface TcpDispatchResult {
  ip: string;
  alias: string;
  ok: boolean;
  status: number;
  pitch: number;
  roll: number;
  error: string | null;
}

export interface TcpCueStep {
  id: string;
  label: string;
  offsetMs: number;
  targetGroup: string;
  targetUids?: string[];
  pose: number[];
  durationMs: number;
  actionGroup?: number | null;
  repeat?: number;
  holdMs?: number;
}

export interface TcpDiscoveredDevice {
  mac: string;
  ip: string;
}

export interface SmartScannedDevice {
  ip: string;
  mac: string | null;
  deviceId: string | null;
  model: RobotModel | null;
  supportsTcp: boolean;
  supportsUdp: boolean;
  rttMs: number;
  subnet: string;
}

export interface SmartScanReport {
  devices: SmartScannedDevice[];
  scannedSubnets: string[];
  elapsedMs: number;
  udpError: string | null;
}

export interface TcpActionReport {
  ip: string;
  alias: string;
  ackOk: boolean;
  status: number;
  motionDetected: boolean;
  maxDelta: number;
  samples: number;
  error: string | null;
}

export interface TcpCueProgram {
  id: string;
  name: string;
  steps: TcpCueStep[];
}

export interface TcpStepLog {
  stepId: string;
  label: string;
  offsetMs: number;
  dispatches: TcpDispatchResult[];
}

export interface TcpRunReport {
  programId: string;
  programName: string;
  aborted: boolean;
  steps: TcpStepLog[];
  totalElapsedMs: number;
}

export interface Esp32Config {
  profileName: string;
  robotModel: RobotModel;
  wifiSsid: string;
  wifiPassword: string;
  blePrefix: string;
  startupAction: number | null;
  prependAction19: boolean;
  waitStopTimeoutMs: number;
  wifiConnectWaitS: number;
}

export interface Esp32Profile {
  id: string;
  config: Esp32Config;
  notes: string;
  updatedAt: string;
}

export interface SerialPortInfoDto {
  portName: string;
  portType: string;
  vid: number | null;
  pid: number | null;
  manufacturer: string | null;
  product: string | null;
  serialNumber: string | null;
  likelyEsp32: boolean;
}

export interface SerialProbeResult {
  portName: string;
  baudRate: number;
  replReady: boolean;
  platform: string | null;
  uniqueIdHex: string | null;
  files: string[];
  transcript: string;
}

export interface SerialUploadReport {
  portName: string;
  remotePath: string;
  bytesWritten: number;
  verifiedMatch: boolean;
  remoteBytes: number;
  transcript: string;
}

export interface WiredPlaybackReport {
  portName: string;
  actionName: string;
  totalFrames: number;
  framesPlayed: number;
  elapsedMs: number;
  aborted: boolean;
  transcript: string;
}

export type RobTag = "PLAIN" | "EYPT";

export interface RobFrame {
  index: number;
  durationMs: number;
  reservedA: number;
  reservedB: number;
  pose: number[];
  extraChannels: number[][];
}

export interface RobAction {
  name: string;
  tag: RobTag;
  headerVersion: number;
  headerReserved: number;
  frames: RobFrame[];
}

export interface SafetyIssue {
  severity: "error" | "warning" | "info";
  frameIndex: number | null;
  servoId: number | null;
  code: string;
  message: string;
}

export interface SafetyReport {
  safe: boolean;
  frameCount: number;
  totalDurationMs: number;
  errorCount: number;
  warningCount: number;
  issues: SafetyIssue[];
}

export interface ServoMapEntry {
  id: number;
  channel: number;
  joint: string;
  label_zh: string;
  label_en: string;
  axis_type: string;
  neutral: number;
  direction_sign: number;
  sim_direction_sign?: number;
  motion_zh: string;
  group: string;
  mirror_id: number;
}

export interface ServoMapDocument {
  version: string;
  servos: ServoMapEntry[];
}

export interface OfficialActionMeta {
  id: number;
  name: string;
  slug: string;
  labels: Record<string, string>;
  category: string;
  frame_count: number;
  total_duration: number;
}

export interface OfficialActionIndex {
  total: number;
  categories: Array<{ key: string; name: string }>;
  actions: OfficialActionMeta[];
}

export interface OfficialActionFull {
  id: number;
  name: string;
  slug: string;
  source_file: string;
  category: string;
  frame_count: number;
  total_duration: number;
  source_tag: string;
  frames: Array<{
    index: number;
    duration: number;
    pose: number[];
  }>;
}

export interface SpliceSegmentInput {
  actionSlug: string;
  repeat: number;
  speedScale: number;
}

export interface HidDeviceCandidate {
  path: string;
  vendorId: number | null;
  productId: number | null;
  productName: string | null;
  manufacturer: string | null;
  hiwonderHint: boolean;
  experimentalNote: string;
}

export interface HidPacketPreview {
  commandName: string;
  hexBytes: string;
  rawBytes: number[];
  experimentalWarning: string;
}

export interface HidExperimentalResult {
  simulatedOnly: boolean;
  writtenBytes: number;
  packet: HidPacketPreview;
  statusMessage: string;
}

export interface FlashBurnReport {
  groupId: number;
  actionName: string;
  frameCount: number;
  totalPhases: number;
  ok: boolean;
  dryRun: boolean;
  message: string;
  packetsSent: number;
}

export interface ServoOffsetItem {
  id: number;
  offset: number;
}

export interface ServoPosItem {
  id: number;
  position: number;
}


export interface StudioBootstrap {
  dataDir: string;
  resourcesDir: string;
  servoMap: ServoMapDocument;
  officialIndex: OfficialActionIndex;
  esp32Profiles: Esp32Profile[];
  fleetRoster: DeviceRosterItem[];
  cuePrograms: CueProgram[];
}

