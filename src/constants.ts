import type { BoosterKitConfig, BoosterKitId, RooftopPadVolume, ZoneId } from './types';

// --- Fixed-timestep simulation & rendering limits ---
export const FIXED_DT = 1 / 60;
export const MAX_FRAME_TIME = 0.25; // clamp to avoid spiral-of-death after tab stalls
export const MAX_PIXEL_RATIO = 2;

// --- Physical constants & unit conversions ---
export const GRAVITY_MPS2 = 9.81;
export const SEA_LEVEL_RHO = 1.225; // kg / m^3
export const KTS_TO_MPS = 0.514444;
export const MPS_TO_KTS = 1 / KTS_TO_MPS;
export const M_TO_FT = 3.28084;
export const FT_TO_M = 1 / M_TO_FT;
export const MPS_TO_FPM = M_TO_FT * 60;

// --- Dragon mass, world bounds & atmosphere ---
export const BASE_MASS_KG = 600;
export const MAX_PAYLOAD_KG = 500;
export const WORLD_SIZE_M = 4000;
export const CEILING_FT = 3000;
export const AIR_DENSITY_DROP_FT = 1500;

// --- Saddle booster gimbal limit (+/- 15 deg along forward nose vector) ---
export const BOOSTER_GIMBAL_MAX_DEG = 15;

// --- Booster Kit tiers (Hotkeys 1 / 2 / 3 -> Kits 0 / 1 / 2) ---
export const BOOSTER_KITS: Readonly<Record<BoosterKitId, BoosterKitConfig>> = {
  0: {
    id: 0,
    name: 'Pure Organic',
    twr: 0.0,
    maxThrustN: 0,
    cruiseKts: 130,
    diveCapKts: 210,
    baseStallKts: 60,
    heatRate: 0.0,
  },
  1: {
    id: 1,
    name: 'Stock Saddle Boosters',
    twr: 0.92,
    maxThrustN: Math.round(BASE_MASS_KG * GRAVITY_MPS2 * 0.92),
    cruiseKts: 225,
    diveCapKts: 265,
    baseStallKts: 65,
    heatRate: 0.065,
  },
  2: {
    id: 2,
    name: 'Overclocked High-Thrust',
    twr: 1.75,
    maxThrustN: Math.round(BASE_MASS_KG * GRAVITY_MPS2 * 1.75),
    cruiseKts: 265,
    diveCapKts: 295,
    baseStallKts: 70,
    heatRate: 0.14,
  },
};

export const DEFAULT_BOOSTER_KIT: BoosterKitId = 1;

export const ZONE_ORDER: readonly ZoneId[] = [
  'CITY',
  'COUNTRYSIDE',
  'CANYON',
  'MOUNTAIN',
];

// --- Starting skyscraper rooftop landing pad (Zone 1: Neon Megalopolis) ---
export const STARTING_PAD: Readonly<RooftopPadVolume> = {
  kind: 'rooftopPad',
  id: 'city-hq-pad-01',
  zone: 'CITY',
  center: { x: 0, y: 140, z: 0 },
  halfExtents: { x: 18, y: 1, z: 18 },
  surfaceY: 140,
  headingDeg: 0,
};

// --- Angle & airspeed envelope limits ---
export const DEG_TO_RAD = Math.PI / 180;
export const RAD_TO_DEG = 180 / Math.PI;
export const MAX_IAS_KTS = 300;

// --- High-altitude barometric density drop-off (1,500 ft -> 3,000 ft ceiling) ---
export const CEILING_RHO_RATIO = 0.34; // rho(3,000 ft) / rho_0
export const MIN_RHO_RATIO = 0.08;

