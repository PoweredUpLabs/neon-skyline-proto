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
    twr: 0.65,
    maxThrustN: Math.round(BASE_MASS_KG * GRAVITY_MPS2 * 0.65),
    cruiseKts: 210,
    diveCapKts: 250,
    baseStallKts: 65,
    heatRate: 0.14,
  },
  2: {
    id: 2,
    name: 'Overclocked High-Thrust',
    twr: 1.25,
    maxThrustN: Math.round(BASE_MASS_KG * GRAVITY_MPS2 * 1.25),
    cruiseKts: 250,
    diveCapKts: 285,
    baseStallKts: 70,
    heatRate: 0.32,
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
