import type * as THREE from 'three';

export type FlightState =
  | 'Grounded'
  | 'FlappingAscent'
  | 'ExtendedWingGlide'
  | 'AfterburnerBoost'
  | 'Stalled'
  | 'PostStallHover';

export type CameraMode = 'CHASE' | 'VISOR';

export type FlightMode = 'SIM' | 'ARCADE';

/**
 * 0 = Pure Organic (Key 1), 1 = Stock Saddle Boosters (Key 2), 2 = Overclocked High-Thrust (Key 3)
 */
export type BoosterKitId = 0 | 1 | 2;

export type ZoneId = 'CITY' | 'COUNTRYSIDE' | 'CANYON' | 'MOUNTAIN';

export interface BoosterKitConfig {
  readonly id: BoosterKitId;
  readonly name: string;
  readonly twr: number;
  readonly maxThrustN: number;
  readonly cruiseKts: number;
  readonly diveCapKts: number;
  readonly baseStallKts: number;
  readonly heatRate: number;
}

export interface ControlInput {
  /** Pitch axis in [-1, 1]: +1 pulls nose up, -1 pushes nose down. */
  pitch: number;
  /** Roll axis in [-1, 1]: +1 rolls right, -1 rolls left. */
  roll: number;
  /** Yaw axis in [-1, 1]: +1 yaws right, -1 yaws left. */
  yaw: number;
  /** Space held: continuous wingbeat / post-stall hover hold. */
  flap: boolean;
  /** True on the single fixed tick flap binding (Space / RB / A) is initially pressed. */
  flapJustPressed: boolean;
  /** Shift held: saddle booster afterburner (no-op on Kit 0 Pure Organic). */
  boost: boolean;
  /** F held: wing sweep / dive tuck. */
  sweep: boolean;
  /** Ctrl or X held: wing flare / air-brake. */
  flare: boolean;
  /** Edge-triggered hotkeys (consumed once per poll). */
  toggleCamera: boolean;
  toggleFlightMode: boolean;
  toggleCircuit: boolean;
  cycleZoneWarp: boolean;
  selectBoosterKit: BoosterKitId | null;
  reset: boolean;
  toggleTuningPanel: boolean;
  toggleAudioMute: boolean;
  payloadDelta: -1 | 0 | 1;
}

export interface FlightTelemetry {
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  orientation: THREE.Quaternion;
  angularVelocity: THREE.Vector3;
  forward: THREE.Vector3;
  up: THREE.Vector3;
  right: THREE.Vector3;
  flightState: FlightState;
  flightMode: FlightMode;
  cameraMode: CameraMode;
  boosterKitId: BoosterKitId;
  zoneId: ZoneId;
  iasKts: number;
  tasKts: number;
  groundSpeedKts: number;
  altitudeFt: number;
  aglFt: number;
  verticalSpeedFpm: number;
  aoaDeg: number;
  sideslipDeg: number;
  pitchDeg: number;
  rollDeg: number;
  headingDeg: number;
  gLoad: number;
  dynamicStallKts: number;
  payloadKg: number;
  totalMassKg: number;
  stamina: number;
  boosterHeat: number;
  boosterOverheated: boolean;
  boosterThrottle: number;
  wingSweep: number;
  wingFlare: number;
  flapPhase: number;
  kineticEnergyJ: number;
  stallWarning: boolean;
  grounded: boolean;
  onPadId: string | null;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface AabbVolume {
  kind: 'aabb';
  id: string;
  zone: ZoneId;
  min: Vec3;
  max: Vec3;
  solid: boolean;
}

export interface RooftopPadVolume {
  kind: 'rooftopPad';
  id: string;
  zone: ZoneId;
  center: Vec3;
  halfExtents: Vec3;
  surfaceY: number;
  headingDeg: number;
}

export interface ThermalUpdraftVolume {
  kind: 'thermal';
  id: string;
  zone: ZoneId;
  center: Vec3;
  radiusM: number;
  heightM: number;
  updraftMps: number;
}

export interface WindShearVolume {
  kind: 'windShear';
  id: string;
  zone: ZoneId;
  min: Vec3;
  max: Vec3;
  windVelocityMps: Vec3;
  turbulence: number;
}

export interface CheckpointGateVolume {
  kind: 'checkpointGate';
  id: string;
  zone: ZoneId;
  order: number;
  center: Vec3;
  normal: Vec3;
  radiusM: number;
  heatVentFraction: number;
}

export type WorldVolume =
  | AabbVolume
  | RooftopPadVolume
  | ThermalUpdraftVolume
  | WindShearVolume
  | CheckpointGateVolume;
