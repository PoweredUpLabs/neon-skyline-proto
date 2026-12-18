import * as THREE from 'three';
import {
  AIR_DENSITY_DROP_FT,
  ARCADE_AUTO_LEVEL_PITCH_GAIN,
  ARCADE_AUTO_LEVEL_ROLL_GAIN,
  ARCADE_TRIM_PITCH_DEG,
  BASE_MASS_KG,
  BOOSTER_COOL_AIRFLOW_PER_S,
  BOOSTER_COOL_BASE_PER_S,
  BOOSTER_GIMBAL_MAX_DEG,
  BOOSTER_KITS,
  BOOSTER_OVERHEAT_RESET,
  BOOSTER_SPOOL_RATE,
  CD_ALPHA_QUAD_PER_DEG2,
  CD_BETA_QUAD_PER_DEG2,
  CD_FLARE_SPIKE,
  CD_HIGHSPEED_COEFF,
  CD_HIGHSPEED_ONSET_KTS,
  CD_HIGHSPEED_SPAN_KTS,
  CD_PAYLOAD_MAX,
  CD_STALL_SPIKE,
  CD_ZERO_AOA,
  CEILING_FT,
  CEILING_RHO_RATIO,
  CL_INCIPIENT_STALL_DEG,
  CL_LINEAR_LIMIT_DEG,
  CL_LINEAR_MAX,
  CL_PEAK_DEG,
  CL_PEAK_MAX,
  CL_POST_STALL_SCALE,
  CL_ZERO_AOA,
  DEFAULT_BOOSTER_KIT,
  DEG_TO_RAD,
  FIXED_DT,
  FLAP_CYCLE_HZ,
  FLAP_LIFT_PULSE_N,
  FLARE_CL_BONUS,
  FT_TO_M,
  GRAVITY_MPS2,
  HOVER_FLAP_CYCLE_HZ,
  KTS_TO_MPS,
  LATERAL_KEEL_DRAG,
  M_TO_FT,
  MAX_FRAME_TIME,
  MAX_IAS_KTS,
  MAX_PAYLOAD_KG,
  MAX_PITCH_RATE_RAD,
  MAX_ROLL_RATE_RAD,
  MAX_YAW_RATE_RAD,
  MIN_RHO_RATIO,
  MPS_TO_FPM,
  MPS_TO_KTS,
  PITCH_RESPONSE_RATE,
  PITCH_STATIC_STABILITY,
  POST_STALL_YAW_AUTHORITY,
  RAD_TO_DEG,
  ROLL_RESPONSE_RATE,
  SEA_LEVEL_RHO,
  STALL_AOA_ARCADE_DEG,
  STALL_AOA_SIM_DEG,
  STALL_WARN_AOA_DEG,
  STAMINA_DRAIN_FLAP_PER_S,
  STAMINA_DRAIN_HOVER_PER_S,
  STAMINA_REGEN_GLIDE_PER_S,
  STAMINA_REGEN_GROUND_PER_S,
  STARTING_PAD,
  SWEEP_CD_REDUCTION,
  SWEEP_CL_REDUCTION,
  TOUCHDOWN_CLEARANCE_M,
  WEATHERCOCK_YAW_STABILITY,
  WING_AREA_M2,
  WING_MORPH_RATE,
  WORLD_SIZE_M,
  YAW_RESPONSE_RATE,
} from './constants';
import type {
  BoosterKitId,
  CameraMode,
  ControlInput,
  FlightMode,
  FlightState,
  FlightTelemetry,
  RooftopPadVolume,
  Vec3,
  WorldVolume,
  ZoneId,
} from './types';

export type StallStage = 0 | 1 | 2;

export interface PhysicsEnvironment {
  /** Ambient wind + updraft velocity at the dragon's position in world space (m/s). */
  windVelocityMps?: Vec3;
  /** Terrain elevation directly below the dragon (meters MSL, defaults to 0). */
  groundHeightM?: number;
  /** Explicit biome zone override; inferred spatially or from active volumes if omitted. */
  zoneId?: ZoneId;
  /** Optional world volumes (rooftop pads, solid AABBs, thermals, wind-shear zones, race gates). */
  volumes?: readonly WorldVolume[];
}

interface ResolvedEnvSample {
  surfaceY: number;
  padId: string | null;
  zoneId: ZoneId;
  windX: number;
  windY: number;
  windZ: number;
  inUpdraft: boolean;
}

const WORLD_UP = new THREE.Vector3(0, 1, 0);
const LOCAL_FORWARD = new THREE.Vector3(0, 0, 1);
const LOCAL_UP = new THREE.Vector3(0, 1, 0);
// Right-handed observer right vector when facing +Z with +Y up: forward x up = (-1, 0, 0)
const LOCAL_RIGHT = new THREE.Vector3(-1, 0, 0);

const BAROMETRIC_DECAY_K = -Math.log(CEILING_RHO_RATIO);
const CL_LINEAR_SLOPE = (CL_LINEAR_MAX - CL_ZERO_AOA) / CL_LINEAR_LIMIT_DEG;

// --- Task 2.2 hybrid propulsion, Ek & thermal lockout parameters ---
const SPEED_REGIME_GLIDE_KTS = 90; // < 90 kts: aerodynamic glide takeover
const SPEED_REGIME_RIGID_KTS = 140; // > 140 kts: rigid swept lifting body, 0 stamina drain, 100% axial boost

const BOOSTER_OVERHEAT_LOCKOUT_S = 3.0; // 100% heat triggers 3s OVERHEAT lockout
const BOOSTER_COOL_DIVE_PER_S = 0.24;
const BOOSTER_COOL_UPDRAFT_PER_S = 0.22;

const STALL_STAGE1_MARGIN_KTS = 10;