// --- Wing geometry & CL(alpha, wingSweep) aerodynamic lookup curve ---
export const WING_AREA_M2 = 16.5;
export const CL_ZERO_AOA = 0.54;
export const CL_LINEAR_LIMIT_DEG = 18;
export const CL_LINEAR_MAX = 1.70; // linear ramp reaches 1.70 at 18 deg
export const CL_PEAK_DEG = 19; // peaks in 18-20 deg band
export const CL_PEAK_MAX = 1.78;
export const CL_INCIPIENT_STALL_DEG = 20;
export const STALL_AOA_SIM_DEG = 22; // sharp post-stall drop past 22 deg
export const STALL_AOA_ARCADE_DEG = 27; // dampened stall onset in ARCADE mode
export const STALL_REATTACH_SIM_DEG = 14; // post-stall hysteresis recovery AoA
export const STALL_REATTACH_ARCADE_DEG = 17;
export const STALL_WARN_AOA_DEG = 17.5;
export const CL_POST_STALL_SCALE = 0.45;
export const SWEEP_CL_REDUCTION = 0.35;
export const FLARE_CL_BONUS = 0.14;

// --- CD(alpha, wingSweep, payloadDrag) drag polar & spikes ---
export const CD_ZERO_AOA = 0.0095;
export const SWEEP_CD_REDUCTION = 0.35;
export const CD_PAYLOAD_MAX = 0.018;
export const CD_ALPHA_QUAD_PER_DEG2 = 0.00022;
export const CD_BETA_QUAD_PER_DEG2 = 0.00025;
export const CD_HIGHSPEED_COEFF = 0.0115;
export const CD_HIGHSPEED_ONSET_KTS = 165;
export const CD_HIGHSPEED_SPAN_KTS = 90;
export const CD_FLARE_SPIKE = 0.58; // spikes on Ctrl/X wing flare
export const CD_STALL_SPIKE = 0.65; // spikes when stalled past 22 deg
export const LATERAL_KEEL_DRAG = 1.15;

// --- Quaternion rotational rates, stability & SIM / ARCADE mode tuning ---
export const MAX_PITCH_RATE_RAD = 105 * DEG_TO_RAD;
export const MAX_ROLL_RATE_RAD = 165 * DEG_TO_RAD;
export const MAX_YAW_RATE_RAD = 75 * DEG_TO_RAD;
export const POST_STALL_YAW_AUTHORITY = 1.35;
export const PITCH_RESPONSE_RATE = 7.5;
export const ROLL_RESPONSE_RATE = 10.5;
export const YAW_RESPONSE_RATE = 6.5;
export const WEATHERCOCK_YAW_STABILITY = 2.4;
export const PITCH_STATIC_STABILITY = 0.85;
export const STALL_NOSE_DROP_TORQUE = 1.15;
export const ARCADE_AUTO_LEVEL_ROLL_GAIN = 2.2;
export const ARCADE_AUTO_LEVEL_PITCH_GAIN = 1.6;
export const ARCADE_TRIM_PITCH_DEG = 2.0;

// --- 6-state machine & organic / hybrid propulsion baselines ---
export const TOUCHDOWN_CLEARANCE_M = 0.25;
export const WING_MORPH_RATE = 5.5;
export const BOOSTER_SPOOL_RATE = 14.0;
export const FLAP_CYCLE_HZ = 2.4;
export const HOVER_FLAP_CYCLE_HZ = 3.1;
export const FLAP_FORWARD_THRUST_N = 13500;
export const FLAP_LIFT_PULSE_N = 22000;
export const HOVER_VERTICAL_THRUST_FACTOR = 1.45;
export const STAMINA_DRAIN_FLAP_PER_S = 0.045;
export const STAMINA_DRAIN_HOVER_PER_S = 0.085;
export const STAMINA_REGEN_GLIDE_PER_S = 0.25;
export const STAMINA_REGEN_GROUND_PER_S = 0.45;
export const BOOSTER_COOL_BASE_PER_S = 0.18;
export const BOOSTER_COOL_AIRFLOW_PER_S = 0.26;
export const BOOSTER_OVERHEAT_RESET = 0.35;