const EK_MIN_REF_KTS = 45;
const EK_MAX_REF_KTS = 240;
const EK_BLEED_AOA_DEG = 18; // > 18 deg AoA bleeds Ek rapidly

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / Math.max(1e-6, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function moveTowards(current: number, target: number, maxDelta: number): number {
  if (Math.abs(target - current) <= maxDelta) {
    return target;
  }
  return current + Math.sign(target - current) * maxDelta;
}

function wrapDegrees360(deg: number): number {
  const mod = deg % 360;
  return mod < 0 ? mod + 360 : mod;
}

/**
 * Barometric air density rho(h) in kg/m^3.
 * Holds sea-level density up to 1,500 ft, then drops off smoothly up to the 3,000 ft ceiling.
 */
export function computeAirDensity(altitudeFt: number): number {
  if (altitudeFt <= AIR_DENSITY_DROP_FT) {
    return SEA_LEVEL_RHO;
  }
  const spanFt = CEILING_FT - AIR_DENSITY_DROP_FT;
  const u = (altitudeFt - AIR_DENSITY_DROP_FT) / spanFt;
  const rhoRatio = Math.max(MIN_RHO_RATIO, Math.exp(-BAROMETRIC_DECAY_K * u));
  return SEA_LEVEL_RHO * rhoRatio;
}

/**
 * Lift coefficient lookup curve CL(alpha, wingSweep):
 * - Ramps linearly up to 18 deg
 * - Peaks across 18-20 deg
 * - Drops sharply past 22 deg (27 deg dampened in ARCADE) with post-stall hysteresis
 */
export function evaluateCL(
  alphaDeg: number,
  wingSweep: number,
  wingFlare = 0,
  flowSeparated = false,
  flightMode: FlightMode = 'SIM',
  kitBaseStallKts = BOOSTER_KITS[0].baseStallKts,
): number {
  const stallOnsetDeg =
    flightMode === 'ARCADE' ? STALL_AOA_ARCADE_DEG : STALL_AOA_SIM_DEG;
  const clampedAlpha = clamp(alphaDeg, -90, 90);
  let cl: number;

  if (clampedAlpha >= -14 && clampedAlpha <= CL_LINEAR_LIMIT_DEG) {
    cl = CL_ZERO_AOA + CL_LINEAR_SLOPE * clampedAlpha;
  } else if (
    clampedAlpha > CL_LINEAR_LIMIT_DEG &&
    clampedAlpha <= CL_INCIPIENT_STALL_DEG
  ) {
    const d = clampedAlpha - CL_PEAK_DEG;
    cl = CL_PEAK_MAX - (CL_PEAK_MAX - CL_LINEAR_MAX) * d * d;
  } else if (
    clampedAlpha > CL_INCIPIENT_STALL_DEG &&
    clampedAlpha <= stallOnsetDeg
  ) {
    const t =
      (clampedAlpha - CL_INCIPIENT_STALL_DEG) /
      Math.max(0.5, stallOnsetDeg - CL_INCIPIENT_STALL_DEG);
    cl = CL_LINEAR_MAX - 0.14 * t * t;
  } else if (clampedAlpha > stallOnsetDeg) {
    const preDropCl = CL_LINEAR_MAX - 0.14;
    if (clampedAlpha <= 28) {
      const holdT = (clampedAlpha - stallOnsetDeg) / Math.max(0.5, 28 - stallOnsetDeg);
      cl = preDropCl - 0.18 * holdT * holdT;
    } else {
      const dropSpan = flightMode === 'ARCADE' ? 12.0 : 10.0;
      const dropT = clamp((clampedAlpha - 28) / dropSpan, 0, 1);
      const postPeakCoeff = flightMode === 'ARCADE' ? 1.28 : 1.12;
      const floorCl = flightMode === 'ARCADE' ? 0.92 : 0.78;
      const flatPlateCl = Math.max(
        floorCl,
        postPeakCoeff * Math.sin(2 * clampedAlpha * DEG_TO_RAD),
      );
      const smoothDrop = dropT * dropT * (3 - 2 * dropT);
      cl = (preDropCl - 0.18) * (1 - smoothDrop) + flatPlateCl * smoothDrop;
    }
  } else {
    const negLinearAt14 = CL_ZERO_AOA - 14 * CL_LINEAR_SLOPE;
    if (clampedAlpha >= -stallOnsetDeg) {
      const t = (-14 - clampedAlpha) / Math.max(1, stallOnsetDeg - 14);
      cl = negLinearAt14 - 0.12 * Math.sin(t * Math.PI * 0.5);
    } else {
      const dropT = clamp((-clampedAlpha - stallOnsetDeg) / 5.0, 0, 1);
      const flatPlateNeg = 0.5 * Math.sin(2 * clampedAlpha * DEG_TO_RAD);
      cl = (negLinearAt14 - 0.12) * (1 - dropT) + flatPlateNeg * dropT;
    }
  }

  if (flowSeparated && Math.abs(clampedAlpha) <= stallOnsetDeg) {
    const hysteresisScale =
      flightMode === 'ARCADE' ? 0.74 : CL_POST_STALL_SCALE;
    cl *= hysteresisScale;
  } else if (!flowSeparated) {
    cl += FLARE_CL_BONUS * clamp(wingFlare, 0, 1) * (1 - clamp(wingSweep, 0, 1));
  }

  cl *= 1 - SWEEP_CL_REDUCTION * clamp(wingSweep, 0, 1);

  const refStall = BOOSTER_KITS[0].baseStallKts;
  const kitLiftScale =
    kitBaseStallKts > 0
      ? (refStall * refStall) / (kitBaseStallKts * kitBaseStallKts)
      : 1;

  return cl * kitLiftScale;
}

/**
 * Drag coefficient lookup curve CD(alpha, wingSweep, payloadDrag):
 * - Rises quadratically with AoA (and sideslip)
 * - Drops profile drag during wing sweep (F) to build dive Ek
 * - Spikes sharply on wing flare airbrake (Ctrl/X) or aerodynamic stall
 */
export function evaluateCD(
  alphaDeg: number,
  wingSweep: number,
  payloadDragNorm: number,
  wingFlare = 0,
  flowSeparated = false,
  betaDeg = 0,
  iasKts = 0,
  diveCapKts = MAX_IAS_KTS,
): number {
  const sweep = clamp(wingSweep, 0, 1);
  const flare = clamp(wingFlare, 0, 1);
  const payload = clamp(payloadDragNorm, 0, 1);
  const clampedAlpha = clamp(alphaDeg, -90, 90);
  const clampedBeta = clamp(betaDeg, -90, 90);

  // Payload mass increases parasitic profile drag up to +0.024 at 500 kg
  const cdProfile =
    CD_ZERO_AOA * (1 - SWEEP_CD_REDUCTION * sweep) +
    (CD_PAYLOAD_MAX + 0.006) * payload;
  const effectiveDragAlpha = clamp(clampedAlpha, -22, 22);
  const sweepAreaFactor = 1 - 0.82 * sweep;
  const cdInduced =
    (CD_ALPHA_QUAD_PER_DEG2 * effectiveDragAlpha * effectiveDragAlpha +
      CD_BETA_QUAD_PER_DEG2 * clampedBeta * clampedBeta) *
    sweepAreaFactor;
  const cdFlare = CD_FLARE_SPIKE * flare;

  let cdStall = 0;
  if (flowSeparated) {
    const excess = clamp((Math.abs(clampedAlpha) - 18) / 24, 0.25, 1.35);
    const sinAlpha = Math.sin(clampedAlpha * DEG_TO_RAD);
    cdStall = (CD_STALL_SPIKE * excess + 0.55 * sinAlpha * sinAlpha) * sweepAreaFactor;
  }

  let cdHighSpeed = 0;
  if (iasKts > CD_HIGHSPEED_ONSET_KTS) {
    const machNorm =
      (iasKts - CD_HIGHSPEED_ONSET_KTS) / CD_HIGHSPEED_SPAN_KTS;
    cdHighSpeed =
      CD_HIGHSPEED_COEFF * machNorm * machNorm * (1 - 0.45 * sweep);
  }
  if (iasKts > diveCapKts) {
    const overNorm = (iasKts - diveCapKts) / 22;
    cdHighSpeed += 0.18 * overNorm * overNorm;
  }

  return cdProfile + cdInduced + cdFlare + cdStall + cdHighSpeed;
}

export class FlightPhysics {
  private readonly spawnPad: Readonly<RooftopPadVolume>;
  private readonly defaultVolumes: readonly WorldVolume[];

  private readonly position = new THREE.Vector3();
  private readonly velocity = new THREE.Vector3();
  private readonly orientation = new THREE.Quaternion();
  private readonly forward = new THREE.Vector3(0, 0, 1);
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly right = new THREE.Vector3(-1, 0, 0);

  // Local body angular rates (rad/s): +pitchRate nose up, +yawRate nose right, +rollRate right wing down
  private pitchRate = 0;
  private yawRate = 0;
  private rollRate = 0;

  private flightState: FlightState = 'Grounded';
  private flightMode: FlightMode = 'SIM';
  private cameraMode: CameraMode = 'CHASE';
  private boosterKitId: BoosterKitId = DEFAULT_BOOSTER_KIT;
  private zoneId: ZoneId = 'CITY';

  private payloadKg = 0;
  private stamina = 1;
  private boosterHeat = 0;
  private boosterOverheated = false;
  private overheatLockoutTimerS = 0;
  private boosterThrottle = 0;
  private wingSweep = 0;
  private wingFlare = 0;
  private flapPhase = 0;
  private flapStrokeTimerS = 0;
  private flapImpulseCooldownS = 0;
  private ekNormalized = 0;
  private stallStage: StallStage = 0;

  private grounded = true;
  private onPadId: string | null = null;
  private flowSeparated = false;
  private autoLevelEnabled = false;
  private smoothedGLoad = 1;
  private lastValidHeadingDeg = 0;
  private simTimeS = 0;
  private accumulator = 0;
  private lastVentedGateId: string | null = null;

  // Reusable scratch math objects (zero per-tick heap allocations)
  private readonly tmpQInv = new THREE.Quaternion();
  private readonly tmpDeltaQ = new THREE.Quaternion();
  private readonly tmpVAir = new THREE.Vector3();
  private readonly tmpVLocal = new THREE.Vector3();
  private readonly tmpAirDir = new THREE.Vector3();
  private readonly tmpLiftDir = new THREE.Vector3();
  private readonly tmpSideDir = new THREE.Vector3();
  private readonly tmpThrustLocal = new THREE.Vector3();
  private readonly tmpThrustWorld = new THREE.Vector3();
  private readonly tmpHorizForward = new THREE.Vector3(0, 0, 1);
  private readonly tmpForceNonGrav = new THREE.Vector3();
  private readonly tmpHorizonRight = new THREE.Vector3();
  private readonly tmpHorizonUp = new THREE.Vector3();

  private readonly envSample: ResolvedEnvSample = {
    surfaceY: 0,
    padId: null,
    zoneId: 'CITY',
    windX: 0,
    windY: 0,
    windZ: 0,
    inUpdraft: false,
  };

  private readonly telemetry: FlightTelemetry;

  constructor(initialPad: Readonly<RooftopPadVolume> = STARTING_PAD) {
    this.spawnPad = initialPad;
    this.defaultVolumes = [initialPad];

    this.telemetry = {
      position: new THREE.Vector3(),
      velocity: new THREE.Vector3(),
      orientation: new THREE.Quaternion(),
      angularVelocity: new THREE.Vector3(),
      forward: new THREE.Vector3(0, 0, 1),
      up: new THREE.Vector3(0, 1, 0),
      right: new THREE.Vector3(-1, 0, 0),
      flightState: 'Grounded',
      flightMode: 'SIM',
      cameraMode: 'CHASE',
      boosterKitId: DEFAULT_BOOSTER_KIT,
      zoneId: initialPad.zone,
      iasKts: 0,
      tasKts: 0,
      groundSpeedKts: 0,
      altitudeFt: initialPad.surfaceY * M_TO_FT,
      aglFt: 0,
      verticalSpeedFpm: 0,
      aoaDeg: 0,
      sideslipDeg: 0,
      pitchDeg: 0,
      rollDeg: 0,
      headingDeg: initialPad.headingDeg,
      gLoad: 1,
      dynamicStallKts: BOOSTER_KITS[DEFAULT_BOOSTER_KIT].baseStallKts,
      payloadKg: 0,
      totalMassKg: BASE_MASS_KG,
      stamina: 1,
      boosterHeat: 0,
      boosterOverheated: false,
      boosterThrottle: 0,
      wingSweep: 0,
      wingFlare: 0,
      flapPhase: 0,
      kineticEnergyJ: 0,
      stallWarning: false,
      grounded: true,
      onPadId: initialPad.id,
    };

    this.reset(initialPad);
  }

  public reset(pad: Readonly<RooftopPadVolume> = this.spawnPad): void {
    this.position.set(pad.center.x, pad.surfaceY, pad.center.z);
    this.velocity.set(0, 0, 0);
    this.orientation
      .setFromAxisAngle(WORLD_UP, -pad.headingDeg * DEG_TO_RAD)
      .normalize();
    this.updateBasisVectors();

    this.pitchRate = 0;
    this.yawRate = 0;
    this.rollRate = 0;

    this.flightState = 'Grounded';
    this.zoneId = pad.zone;
    this.stamina = 1;
    this.boosterHeat = 0;
    this.boosterOverheated = false;
    this.overheatLockoutTimerS = 0;
    this.boosterThrottle = 0;
    this.wingSweep = 0;
    this.wingFlare = 0;
    this.flapPhase = 0;
    this.flapStrokeTimerS = 0;
    this.flapImpulseCooldownS = 0;
    this.ekNormalized = 0;
    this.stallStage = 0;

    this.grounded = true;
    this.onPadId = pad.id;
    this.flowSeparated = false;
    this.smoothedGLoad = 1;
    this.lastValidHeadingDeg = wrapDegrees360(pad.headingDeg);
    this.accumulator = 0;
    this.lastVentedGateId = null;

    this.envSample.surfaceY = pad.surfaceY;
    this.envSample.padId = pad.id;
    this.envSample.zoneId = pad.zone;
    this.envSample.windX = 0;
    this.envSample.windY = 0;
    this.envSample.windZ = 0;
    this.envSample.inUpdraft = false;

    this.syncTelemetry(0, 0, 0, 0);
  }

  public warpTo(
    position: Vec3,
    headingDeg = 0,
    initialSpeedKts = 115,
    zoneId?: ZoneId,
  ): void {
    this.position.set(position.x, position.y, position.z);
    this.orientation
      .setFromAxisAngle(WORLD_UP, -headingDeg * DEG_TO_RAD)
      .normalize();
    this.updateBasisVectors();

    const speedMps = Math.max(0, initialSpeedKts) * KTS_TO_MPS;
    this.velocity.copy(this.forward).multiplyScalar(speedMps);

    this.pitchRate = 0;
    this.yawRate = 0;
    this.rollRate = 0;
    this.grounded = speedMps <= 0.1;
    this.onPadId = null;
    this.flowSeparated = false;
    this.flapStrokeTimerS = 0;
    this.flapImpulseCooldownS = 0;
    this.flightState = this.grounded ? 'Grounded' : 'ExtendedWingGlide';
    this.zoneId = zoneId ?? this.inferZoneFromPosition(position.x, position.z);
    this.smoothedGLoad = 1;
    this.lastValidHeadingDeg = wrapDegrees360(headingDeg);
    this.accumulator = 0;
    this.ekNormalized = this.computeSpeedEkRatio(initialSpeedKts);

    const rho = computeAirDensity(this.position.y * M_TO_FT);
    const iasKts = clamp(
      speedMps * Math.sqrt(rho / SEA_LEVEL_RHO) * MPS_TO_KTS,
      0,
      MAX_IAS_KTS,
    );
    this.syncTelemetry(iasKts, initialSpeedKts, 0, 0);
  }

  public setPayloadKg(kg: number): void {
    this.payloadKg = clamp(kg, 0, MAX_PAYLOAD_KG);
    this.telemetry.payloadKg = this.payloadKg;
    this.telemetry.totalMassKg = BASE_MASS_KG + this.payloadKg;
    this.telemetry.dynamicStallKts = this.computeDynamicStallKts();
  }

  public getPayloadKg(): number {
    return this.payloadKg;
  }

  public setBoosterKit(kitId: BoosterKitId): void {
    this.boosterKitId = kitId;
    if (kitId === 0) {
      this.boosterThrottle = 0;
    }
    this.telemetry.boosterKitId = kitId;
    this.telemetry.dynamicStallKts = this.computeDynamicStallKts();
  }

  public getBoosterKit(): BoosterKitId {
    return this.boosterKitId;
  }

  public setFlightMode(mode: FlightMode): void {
    this.flightMode = mode;
    this.telemetry.flightMode = mode;
  }

  public getFlightMode(): FlightMode {
    return this.flightMode;
  }

  public setCameraMode(mode: CameraMode): void {
    this.cameraMode = mode;
    this.telemetry.cameraMode = mode;
  }

  public getCameraMode(): CameraMode {
    return this.cameraMode;
  }

  public setAutoLevel(enabled: boolean): void {
    this.autoLevelEnabled = enabled;
  }

  public isAutoLevelEnabled(): boolean {
    return this.autoLevelEnabled;
  }

  public getEkNormalized(): number {
    return this.ekNormalized;
  }

  public getStallStage(): StallStage {
    return this.stallStage;
  }

  public getOverheatLockoutRemainingS(): number {
    return this.overheatLockoutTimerS;
  }

  public ventBoosterHeat(fraction: number): void {
    this.boosterHeat = clamp(this.boosterHeat - clamp(fraction, 0, 1), 0, 1);
    if (
      this.boosterHeat <= BOOSTER_OVERHEAT_RESET &&
      this.overheatLockoutTimerS <= 0
    ) {
      this.boosterOverheated = false;
    }
    this.telemetry.boosterHeat = this.boosterHeat;
    this.telemetry.boosterOverheated = this.boosterOverheated;
  }

  public getTelemetry(): FlightTelemetry {
    return this.telemetry;
  }

  /**
   * Advances the 60 Hz quaternion rigid-body aerodynamic simulation.
   * Executes a single direct step when called from a FIXED_DT (1/60 s) loop,
   * or cleanly sub-steps at FIXED_DT if given a variable frame delta.
   */
  public step(
    dt: number,
    input: ControlInput,
    env?: PhysicsEnvironment,
  ): FlightTelemetry {
    if (dt <= 0 || !Number.isFinite(dt)) {
      return this.telemetry;
    }

    if (Math.abs(dt - FIXED_DT) < 1e-5) {
      this.stepFixed(FIXED_DT, input, env, true);
      return this.telemetry;
    }

    this.accumulator += Math.min(dt, MAX_FRAME_TIME);
    let firstSubStep = true;
    while (this.accumulator >= FIXED_DT - 1e-9) {
      this.stepFixed(FIXED_DT, input, env, firstSubStep);
      this.accumulator = Math.max(0, this.accumulator - FIXED_DT);
      firstSubStep = false;
    }
    return this.telemetry;
  }

  private stepFixed(
    dt: number,
    input: ControlInput,
    env: PhysicsEnvironment | undefined,
    consumeEdgeHotkeys: boolean,
  ): void {
    this.simTimeS += dt;
    this.flapStrokeTimerS = Math.max(0, this.flapStrokeTimerS - dt);
    this.flapImpulseCooldownS = Math.max(0, this.flapImpulseCooldownS - dt);

    // 1. Edge-triggered hotkeys
    if (consumeEdgeHotkeys) {
      if (input.reset) {
        this.reset(this.spawnPad);
        return;
      }
      if (input.toggleFlightMode) {
        this.flightMode = this.flightMode === 'SIM' ? 'ARCADE' : 'SIM';
      }
      if (input.toggleCamera) {
        this.cameraMode = this.cameraMode === 'CHASE' ? 'VISOR' : 'CHASE';
      }
      if (input.selectBoosterKit !== null) {
        this.boosterKitId = input.selectBoosterKit;
        if (this.boosterKitId === 0) {
          this.boosterThrottle = 0;
        }
      }
    }

    // Advance 3s OVERHEAT lockout timer if active
    if (this.boosterOverheated && this.overheatLockoutTimerS > 0) {
      this.overheatLockoutTimerS = Math.max(0, this.overheatLockoutTimerS - dt);
      if (this.overheatLockoutTimerS <= 0 && this.boosterHeat < 0.85) {
        this.boosterOverheated = false;
      }
    }

    const payloadNorm = this.payloadKg / MAX_PAYLOAD_KG;
    const totalMassKg = BASE_MASS_KG + this.payloadKg;
    const weightN = totalMassKg * GRAVITY_MPS2;
    const kit = BOOSTER_KITS[this.boosterKitId];
    const dynamicStallKts = this.computeDynamicStallKts();
    const massInertiaScale = BASE_MASS_KG / totalMassKg;

    // 2. Sample environment (pads, terrain, thermals, wind-shear, race gates, zone)
    this.sampleEnvironment(env);
    this.zoneId = this.envSample.zoneId;

    if (
      this.grounded &&
      this.position.y > this.envSample.surfaceY + TOUCHDOWN_CLEARANCE_M
    ) {
      this.grounded = false;
      this.onPadId = null;
    }

    // 3. Wing morphing (F = dive tuck sweep, Ctrl/X = airbrake flare)
    const sweepTarget = !this.grounded && input.sweep ? 1 : 0;
    const flareTarget = !this.grounded && input.flare ? 1 : 0;
    this.wingSweep = moveTowards(this.wingSweep, sweepTarget, WING_MORPH_RATE * dt);
    this.wingFlare = moveTowards(this.wingFlare, flareTarget, WING_MORPH_RATE * dt);

    // 4. Barometric density & body-frame airflow: v_local = inverse(q) * v_air
    this.updateBasisVectors();
    const altitudeFt = this.position.y * M_TO_FT;
    const rho = computeAirDensity(altitudeFt);
    const rhoRatio = rho / SEA_LEVEL_RHO;
    const sqrtRhoRatio = Math.sqrt(rhoRatio);

    this.tmpVAir.set(
      this.velocity.x - this.envSample.windX,
      this.velocity.y - this.envSample.windY,
      this.velocity.z - this.envSample.windZ,
    );
    const airSpeedMps = this.tmpVAir.length();
    const tasKts = airSpeedMps * MPS_TO_KTS;
    const iasKts = clamp(airSpeedMps * sqrtRhoRatio * MPS_TO_KTS, 0, MAX_IAS_KTS);

    // Above 140 kts wings form a rigid swept lifting body
    const rigidBodyBlend = smoothstep(125, SPEED_REGIME_RIGID_KTS, iasKts);
    const effectiveWingSweep = clamp(
      Math.max(this.wingSweep, 0.24 * rigidBodyBlend),
      0,
      1,
    );

    this.tmpQInv.copy(this.orientation).invert();
    this.tmpVLocal.copy(this.tmpVAir).applyQuaternion(this.tmpQInv);

    const forwardAirMps = Math.max(0, this.tmpVLocal.z);
    const angleBlend = clamp((forwardAirMps - 4.0) / 10.0, 0, 1);
    const rawAoaDeg =
      airSpeedMps > 0.05
        ? Math.atan2(-this.tmpVLocal.y, this.tmpVLocal.z) * RAD_TO_DEG
        : 0;
    const rawSideslipDeg =
      airSpeedMps > 0.05
        ? Math.atan2(this.tmpVLocal.x, this.tmpVLocal.z) * RAD_TO_DEG
        : 0;
    const aoaDeg = rawAoaDeg * angleBlend;
    const sideslipDeg = rawSideslipDeg * angleBlend;

    const currentAttitude = this.computeAttitudeAngles();

    // 5. Dragon vertical-flight freedom: flow separation disabled (zero forced stall lockout)
    this.flowSeparated = false;

    // 6. Propulsion availability & State Machine resolution
    // Above 140 kts wings lock into a rigid swept lifting body with zero flapping/stamina drain.
    const forwardPush = clamp(-input.pitch, 0, 1);
    this.tmpHorizForward.set(this.forward.x, 0, this.forward.z);
    if (this.tmpHorizForward.lengthSq() > 1e-6) {
      this.tmpHorizForward.normalize();
    } else {
      this.tmpHorizForward.set(0, 0, 1);
    }

    // Immediate wing-flap impulse strictly along dragon body-up (perpendicular to pitch axis)
    if (
      consumeEdgeHotkeys &&
      input.flapJustPressed &&
      iasKts <= SPEED_REGIME_RIGID_KTS
    ) {
      this.flapStrokeTimerS = 0.42;
      if (this.flapPhase < 0.08 || this.flapPhase > 0.65) {
        this.flapPhase = 0.12;
      }
      if (this.flapImpulseCooldownS <= 0) {
        this.flapImpulseCooldownS = 0.22;
        const massScale = BASE_MASS_KG / totalMassKg;
        const staminaScale = 0.65 + 0.35 * clamp(this.stamina / 0.25, 0, 1);
        const airScale = clamp(0.72 + 0.28 * rhoRatio, 0.72, 1);
        const speedTaper = 1 - smoothstep(90, SPEED_REGIME_RIGID_KTS, iasKts);
        const eff = massScale * staminaScale * airScale * speedTaper;

        if (this.grounded) {
          this.grounded = false;
          this.onPadId = null;
          const kickUp = 11.5 * massScale * staminaScale;
          const vUp = this.velocity.dot(this.up);
          if (vUp < kickUp) {
            this.velocity.addScaledVector(this.up, kickUp - vUp);
          }
        } else {
          const vUp = this.velocity.dot(this.up);
          if (vUp < 0) {
            this.velocity.addScaledVector(this.up, -vUp * 0.78);
          }
          const curUp = Math.max(0, this.velocity.dot(this.up));
          const kick = Math.min(8.8 * eff, Math.max(0, 18.5 - curUp));
          if (kick > 0) {
            this.velocity.addScaledVector(this.up, kick);
          }
        }
      }
    }

    const flapRequested =
      (consumeEdgeHotkeys && input.flapJustPressed) ||
      input.flap ||
      this.flapStrokeTimerS > 0;
    const canFlap = flapRequested && iasKts <= SPEED_REGIME_RIGID_KTS;
    const canBoost =
      this.boosterKitId !== 0 && !this.boosterOverheated && input.boost;

    this.resolveFlightState(
      canFlap,
      canBoost,
      input,
      iasKts,
      dynamicStallKts,
      currentAttitude.pitchDeg,
    );

    // 7. Quaternion rotational dynamics (Zero Euler Gimbal Lock)
    this.integrateOrientation(
      dt,
      input,
      iasKts,
      dynamicStallKts,
      aoaDeg,
      sideslipDeg,
      currentAttitude.pitchDeg,
      currentAttitude.rollDeg,
      massInertiaScale,
      forwardAirMps,
    );
    this.updateBasisVectors();

    // 8. 3D Forces (Aerodynamics + Dive-to-Climb Ek + Hybrid Flap/Hover + Nose-Vector Boosters)
    this.tmpForceNonGrav.set(0, 0, 0);

    const isHovering = this.flightState === 'PostStallHover';
    const isHybridFlapping =
      this.flightState === 'FlappingAscent' ||
      (this.flightState === 'AfterburnerBoost' && canFlap && !isHovering);

    if (isHovering || isHybridFlapping) {
      this.flowSeparated = false;
    }

    // 8a. Dive-to-Climb Kinetic Energy (Ek, 0-100%) reservoir update
    const speedEk = this.computeSpeedEkRatio(tasKts);
    const isDiving =
      !this.grounded &&
      (this.velocity.y < -2.0 ||
        (currentAttitude.pitchDeg < -12 && this.wingSweep > 0.25));
    const isOverPullBleed =
      aoaDeg > EK_BLEED_AOA_DEG ||
      (this.wingSweep < 0.25 && Math.abs(aoaDeg) > EK_BLEED_AOA_DEG);

    if (this.grounded) {
      this.ekNormalized = 0;
    } else if (isDiving) {
      // Tucking wings (F) in dive reduces drag and builds Ek charge faster
      const diveDepthFactor = clamp(-this.velocity.y / 38, 0, 0.35);
      const diveChargeTarget = clamp(
        speedEk * (1 + 0.3 * this.wingSweep) +
          (0.16 + diveDepthFactor) * this.wingSweep,
        0,
        1,
      );
      this.ekNormalized = moveTowards(
        this.ekNormalized,
        Math.max(this.ekNormalized, diveChargeTarget),
        (0.55 + 0.55 * this.wingSweep) * dt,
      );
    } else if (isOverPullBleed) {
      // Over-pulling > 18 deg AoA rapidly bleeds Ek via vortex shedding
      const bleedSeverity = clamp((Math.abs(aoaDeg) - EK_BLEED_AOA_DEG) / 10, 0.2, 1.5);
      this.ekNormalized = clamp(
        Math.min(this.ekNormalized, speedEk) - 0.52 * bleedSeverity * dt,
        0,
        1,
      );
    } else {
      // Smoothly track speed kinetic ratio during cruise / zoom climb discharge
      this.ekNormalized = moveTowards(this.ekNormalized, speedEk, 0.32 * dt);
    }

    // Zoom-climb efficiency window: pulling up at 10-15 deg AoA converts Ek into climb (zero Stamina)
    let zoomWindowEfficiency = 0;
    if (
      !this.grounded &&
      this.ekNormalized > 0.08 &&
      aoaDeg >= 8 &&
      aoaDeg <= 17
    ) {
      // Peaks across 10-15 deg AoA
      if (aoaDeg >= 10 && aoaDeg <= 15) {
        zoomWindowEfficiency = 1;
      } else if (aoaDeg < 10) {
        zoomWindowEfficiency = (aoaDeg - 8) / 2;
      } else {
        zoomWindowEfficiency = (17 - aoaDeg) / 2;
      }
    }

    // 8b. Aerodynamic Lift, Drag, Ek Zoom-Climb Conversion & Lateral Keel Stability
    if (!this.grounded && airSpeedMps > 0.1) {
      const qBar = 0.5 * rho * airSpeedMps * airSpeedMps;
      const wingFlowBlend = smoothstep(3.0, 12.0, forwardAirMps);
      const qBarLift = 0.5 * rho * forwardAirMps * forwardAirMps;
      const effectiveWingAoa = isHybridFlapping
        ? clamp(aoaDeg, 2, 16)
        : isHovering
          ? clamp(aoaDeg, 0, 14)
          : aoaDeg;

      let cl = evaluateCL(
        effectiveWingAoa,
        effectiveWingSweep,
        this.wingFlare,
        this.flowSeparated,
        this.flightMode,
        kit.baseStallKts,
      );
      if (!this.flowSeparated && forwardAirMps > 16) {
        const refStall = BOOSTER_KITS[0].baseStallKts;
        const kitLiftScale =
          kit.baseStallKts > 0
            ? (refStall * refStall) / (kit.baseStallKts * kit.baseStallKts)
            : 1;
        const baseCamberCl =
          CL_ZERO_AOA *
          (1 - SWEEP_CL_REDUCTION * effectiveWingSweep) *
          kitLiftScale;
        const cosRoll = Math.cos(currentAttitude.rollDeg * DEG_TO_RAD);
        const bankLiftFactor =
          cosRoll > 0.25 ? 1 / clamp(cosRoll, 0.72, 1.0) : 1.0;
        const clForLevel1G =
          (weightN * bankLiftFactor) / Math.max(1, qBarLift * WING_AREA_M2);
        if (baseCamberCl > clForLevel1G) {
          const reflexBlend = smoothstep(24, 38, forwardAirMps);
          const targetCamberCl = Math.max(0.02, clForLevel1G);
          cl -= (baseCamberCl - targetCamberCl) * reflexBlend;
        }
      }
      let cd = evaluateCD(
        effectiveWingAoa,
        effectiveWingSweep,
        payloadNorm,
        this.wingFlare,
        this.flowSeparated,
        sideslipDeg,
        iasKts,
        kit.diveCapKts,
      );

      // Efficient 10-15 deg AoA pull-up reduces induced drag penalty; > 18 deg AoA bleeds Ek
      if (zoomWindowEfficiency > 0) {
        cd *= 1 - 0.28 * zoomWindowEfficiency * this.ekNormalized;
      } else if (isOverPullBleed) {
        const bleedDrag =
          0.16 * clamp((Math.abs(aoaDeg) - EK_BLEED_AOA_DEG) / 10, 0, 1.4);
        cd += bleedDrag;
      }

      const flapAeroScale = isHybridFlapping
        ? smoothstep(14, 34, forwardAirMps)
        : 1;
      const liftMag = qBarLift * WING_AREA_M2 * cl * wingFlowBlend * flapAeroScale;
      let dragMag = qBar * WING_AREA_M2 * cd;
      if (isHybridFlapping || isHovering) {
        dragMag *= clamp(forwardAirMps / 14, 0.18, 1);
      }

      this.tmpAirDir.copy(this.tmpVAir).divideScalar(airSpeedMps);

      // Drag opposes relative airflow strictly
      this.tmpForceNonGrav.addScaledVector(this.tmpAirDir, -dragMag);

      // Lift acts perpendicular to airflow in the banked wing symmetry plane: right x airDir
      this.tmpLiftDir.crossVectors(this.right, this.tmpAirDir);
      const liftDirLenSq = this.tmpLiftDir.lengthSq();
      if (liftDirLenSq > 1e-6) {
        this.tmpLiftDir.divideScalar(Math.sqrt(liftDirLenSq));
      } else {
        this.tmpLiftDir.copy(this.up);
      }
      this.tmpForceNonGrav.addScaledVector(this.tmpLiftDir, liftMag);

      // Ek zoom-climb conversion (10-15 deg AoA + Shift converts stored dive Ek into zoom climb, 0 Stamina)
      if (zoomWindowEfficiency > 0 && (canBoost || this.velocity.y > 0.5)) {
        const boostZoomGain = canBoost ? 0.36 : 0.2;
        const zoomAssistN =
          weightN * boostZoomGain * this.ekNormalized * zoomWindowEfficiency;
        this.tmpForceNonGrav.addScaledVector(this.tmpLiftDir, zoomAssistN * 0.65);
        this.tmpForceNonGrav.addScaledVector(this.forward, zoomAssistN * 0.35);
      }

      // Lateral sideslip keel damping force perpendicular to airDir
      this.tmpSideDir.crossVectors(this.tmpAirDir, this.tmpLiftDir);
      const sideDirLenSq = this.tmpSideDir.lengthSq();
      if (sideDirLenSq > 1e-6) {
        this.tmpSideDir.divideScalar(Math.sqrt(sideDirLenSq));
        const sideVel = this.tmpVAir.dot(this.tmpSideDir);
        const sideForce =
          -sideVel *
          0.5 *
          rho *
          Math.max(airSpeedMps, 8) *
          WING_AREA_M2 *
          LATERAL_KEEL_DRAG;
        this.tmpForceNonGrav.addScaledVector(this.tmpSideDir, sideForce);
      }
    }

    // 8c. Organic Wing Flapping (F_WingFlap), Helicopter Vertical Climb & Fixed-Wing Glide
    const flapStaminaMult = 0.65 + 0.35 * clamp(this.stamina / 0.3, 0, 1);
    const climbDensityFloor = clamp(0.72 + 0.28 * rhoRatio, 0.72, 1.0);

    if (isHovering) {
      this.flapPhase = (this.flapPhase + HOVER_FLAP_CYCLE_HZ * dt) % 1;
      const cyclicPulse = 1 + 0.09 * Math.sin(this.flapPhase * Math.PI * 2);

      // Explicit Flare + Flap vertical sink arrest & sustained hover climb
      let desiredUpAccel = GRAVITY_MPS2 + 7.5;
      if (this.velocity.y < 0) {
        desiredUpAccel += clamp(-this.velocity.y * 1.65, 0, 14.0);
      } else if (this.velocity.y > 9.5) {
        desiredUpAccel -= clamp((this.velocity.y - 9.5) * 1.5, 0, 11.0);
      }

      const hoverUpForce =
        totalMassKg *
        desiredUpAccel *
        cyclicPulse *
        flapStaminaMult *
        climbDensityFloor;

      this.tmpForceNonGrav.y += hoverUpForce * 0.88;
      this.tmpForceNonGrav.addScaledVector(this.up, hoverUpForce * 0.12);
      if (forwardPush > 0.05) {
        this.tmpForceNonGrav.addScaledVector(
          this.tmpHorizForward,
          forwardPush * weightN * 0.55 * flapStaminaMult,
        );
      } else if (input.pitch > 0.05) {
        this.tmpForceNonGrav.addScaledVector(
          this.tmpHorizForward,
          -clamp(input.pitch, 0, 1) * weightN * 0.18 * flapStaminaMult,
        );
      }

      // Horizontal hover damping for pinpoint rooftop pad touchdowns
      this.tmpForceNonGrav.x += -this.velocity.x * totalMassKg * 1.45;
      this.tmpForceNonGrav.z += -this.velocity.z * totalMassKg * 1.45;

      // Payload mass increases hover stamina drain up to +75% at 500 kg
      const hoverDrain =
        STAMINA_DRAIN_HOVER_PER_S * (1 + 0.75 * payloadNorm) * dt;
      this.stamina = clamp(this.stamina - hoverDrain, 0, 1);
    } else if (isHybridFlapping) {
      this.flapPhase = (this.flapPhase + FLAP_CYCLE_HZ * dt) % 1;
      const downstroke = Math.max(0, Math.sin(this.flapPhase * Math.PI * 2));
      const pulse = 0.85 + 0.55 * downstroke;
      const payloadEffort = 1 + 0.45 * payloadNorm;

      const flapLiftRegime = 1 - smoothstep(85, SPEED_REGIME_RIGID_KTS, iasKts);
      const rigidTaper =
        1 - smoothstep(SPEED_REGIME_GLIDE_KTS, SPEED_REGIME_RIGID_KTS, iasKts);

      const upwardFlapLift =
        FLAP_LIFT_PULSE_N *
        payloadEffort *
        flapLiftRegime *
        pulse *
        flapStaminaMult *
        climbDensityFloor;

      // Pure perpendicular-to-pitch-axis wing lift strictly along dragon body-up (this.up)
      const velAlongUp = this.velocity.dot(this.up);
      const speedCap =
        velAlongUp > 16.0
          ? clamp(1 - (velAlongUp - 16.0) / 8.0, 0, 1)
          : 1;
      const regulatedLift =
        upwardFlapLift > weightN
          ? weightN + (upwardFlapLift - weightN) * speedCap
          : upwardFlapLift;
      this.tmpForceNonGrav.addScaledVector(this.up, regulatedLift);

      // Gentle horizontal hover stabilization only when wings are nearly level & slow
      if (
        this.up.y > 0.996 &&
        Math.hypot(this.velocity.x, this.velocity.z) < 12
      ) {
        this.tmpForceNonGrav.x += -this.velocity.x * totalMassKg * 0.45;
        this.tmpForceNonGrav.z += -this.velocity.z * totalMassKg * 0.45;
      }

      const flapDrain =
        STAMINA_DRAIN_FLAP_PER_S *
        (1 + 0.45 * payloadNorm) *
        rigidTaper *
        dt;
      this.stamina = clamp(this.stamina - flapDrain, 0, 1);
    } else {
      // Locked fixed-wing rest pose: return wingbeat cleanly to 0 (no phantom idle flapping)
      if (this.flapPhase > 0) {
        if (this.flapPhase > 0.5) {
          this.flapPhase += 3.5 * dt;
          if (this.flapPhase >= 1) this.flapPhase = 0;
        } else {
          this.flapPhase = Math.max(0, this.flapPhase - 3.5 * dt);
        }
      }

      // True fixed-wing glider airfoil conversion: sinking slowly with spread wings converts sink into forward glide
      if (
        !this.grounded &&
        !canBoost &&
        this.wingSweep < 0.35 &&
        this.wingFlare < 0.25 &&
        this.velocity.y < -0.25
      ) {
        const lowSpeedGlide = 1 - smoothstep(14, 30, forwardAirMps);
        if (lowSpeedGlide > 0.01) {
          const sinkMps = clamp(-this.velocity.y, 0, 11);
          const glideFwdN =
            totalMassKg * sinkMps * 2.4 * lowSpeedGlide * rhoRatio;
          this.tmpForceNonGrav.addScaledVector(this.tmpHorizForward, glideFwdN);
          const wingCushionN =
            totalMassKg * Math.min(sinkMps, 7.5) * 1.45 * lowSpeedGlide * rhoRatio;
          this.tmpForceNonGrav.addScaledVector(this.up, wingCushionN);
        }
      }

      // Stamina recharges in Grounded, glides, dives, and > 140 kts rigid-body flight
      let regenRate = this.grounded
        ? STAMINA_REGEN_GROUND_PER_S
        : STAMINA_REGEN_GLIDE_PER_S;
      if (isDiving || iasKts > SPEED_REGIME_RIGID_KTS) {
        regenRate += 0.08;
      }
      this.stamina = clamp(this.stamina + regenRate * dt, 0, 1);
    }

    // 8d. Forward-Facing Saddle Boosters (F_JetAxial, Shift) — Strict Nose-Vector Lift Rule
    if (this.flightState === 'AfterburnerBoost' && kit.maxThrustN > 0) {
      this.boosterThrottle = moveTowards(
        this.boosterThrottle,
        1,
        BOOSTER_SPOOL_RATE * dt,
      );
      // Strictly along forward nose vector with +/- 15 deg pitch gimbal stabilization trim;
      // above 140 kts delivers 100% pure axial boost.
      const gimbalScale = 1 - 0.65 * rigidBodyBlend;
      const gimbalRad =
        clamp(input.pitch, -1, 1) *
        BOOSTER_GIMBAL_MAX_DEG *
        gimbalScale *
        DEG_TO_RAD;
      this.tmpThrustLocal.set(0, Math.sin(gimbalRad), Math.cos(gimbalRad));
      this.tmpThrustWorld
        .copy(this.tmpThrustLocal)
        .applyQuaternion(this.orientation)
        .normalize();

      const thrustN = kit.maxThrustN * this.boosterThrottle;
      this.tmpForceNonGrav.addScaledVector(this.tmpThrustWorld, thrustN);

      this.boosterHeat = clamp(this.boosterHeat + kit.heatRate * dt, 0, 1);
      if (this.boosterHeat >= 1) {
        // 100% Thruster Heat triggers exact 3s OVERHEAT lockout
        this.boosterOverheated = true;
        this.overheatLockoutTimerS = BOOSTER_OVERHEAT_LOCKOUT_S;
      }
    } else {
      this.boosterThrottle = moveTowards(
        this.boosterThrottle,
        0,
        BOOSTER_SPOOL_RATE * 1.4 * dt,
      );
      let coolRate =
        BOOSTER_COOL_BASE_PER_S +
        BOOSTER_COOL_AIRFLOW_PER_S * clamp(iasKts / 210, 0, 1.3);
      if (isDiving) {
        // Tucking wings (F) in a dive rapidly ram-cools thrusters
        coolRate +=
          BOOSTER_COOL_DIVE_PER_S *
          (0.55 + 0.65 * this.wingSweep) *
          clamp(-this.velocity.y / 20, 0.2, 1.3);
      }
      if (this.envSample.inUpdraft) {
        coolRate += BOOSTER_COOL_UPDRAFT_PER_S;
      }

      this.boosterHeat = clamp(this.boosterHeat - coolRate * dt, 0, 1);
      if (
        this.boosterOverheated &&
        this.overheatLockoutTimerS <= 0 &&
        this.boosterHeat <= Math.max(BOOSTER_OVERHEAT_RESET, 0.75)
      ) {
        this.boosterOverheated = false;
      }
    }

    // 9. Linear velocity & position integration
    if (this.grounded) {
      const horizAx = this.tmpForceNonGrav.x / totalMassKg;
      const horizAz = this.tmpForceNonGrav.z / totalMassKg;
      this.velocity.x += horizAx * dt;
      this.velocity.z += horizAz * dt;

      const frictionDecay = Math.exp(
        (this.flightState === 'AfterburnerBoost' ? -0.35 : -3.5) * dt,
      );
      this.velocity.x *= frictionDecay;
      this.velocity.z *= frictionDecay;
      if (Math.hypot(this.velocity.x, this.velocity.z) < 0.05) {
        this.velocity.x = 0;
        this.velocity.z = 0;
      }

      const netUpwardForce = this.tmpForceNonGrav.y - weightN;
      if (netUpwardForce > 0) {
        this.grounded = false;
        this.onPadId = null;
        this.velocity.y = (netUpwardForce / totalMassKg) * dt;
        this.position.addScaledVector(this.velocity, dt);
      } else {
        this.velocity.y = 0;
        this.position.x += this.velocity.x * dt;
        this.position.z += this.velocity.z * dt;
        this.position.y = this.envSample.surfaceY;
      }
      this.smoothedGLoad = moveTowards(this.smoothedGLoad, 1, 6 * dt);
    } else {
      let carveG = 0;
      const ax = this.tmpForceNonGrav.x / totalMassKg;
      let ay = this.tmpForceNonGrav.y / totalMassKg - GRAVITY_MPS2;
      const az = this.tmpForceNonGrav.z / totalMassKg;

      // Soft service ceiling enforcement at CEILING_FT (3,000 ft)
      const ceilingM = CEILING_FT * FT_TO_M;
      const softCeilingStartM = (CEILING_FT - 160) * FT_TO_M;
      if (this.position.y > softCeilingStartM && (this.velocity.y > 0 || ay > 0)) {
        const ceilT = clamp(
          (this.position.y - softCeilingStartM) / (ceilingM - softCeilingStartM),
          0,
          1.5,
        );
        if (ay > 0) {
          ay *= Math.max(0, 1 - ceilT);
        }
        ay -= ceilT * GRAVITY_MPS2 * 1.1;
      }

      this.velocity.x += ax * dt;
      this.velocity.y += ay * dt;
      this.velocity.z += az * dt;

      // Energy-conserving high-G turn & rudder velocity carving (translates forward inertia into turn)
      if (!isHybridFlapping && !isHovering) {
        this.tmpVAir.set(
          this.velocity.x - this.envSample.windX,
          this.velocity.y - this.envSample.windY,
          this.velocity.z - this.envSample.windZ,
        );
        const speed = this.tmpVAir.length();
        if (speed > 10) {
          const vFwd = this.tmpVAir.dot(this.forward);
          const vUp = this.tmpVAir.dot(this.up);
          const vSide = this.tmpVAir.dot(this.right);
          const wingFlow =
            smoothstep(8, 28, speed) *
            (1 - 0.35 * effectiveWingSweep) *
            clamp(0.65 + 0.35 * rhoRatio, 0.65, 1);

          const pitchPull = clamp(Math.abs(input.pitch), 0, 1);
          const yawPull = clamp(Math.abs(input.yaw), 0, 1);
          const carveAlpha = smoothstep(5, 16, Math.abs(aoaDeg));
          const pitchCarveRate = (0.45 * carveAlpha + 9.2 * pitchPull) * wingFlow;
          const yawCarveRate = (1.6 + 6.0 * yawPull) * wingFlow;

          const newUp = vUp * Math.exp(-pitchCarveRate * dt);
          const newSide = vSide * Math.exp(-yawCarveRate * dt);
          const perpSq = newUp * newUp + newSide * newSide;
          const turnBleed = Math.exp(
            -(0.035 * pitchPull + 0.025 * yawPull) * wingFlow * dt,
          );
          const targetSpeed = speed * turnBleed;
          const fwdSign = vFwd >= -2 ? 1 : -1;
          const newFwd =
            fwdSign * Math.sqrt(Math.max(0, targetSpeed * targetSpeed - perpSq));

          carveG = clamp((newUp - vUp) / (dt * GRAVITY_MPS2), -4, 9);

          this.velocity
            .set(
              this.envSample.windX,
              this.envSample.windY,
              this.envSample.windZ,
            )
            .addScaledVector(this.forward, newFwd)
            .addScaledVector(this.up, newUp)
            .addScaledVector(this.right, newSide);
        }
      }

      this.position.addScaledVector(this.velocity, dt);

      if (this.position.y > ceilingM) {
        this.position.y = ceilingM;
        if (this.velocity.y > 0) {
          this.velocity.y = 0;
        }
      }

      const halfArena = WORLD_SIZE_M * 0.5;
      const softBorder = halfArena - 120;
      if (Math.abs(this.position.x) > softBorder) {
        const signX = Math.sign(this.position.x);
        const pen = Math.abs(this.position.x) - softBorder;
        this.velocity.x -= signX * pen * 0.35 * dt;
        this.position.x = clamp(this.position.x, -halfArena, halfArena);
      }
      if (Math.abs(this.position.z) > softBorder) {
        const signZ = Math.sign(this.position.z);
        const pen = Math.abs(this.position.z) - softBorder;
        this.velocity.z -= signZ * pen * 0.35 * dt;
        this.position.z = clamp(this.position.z, -halfArena, halfArena);
      }

      const instantG = clamp(this.tmpForceNonGrav.dot(this.up) / weightN + carveG, -4, 9);
      this.smoothedGLoad += (instantG - this.smoothedGLoad) * Math.min(1, 12 * dt);

      this.sampleEnvironment(env);
      if (
        this.position.y <= this.envSample.surfaceY + 0.05 &&
        this.velocity.y <= 1.2
      ) {
        this.position.y = this.envSample.surfaceY;
        this.velocity.y = 0;
        this.grounded = true;
        this.onPadId = this.envSample.padId;
        this.flightState = 'Grounded';
        this.flowSeparated = false;
        this.wingSweep = 0;
        this.wingFlare = 0;
        this.ekNormalized = 0;
      }
    }

    // 10. Final post-step airspeed & telemetry snapshot
    const finalRho = computeAirDensity(this.position.y * M_TO_FT);
    this.tmpVAir.set(
      this.velocity.x - this.envSample.windX,
      this.velocity.y - this.envSample.windY,
      this.velocity.z - this.envSample.windZ,
    );
    const finalAirSpeed = this.tmpVAir.length();
    const finalTasKts = finalAirSpeed * MPS_TO_KTS;
    const finalIasKts = clamp(
      finalAirSpeed * Math.sqrt(finalRho / SEA_LEVEL_RHO) * MPS_TO_KTS,
      0,
      MAX_IAS_KTS,
    );

    this.syncTelemetry(finalIasKts, finalTasKts, aoaDeg, sideslipDeg);
  }

  private resolveFlightState(
    canFlap: boolean,
    canBoost: boolean,
    input: ControlInput,
    iasKts: number,
    dynamicStallKts: number,
    pitchDeg: number,
  ): void {
    if (this.grounded) {
      if (canFlap) {
        this.grounded = false;
        this.onPadId = null;
        this.velocity.y = Math.max(this.velocity.y, 10.5);
        if (input.flare || pitchDeg > 24) {
          this.flightState = 'PostStallHover';
        } else {
          this.flightState = 'FlappingAscent';
        }
        return;
      }
      if (canBoost) {
        this.flightState = 'AfterburnerBoost';
        return;
      }
      this.flightState = 'Grounded';
      return;
    }

    if (canBoost) {
      this.flightState = 'AfterburnerBoost';
      return;
    }

    if (canFlap) {
      // Enter PostStallHover ONLY when explicitly holding Flare + Flap at low speed
      const hoverEntry =
        iasKts < dynamicStallKts + STALL_STAGE1_MARGIN_KTS && input.flare;
      if (hoverEntry) {
        this.flightState = 'PostStallHover';
        this.flowSeparated = false;
        return;
      }
      this.flightState = 'FlappingAscent';
      return;
    }

    // Dragon vertical-flight freedom: always glide smoothly without forced stall state
    this.flightState = 'ExtendedWingGlide';
  }

  private integrateOrientation(
    dt: number,
    input: ControlInput,
    iasKts: number,
    dynamicStallKts: number,
    aoaDeg: number,
    sideslipDeg: number,
    pitchDeg: number,
    rollDeg: number,
    massInertiaScale: number,
    forwardAirMps: number,
  ): void {
    const pitchCmd = clamp(input.pitch, -1, 1);
    const rollCmd = clamp(input.roll, -1, 1);
    const yawCmd = clamp(input.yaw, -1, 1);

    if (this.grounded) {
      const targetPitchRate =
        pitchDeg > 35 && pitchCmd > 0
          ? 0
          : pitchDeg < -5 && pitchCmd < 0
            ? 0
            : pitchCmd * MAX_PITCH_RATE_RAD * 0.45;
      const targetYawRate = yawCmd * MAX_YAW_RATE_RAD * 0.85;
      const targetRollRate = clamp(-rollDeg * DEG_TO_RAD * 4.5, -1.5, 1.5);

      this.pitchRate +=
        (targetPitchRate - this.pitchRate) * Math.min(1, PITCH_RESPONSE_RATE * dt);
      this.yawRate +=
        (targetYawRate - this.yawRate) * Math.min(1, YAW_RESPONSE_RATE * dt);
      this.rollRate +=
        (targetRollRate - this.rollRate) * Math.min(1, ROLL_RESPONSE_RATE * dt);
    } else {
      const speedRatio = clamp(iasKts / Math.max(35, dynamicStallKts), 0, 2.2);
      const highSpeedStiffen =
        iasKts > 190 ? clamp(1 - (iasKts - 190) / 320, 0.72, 1) : 1;

      const isMuscularActive =
        this.flightState === 'FlappingAscent' ||
        this.flightState === 'PostStallHover';
      const minPitchRollAuth = isMuscularActive ? 0.68 : 0.36;
      const aeroPitchRollAuth =
        clamp(minPitchRollAuth + 0.64 * speedRatio, minPitchRollAuth, 1.08) *
        highSpeedStiffen;

      const isPostStall = this.flightState === 'PostStallHover';
      const yawAuthority = isPostStall
        ? POST_STALL_YAW_AUTHORITY
        : clamp(0.95 + 0.18 * speedRatio, 0.95, 1.15);

      let effectivePitchCmd = pitchCmd;
      if (
        this.autoLevelEnabled &&
        this.flightMode === 'ARCADE' &&
        pitchCmd > 0 &&
        aoaDeg > STALL_WARN_AOA_DEG
      ) {
        const limiter = clamp(
          1 - (aoaDeg - STALL_WARN_AOA_DEG) / (STALL_AOA_ARCADE_DEG - STALL_WARN_AOA_DEG),
          0.15,
          1,
        );
        effectivePitchCmd *= limiter;
      }

      let targetPitchRate =
        effectivePitchCmd * MAX_PITCH_RATE_RAD * aeroPitchRollAuth;
      let targetRollRate = rollCmd * MAX_ROLL_RATE_RAD * aeroPitchRollAuth;
      let targetYawRate = yawCmd * MAX_YAW_RATE_RAD * yawAuthority;

      // Bank-to-turn kinematic coordination & aerodynamic weathercock stability
      // Suppressed during low-speed wing flapping so flapping pulls strictly on-axis without twisting roll/yaw
      const flapTurnSuppress = isMuscularActive
        ? smoothstep(18, 34, forwardAirMps)
        : 1;
      const steepBankTaper = 1 - smoothstep(65, 82, Math.abs(rollDeg));
      const forwardAeroBlend = smoothstep(8, 22, forwardAirMps);
      const rollRad = rollDeg * DEG_TO_RAD;
      const pitchRad = pitchDeg * DEG_TO_RAD;
      const speedMps = Math.max(16, forwardAirMps);
      const cosRollTurn = Math.cos(rollRad);
      const bankTurnLiftFactor =
        cosRollTurn > 0.25 ? 1 / clamp(cosRollTurn, 0.72, 1.0) : 1.0;
      const bankedTurnRateWorld =
        ((GRAVITY_MPS2 *
          Math.sin(rollRad) *
          bankTurnLiftFactor *
          Math.cos(pitchRad)) /
          speedMps) *
        forwardAeroBlend *
        flapTurnSuppress;

      const bankTurnGain =
        (this.flightMode === 'ARCADE' ? 0.94 : 0.92) * steepBankTaper;
      targetYawRate += bankedTurnRateWorld * Math.cos(rollRad) * bankTurnGain;
      targetPitchRate += bankedTurnRateWorld * Math.sin(rollRad) * bankTurnGain;

      if (iasKts > 15 && this.flightState !== 'PostStallHover') {
        const rudderOverride = 1 - clamp(Math.abs(yawCmd) * 1.15, 0, 0.95);
        const weathercockGain =
          WEATHERCOCK_YAW_STABILITY *
          clamp(iasKts / 110, 0.2, 1.1) *
          flapTurnSuppress *
          rudderOverride;
        targetYawRate += -sideslipDeg * DEG_TO_RAD * weathercockGain;
      }

      if (
        forwardAirMps > 12 &&
        this.flightState !== 'PostStallHover' &&
        this.flightState !== 'FlappingAscent' &&
        Math.abs(pitchCmd) < 0.06
      ) {
        const deadbandDeg = 12;
        const absAoa = Math.abs(aoaDeg);
        if (absAoa > deadbandDeg) {
          const aeroStabBlend = smoothstep(12, 28, forwardAirMps);
          const excessAoaRad =
            Math.sign(aoaDeg) *
            clamp(absAoa - deadbandDeg, 0, 25) *
            DEG_TO_RAD;
          targetPitchRate +=
            -excessAoaRad * PITCH_STATIC_STABILITY * 0.45 * aeroStabBlend;
        }
      }

      // Optional Auto-Leveling (OFF by default so sticks hold exact roll/pitch attitude)
      if (this.autoLevelEnabled && this.flightMode === 'ARCADE') {
        if (Math.abs(rollCmd) < 0.06) {
          const autoRoll = clamp(
            -rollRad * ARCADE_AUTO_LEVEL_ROLL_GAIN,
            -MAX_ROLL_RATE_RAD * 0.65,
            MAX_ROLL_RATE_RAD * 0.65,
          );
          targetRollRate += autoRoll;
        }
        if (Math.abs(pitchCmd) < 0.06 && Math.abs(rollDeg) < 55) {
          const pitchErrRad = (ARCADE_TRIM_PITCH_DEG - pitchDeg) * DEG_TO_RAD;
          const autoPitch = clamp(
            pitchErrRad * ARCADE_AUTO_LEVEL_PITCH_GAIN,
            -MAX_PITCH_RATE_RAD * 0.45,
            MAX_PITCH_RATE_RAD * 0.45,
          );
          targetPitchRate += autoPitch;
        }
      }

      if (this.autoLevelEnabled && this.flightState === 'PostStallHover') {
        if (Math.abs(rollCmd) < 0.08) {
          targetRollRate += clamp(-rollRad * 2.4, -1.6, 1.6);
        }
        if (Math.abs(pitchCmd) < 0.08) {
          const hoverTrimErr = (18 - pitchDeg) * DEG_TO_RAD;
          targetPitchRate += clamp(hoverTrimErr * 1.4, -1.0, 1.0);
        }
      }

      // Payload mass increases rotational inertia (slower angular response up to 500 kg)
      const inertiaGain = clamp(0.55 + 0.45 * massInertiaScale, 0.55, 1);
      this.pitchRate +=
        (targetPitchRate - this.pitchRate) *
        Math.min(1, PITCH_RESPONSE_RATE * inertiaGain * dt);
      this.rollRate +=
        (targetRollRate - this.rollRate) *
        Math.min(1, ROLL_RESPONSE_RATE * inertiaGain * dt);
      this.yawRate +=
        (targetYawRate - this.yawRate) *
        Math.min(1, YAW_RESPONSE_RATE * inertiaGain * dt);
    }

    // Exact Lie-group exponential map on unit quaternion q (ZERO Euler gimbal lock)
    const wx = -this.pitchRate;
    const wy = -this.yawRate;
    const wz = this.rollRate;
    const omegaMag = Math.hypot(wx, wy, wz);

    if (omegaMag > 1e-8) {
      const halfAngle = 0.5 * omegaMag * dt;
      const sinHalfOverMag = Math.sin(halfAngle) / omegaMag;
      this.tmpDeltaQ.set(
        wx * sinHalfOverMag,
        wy * sinHalfOverMag,
        wz * sinHalfOverMag,
        Math.cos(halfAngle),
      );
      this.orientation.multiply(this.tmpDeltaQ);
    }
    this.orientation.normalize();
  }

  private updateBasisVectors(): void {
    this.forward.copy(LOCAL_FORWARD).applyQuaternion(this.orientation).normalize();
    this.up.copy(LOCAL_UP).applyQuaternion(this.orientation).normalize();
    this.right.copy(LOCAL_RIGHT).applyQuaternion(this.orientation).normalize();
  }

  private computeAttitudeAngles(): {
    pitchDeg: number;
    rollDeg: number;
    headingDeg: number;
  } {
    const pitchDeg = Math.asin(clamp(this.forward.y, -1, 1)) * RAD_TO_DEG;
    const horizLen = Math.hypot(this.forward.x, this.forward.z);

    let headingDeg = this.lastValidHeadingDeg;
    let rollDeg = 0;

    if (horizLen > 1e-4) {
      headingDeg = wrapDegrees360(
        Math.atan2(-this.forward.x, this.forward.z) * RAD_TO_DEG,
      );
      this.lastValidHeadingDeg = headingDeg;

      this.tmpHorizonRight
        .crossVectors(this.forward, WORLD_UP)
        .normalize();
      this.tmpHorizonUp
        .crossVectors(this.tmpHorizonRight, this.forward)
        .normalize();

      rollDeg =
        Math.atan2(
          this.up.dot(this.tmpHorizonRight),
          this.up.dot(this.tmpHorizonUp),
        ) * RAD_TO_DEG;
    }

    return { pitchDeg, rollDeg, headingDeg };
  }

  private computeDynamicStallKts(): number {
    const kit = BOOSTER_KITS[this.boosterKitId];
    const totalMassKg = BASE_MASS_KG + this.payloadKg;
    return kit.baseStallKts * Math.sqrt(totalMassKg / BASE_MASS_KG);
  }

  private computeSpeedEkRatio(tasKts: number): number {
    if (tasKts <= EK_MIN_REF_KTS) {
      return 0;
    }
    const minSq = EK_MIN_REF_KTS * EK_MIN_REF_KTS;
    const maxSq = EK_MAX_REF_KTS * EK_MAX_REF_KTS;
    return clamp((tasKts * tasKts - minSq) / (maxSq - minSq), 0, 1);
  }

  private sampleEnvironment(env?: PhysicsEnvironment): void {
    const px = this.position.x;
    const py = this.position.y;
    const pz = this.position.z;

    let surfaceY = env?.groundHeightM ?? 0;
    let padId: string | null = null;
    let detectedZone: ZoneId | null = env?.zoneId ?? null;

    let windX = env?.windVelocityMps?.x ?? 0;
    let windY = env?.windVelocityMps?.y ?? 0;
    let windZ = env?.windVelocityMps?.z ?? 0;
    let inUpdraft = windY > 1.5;

    const volumes = env?.volumes ?? this.defaultVolumes;
    for (let i = 0; i < volumes.length; i++) {
      const vol = volumes[i];
      switch (vol.kind) {
        case 'rooftopPad': {
          const withinX = Math.abs(px - vol.center.x) <= vol.halfExtents.x;
          const withinZ = Math.abs(pz - vol.center.z) <= vol.halfExtents.z;
          if (withinX && withinZ && py >= vol.surfaceY - 1.5) {
            if (vol.surfaceY >= surfaceY) {
              surfaceY = vol.surfaceY;
              padId = vol.id;
              detectedZone ??= vol.zone;
            }
          }
          break;
        }
        case 'aabb': {
          if (
            vol.solid &&
            px >= vol.min.x &&
            px <= vol.max.x &&
            pz >= vol.min.z &&
            pz <= vol.max.z &&
            py >= vol.max.y - 1.5
          ) {
            if (vol.max.y > surfaceY) {
              surfaceY = vol.max.y;
              padId = null;
              detectedZone ??= vol.zone;
            }
          }
          break;
        }
        case 'thermal': {
          const dx = px - vol.center.x;
          const dz = pz - vol.center.z;
          const distSq = dx * dx + dz * dz;
          const rSq = vol.radiusM * vol.radiusM;
          if (
            distSq <= rSq &&
            py >= vol.center.y &&
            py <= vol.center.y + vol.heightM
          ) {
            const radialFalloff = 1 - Math.sqrt(distSq) / Math.max(1, vol.radiusM);
            windY += vol.updraftMps * (0.35 + 0.65 * radialFalloff);
            inUpdraft = true;
            detectedZone ??= vol.zone;
          }
          break;
        }
        case 'windShear': {
          if (
            px >= vol.min.x &&
            px <= vol.max.x &&
            py >= vol.min.y &&
            py <= vol.max.y &&
            pz >= vol.min.z &&
            pz <= vol.max.z
          ) {
            const gustX =
              Math.sin(this.simTimeS * 3.7 + px * 0.02) * vol.turbulence;
            const gustY =
              Math.cos(this.simTimeS * 5.1 + pz * 0.025) *
              vol.turbulence *
              0.55;
            const gustZ =
              Math.sin(this.simTimeS * 4.3 - pz * 0.018) * vol.turbulence;
            windX += vol.windVelocityMps.x + gustX;
            windY += vol.windVelocityMps.y + gustY;
            windZ += vol.windVelocityMps.z + gustZ;
            if (vol.windVelocityMps.y > 1.5) {
              inUpdraft = true;
            }
            detectedZone ??= vol.zone;
          }
          break;
        }
        case 'checkpointGate': {
          const dx = px - vol.center.x;
          const dy = py - vol.center.y;
          const dz = pz - vol.center.z;
          const distSq = dx * dx + dy * dy + dz * dz;
          if (distSq <= vol.radiusM * vol.radiusM) {
            if (this.lastVentedGateId !== vol.id) {
              this.lastVentedGateId = vol.id;
              this.ventBoosterHeat(vol.heatVentFraction);
            }
          } else if (
            this.lastVentedGateId === vol.id &&
            distSq > vol.radiusM * vol.radiusM * 2.25
          ) {
            this.lastVentedGateId = null;
          }
          break;
        }
      }
    }

    this.envSample.surfaceY = surfaceY;
    this.envSample.padId = padId;
    this.envSample.zoneId = detectedZone ?? this.inferZoneFromPosition(px, pz);
    this.envSample.windX = windX;
    this.envSample.windY = windY;
    this.envSample.windZ = windZ;
    this.envSample.inUpdraft = inUpdraft;
  }

  private inferZoneFromPosition(x: number, z: number): ZoneId {
    if (Math.abs(x) < 650 && z < 450 && z > -1100) {
      return 'CITY';
    }
    if (z >= 450 && z < 1250 && x <= 400) {
      return 'COUNTRYSIDE';
    }
    if (x > 400 || z <= -1100) {
      return 'CANYON';
    }
    return 'MOUNTAIN';
  }

  private syncTelemetry(
    iasKts: number,
    tasKts: number,
    aoaDeg: number,
    sideslipDeg: number,
  ): void {
    const attitude = this.computeAttitudeAngles();
    const totalMassKg = BASE_MASS_KG + this.payloadKg;
    const dynamicStallKts = this.computeDynamicStallKts();
    const groundSpeedKts =
      Math.hypot(this.velocity.x, this.velocity.z) * MPS_TO_KTS;
    const altitudeFt = this.position.y * M_TO_FT;
    const aglFt = Math.max(0, (this.position.y - this.envSample.surfaceY) * M_TO_FT);
    const verticalSpeedFpm = this.velocity.y * MPS_TO_FPM;
    const kineticEnergyJ = 0.5 * totalMassKg * this.velocity.lengthSq();

    // Dragon vertical-flight freedom: stall warnings disabled
    this.stallStage = 0;
    const stallWarning = false;

    const t = this.telemetry;
    t.position.copy(this.position);
    t.velocity.copy(this.velocity);
    t.orientation.copy(this.orientation);
    t.angularVelocity.set(this.pitchRate, this.yawRate, this.rollRate);
    t.forward.copy(this.forward);
    t.up.copy(this.up);
    t.right.copy(this.right);
    t.flightState = this.flightState;
    t.flightMode = this.flightMode;
    t.cameraMode = this.cameraMode;
    t.boosterKitId = this.boosterKitId;
    t.zoneId = this.zoneId;
    t.iasKts = iasKts;
    t.tasKts = tasKts;
    t.groundSpeedKts = groundSpeedKts;
    t.altitudeFt = altitudeFt;
    t.aglFt = aglFt;
    t.verticalSpeedFpm = verticalSpeedFpm;
    t.aoaDeg = aoaDeg;
    t.sideslipDeg = sideslipDeg;
    t.pitchDeg = attitude.pitchDeg;
    t.rollDeg = attitude.rollDeg;
    t.headingDeg = attitude.headingDeg;
    t.gLoad = this.grounded ? 1 : this.smoothedGLoad;
    t.dynamicStallKts = dynamicStallKts;
    t.payloadKg = this.payloadKg;
    t.totalMassKg = totalMassKg;
    t.stamina = this.stamina;
    t.boosterHeat = this.boosterHeat;
    t.boosterOverheated = this.boosterOverheated;
    t.boosterThrottle = this.boosterThrottle;
    t.wingSweep = this.wingSweep;
    t.wingFlare = this.wingFlare;
    t.flapPhase = this.flapPhase;
    t.kineticEnergyJ = kineticEnergyJ;
    t.stallWarning = stallWarning;
    t.grounded = this.grounded;
    t.onPadId = this.onPadId;
  }
}
