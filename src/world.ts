import * as THREE from 'three';
import { FT_TO_M, STARTING_PAD, WORLD_SIZE_M } from './constants';
import {
  createBridgePanelSkin,
  createCanyonRockSkin,
  createRooftopPadSkin,
  createSkyscraperSkin,
  type BridgePanelSkinTextures,
  type CanyonRockSkinTextures,
  type RooftopPadSkinTextures,
  type SkyscraperSkinTextures,
} from './textures';
import type {
  AabbVolume,
  CheckpointGateVolume,
  RooftopPadVolume,
  ThermalUpdraftVolume,
  Vec3,
  WindShearVolume,
  WorldVolume,
  ZoneId,
} from './types';

export interface WorldEnvironmentQuery {
  groundHeight: number;
  rooftopPad: RooftopPadVolume | null;
  windVector: THREE.Vector3;
  updraftSpeed: number;
  collidingAABB: AabbVolume | null;
  zoneId: ZoneId;
}

export interface CircuitState {
  active: boolean;
  elapsedS: number;
  currentGate: number;
  totalGates: number;
  nextGateDistanceM: number;
  nextGatePos: Vec3 | null;
  lastLapS: number | null;
  bestLapS: number | null;
}

export interface CircuitStepResult {
  gatePassed: boolean;
  lapCompleted: boolean;
  heatVentFraction: number;
}

export interface AabbPushoutResult {
  position: Vec3;
  normal: Vec3;
  penetration: number;
}

const HALF_WORLD = WORLD_SIZE_M * 0.5;
const DRAGON_COLLISION_RADIUS_M = 2.6;

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / Math.max(1e-6, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Deterministic PRNG (Mulberry32) so procedural skyline & hills are reproducible. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Procedural 4 km x 4 km seamless world (Zones 1 & 2 in Task 4.1; Zones 3 & 4 added in Task 4.2).
 * - Zone 1: Neon Megalopolis (cyber-skinned skyscrapers 300-1,800 ft via InstancedMesh,
 *   neon trim, sky-bridges, >= 4 illuminated concrete helipads).
 * - Zone 2: Countryside & Outskirts (rolling procedural hills, highway viaducts,
 *   low-altitude wind-shear volumes).
 * - Zone 3: Expanded Rock Canyon (270 m gorge, 4 stone arches, 2 cathedral cave tunnels).
 * - Zone 4: Alpine Summit Peak & Thermal Updraft Columns.
 */
export class ProceduralWorld {
  public readonly root = new THREE.Group();

  private readonly volumes: WorldVolume[] = [];
  private readonly aabbs: AabbVolume[] = [];
  private readonly rooftopPads: RooftopPadVolume[] = [];
  private readonly windShears: WindShearVolume[] = [];
  private readonly thermals: ThermalUpdraftVolume[] = [];
  private readonly circuitGates: CheckpointGateVolume[] = [];
  private readonly circuitGateMeshes: THREE.Group[] = [];
  private readonly circuitGroup = new THREE.Group();
  private readonly beaconMaterials: THREE.MeshStandardMaterial[] = [];
  private readonly windStreakMeshes: Array<{ mesh: THREE.Mesh; baseX: number; baseZ: number; dirX: number; dirZ: number; span: number; phase: number }> = [];
  private readonly thermalMotes: Array<{ mesh: THREE.Mesh; baseX: number; baseZ: number; minY: number; height: number; radius: number; phase: number; speed: number }> = [];

  private readonly skyscraperSkin: SkyscraperSkinTextures | null;
  private readonly padSkin: RooftopPadSkinTextures | null;
  private readonly canyonSkin: CanyonRockSkinTextures | null;
  private readonly bridgeSkin: BridgePanelSkinTextures | null;

  private readonly queryWindVec = new THREE.Vector3();
  private worldTime = 0;

  // Multi-Biome Canyon Run Circuit state
  private circuitActive = false;
  private circuitElapsedS = 0;
  private circuitGateIndex = 0;
  private lastLapS: number | null = null;
  private bestLapS: number | null = null;

  constructor() {
    this.skyscraperSkin = createSkyscraperSkin();
    this.padSkin = createRooftopPadSkin();
    this.canyonSkin = createCanyonRockSkin();
    this.bridgeSkin = createBridgePanelSkin();

    this.buildAtmosphereAndTerrain();
    this.buildZone1NeonMegalopolis();
    this.buildZone2Countryside();
    this.buildZone3RockCanyon();
    this.buildZone4MountainPeak();
    this.buildCanyonRunCircuit();
  }

  private sampleCanyonCenterX(z: number): number {
    return 1040 + Math.sin(z * 0.0024) * 165;
  }

  public getVolumes(): readonly WorldVolume[] {
    return this.volumes;
  }

  public getRooftopPads(): readonly RooftopPadVolume[] {
    return this.rooftopPads;
  }

  public getZoneWarpTarget(zone: ZoneId): { pos: Vec3; headingDeg: number; speedKts: number; onPad?: boolean } {
    switch (zone) {
      case 'CITY':
        return {
          pos: { x: STARTING_PAD.center.x, y: STARTING_PAD.surfaceY, z: STARTING_PAD.center.z },
          headingDeg: STARTING_PAD.headingDeg,
          speedKts: 0,
          onPad: true,
        };
      case 'COUNTRYSIDE':
        return {
          pos: { x: -100, y: 175, z: 620 },
          headingDeg: 0,
          speedKts: 135,
        };
      case 'CANYON':
        // Expanded north canyon mouth facing south down the 270 m wide gorge centerline
        return {
          pos: { x: this.sampleCanyonCenterX(960), y: 165, z: 960 },
          headingDeg: 180,
          speedKts: 140,
        };
      case 'MOUNTAIN':
        // Mountain Base approach facing the 3D thermal updraft columns & 2,450 ft summit peak
        return {
          pos: { x: 140, y: 240, z: 1120 },
          headingDeg: 305,
          speedKts: 125,
        };
    }
  }

  public setCircuitActive(active: boolean): void {
    this.circuitActive = active;
    this.circuitGroup.visible = active;
    if (active) {
      this.circuitElapsedS = 0;
      this.circuitGateIndex = 0;
      this.refreshCircuitGateVisuals();
    }
  }

  public isCircuitActive(): boolean {
    return this.circuitActive;
  }

  public updateCircuit(pos: Vec3, dt: number): CircuitStepResult {
    if (!this.circuitActive || this.circuitGates.length === 0) {
      return { gatePassed: false, lapCompleted: false, heatVentFraction: 0 };
    }

    this.circuitElapsedS += dt;
    const gate = this.circuitGates[this.circuitGateIndex]!;
    const dx = pos.x - gate.center.x;
    const dy = pos.y - gate.center.y;
    const dz = pos.z - gate.center.z;
    const distSq = dx * dx + dy * dy + dz * dz;

    if (distSq <= gate.radiusM * gate.radiusM) {
      const vent = gate.heatVentFraction;
      let lapCompleted = false;
      this.circuitGateIndex += 1;
      if (this.circuitGateIndex >= this.circuitGates.length) {
        lapCompleted = true;
        this.lastLapS = this.circuitElapsedS;
        if (this.bestLapS === null || this.circuitElapsedS < this.bestLapS) {
          this.bestLapS = this.circuitElapsedS;
        }
        this.circuitElapsedS = 0;
        this.circuitGateIndex = 0;
      }
      this.refreshCircuitGateVisuals();
      return { gatePassed: true, lapCompleted, heatVentFraction: vent };
    }

    return { gatePassed: false, lapCompleted: false, heatVentFraction: 0 };
  }

  public getCircuitState(pos: Vec3): CircuitState {
    const gate = this.circuitGates[this.circuitGateIndex] ?? null;
    const distM = gate
      ? Math.hypot(pos.x - gate.center.x, pos.y - gate.center.y, pos.z - gate.center.z)
      : 0;
    return {
      active: this.circuitActive,
      elapsedS: this.circuitElapsedS,
      currentGate: this.circuitGateIndex + 1,
      totalGates: this.circuitGates.length,
      nextGateDistanceM: distM,
      nextGatePos: gate ? gate.center : null,
      lastLapS: this.lastLapS,
      bestLapS: this.bestLapS,
    };
  }

  /** Continuous heightfield (meters MSL): flat y=0 in Zone 1 city, rolling hills in Zone 2, 2,450 ft Mountain Peak in Zone 4. */
  public sampleTerrainHeight(x: number, z: number): number {
    // Keep Zone 1 Neon Megalopolis street floor flat at y = 0
    const cityBlendX = smoothstep(560, 760, Math.abs(x));
    const cityBlendZNorth = smoothstep(380, 540, z);
    const cityBlendZSouth = smoothstep(-1050, -1250, z);
    const outsideCity = Math.max(cityBlendX, cityBlendZNorth, cityBlendZSouth);
    if (outsideCity <= 0.001) return 0;

    // Gentle rolling Countryside hills (15 - 88 m) beyond the urban perimeter
    const h1 = Math.sin(x * 0.0042 + 0.5) * Math.cos(z * 0.0038 - 0.3) * 34;
    const h2 = Math.sin((x + z) * 0.0085) * 14;
    const h3 = Math.cos(x * 0.015 - z * 0.012) * 6;
    const baseHills = Math.max(0, 32 + h1 + h2 + h3);

    // Zone 4 Towering Mountain Peak centered at (-480, 1520) rising to ~2,450 ft (747 m)
    const mx = x - -480;
    const mz = z - 1520;
    const mDist = Math.hypot(mx, mz);
    const peakGauss = Math.exp(-(mDist * mDist) / (2 * 390 * 390));
    const ridgeNoise = 1 + 0.14 * Math.sin(Math.atan2(mz, mx) * 5 + mDist * 0.008);
    const mountainHeight = peakGauss * 725 * ridgeNoise;

    // Secondary flanking shoulder peak at (-920, 1340) (~1,650 ft)
    const sx = x - -920;
    const sz = z - 1340;
    const shoulderHeight = Math.exp(-(sx * sx + sz * sz) / (2 * 280 * 280)) * 460;

    // Carve flat expanded canyon floor channel in Zone 3 (z in [-900, 1080]) so gorge & caves stay clear
    const canyonCenterX = this.sampleCanyonCenterX(z);
    const canyonDist = Math.abs(x - canyonCenterX);
    const inCanyonZ = smoothstep(-900, -740, z) * (1 - smoothstep(900, 1080, z));
    const canyonFloorCut = (1 - smoothstep(125, 220, canyonDist)) * inCanyonZ;

    const rawHeight = (baseHills + mountainHeight + shoulderHeight) * outsideCity;
    return rawHeight * (1 - canyonFloorCut * 0.94);
  }

  public inferZone(x: number, z: number): ZoneId {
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

  /**
   * World query interface for physics.ts & hud.ts (AGL, pads, wind-shear, thermal updrafts, building/canyon AABBs).
   */
  public queryEnvironment(pos: Vec3): WorldEnvironmentQuery {
    const px = pos.x;
    const py = pos.y;
    const pz = pos.z;

    let groundHeight = this.sampleTerrainHeight(px, pz);
    let rooftopPad: RooftopPadVolume | null = null;
    let collidingAABB: AabbVolume | null = null;
    let windX = 0;
    let windY = 0;
    let windZ = 0;
    let updraftSpeed = 0;

    for (let i = 0; i < this.rooftopPads.length; i++) {
      const pad = this.rooftopPads[i]!;
      if (
        Math.abs(px - pad.center.x) <= pad.halfExtents.x &&
        Math.abs(pz - pad.center.z) <= pad.halfExtents.z &&
        py >= pad.surfaceY - 2.0
      ) {
        if (pad.surfaceY >= groundHeight) {
          groundHeight = pad.surfaceY;
          rooftopPad = pad;
        }
      }
    }

    const r = DRAGON_COLLISION_RADIUS_M;
    for (let i = 0; i < this.aabbs.length; i++) {
      const box = this.aabbs[i]!;
      if (!box.solid) continue;

      // Top-surface ground height if directly above building roof / canyon arch
      if (px >= box.min.x && px <= box.max.x && pz >= box.min.z && pz <= box.max.z && py >= box.max.y - 1.5) {
        if (box.max.y > groundHeight) {
          groundHeight = box.max.y;
        }
      }

      // 3D sphere-vs-AABB overlap for lateral/underside impact detection
      if (
        px + r > box.min.x &&
        px - r < box.max.x &&
        py + r > box.min.y &&
        py - 0.5 < box.max.y &&
        pz + r > box.min.z &&
        pz - r < box.max.z
      ) {
        // Ignore overlap if cleanly perched on top of this building's rooftop pad
        if (!(rooftopPad && py >= rooftopPad.surfaceY - 0.8)) {
          collidingAABB = box;
        }
      }
    }

    for (let i = 0; i < this.windShears.length; i++) {
      const ws = this.windShears[i]!;
      if (
        px >= ws.min.x &&
        px <= ws.max.x &&
        py >= ws.min.y &&
        py <= ws.max.y &&
        pz >= ws.min.z &&
        pz <= ws.max.z
      ) {
        const gx = Math.sin(this.worldTime * 3.7 + px * 0.02) * ws.turbulence;
        const gy = Math.cos(this.worldTime * 5.1 + pz * 0.025) * ws.turbulence * 0.55;
        const gz = Math.sin(this.worldTime * 4.3 - pz * 0.018) * ws.turbulence;
        windX += ws.windVelocityMps.x + gx;
        windY += ws.windVelocityMps.y + gy;
        windZ += ws.windVelocityMps.z + gz;
        if (ws.windVelocityMps.y > 0) {
          updraftSpeed += ws.windVelocityMps.y;
        }
      }
    }

    // 3D Thermal Updraft Columns (Zone 4 Mountain Peak)
    for (let i = 0; i < this.thermals.length; i++) {
      const th = this.thermals[i]!;
      const dx = px - th.center.x;
      const dz = pz - th.center.z;
      const distSq = dx * dx + dz * dz;
      const rSq = th.radiusM * th.radiusM;
      if (distSq <= rSq && py >= th.center.y && py <= th.center.y + th.heightM) {
        const falloff = 1 - Math.sqrt(distSq) / Math.max(1, th.radiusM);
        const lift = th.updraftMps * (0.35 + 0.65 * falloff);
        windY += lift;
        updraftSpeed += lift;
      }
    }

    this.queryWindVec.set(windX, windY, windZ);
    return {
      groundHeight,
      rooftopPad,
      windVector: this.queryWindVec,
      updraftSpeed,
      collidingAABB,
      zoneId: this.inferZone(px, pz),
    };
  }

  /** Computes minimum push-out position & face normal to deflect safely outside a colliding AABB. */
  public computeAabbPushout(pos: Vec3, box: AabbVolume): AabbPushoutResult {
    const r = DRAGON_COLLISION_RADIUS_M + 0.8;
    const dxMin = Math.abs(pos.x - (box.min.x - r));
    const dxMax = Math.abs(box.max.x + r - pos.x);
    const dyMax = Math.abs(box.max.y + 1.0 - pos.y);
    const dzMin = Math.abs(pos.z - (box.min.z - r));
    const dzMax = Math.abs(box.max.z + r - pos.z);

    let bestDist = dxMin;
    let nx = -1;
    let ny = 0;
    let nz = 0;
    let outX = box.min.x - r;
    let outY = pos.y;
    let outZ = pos.z;

    if (dxMax < bestDist) {
      bestDist = dxMax;
      nx = 1; ny = 0; nz = 0;
      outX = box.max.x + r; outY = pos.y; outZ = pos.z;
    }
    if (dzMin < bestDist) {
      bestDist = dzMin;
      nx = 0; ny = 0; nz = -1;
      outX = pos.x; outY = pos.y; outZ = box.min.z - r;
    }
    if (dzMax < bestDist) {
      bestDist = dzMax;
      nx = 0; ny = 0; nz = 1;
      outX = pos.x; outY = pos.y; outZ = box.max.z + r;
    }
    if (dyMax < bestDist) {
      bestDist = dyMax;
      nx = 0; ny = 1; nz = 0;
      outX = pos.x; outY = box.max.y + 1.0; outZ = pos.z;
    }

    return {
      position: { x: outX, y: outY, z: outZ },
      normal: { x: nx, y: ny, z: nz },
      penetration: bestDist,
    };
  }

  public update(dt: number): void {
    this.worldTime += dt;

    // Pulse rooftop pad & cave guide beacons
    const pulse = 1.4 + Math.sin(this.worldTime * 3.5) * 0.8;
    for (let i = 0; i < this.beaconMaterials.length; i++) {
      this.beaconMaterials[i]!.emissiveIntensity = pulse;
    }

    // Drift subtle countryside wind-shear streaks
    for (let i = 0; i < this.windStreakMeshes.length; i++) {
      const s = this.windStreakMeshes[i]!;
      const cycle = ((this.worldTime * 18 + s.phase) % s.span) - s.span * 0.5;
      s.mesh.position.x = s.baseX + s.dirX * cycle;
      s.mesh.position.z = s.baseZ + s.dirZ * cycle;
    }

    // Animate rising spiral air particles in Zone 4 Thermal Updraft Columns
    for (let i = 0; i < this.thermalMotes.length; i++) {
      const m = this.thermalMotes[i]!;
      const yProgress = ((this.worldTime * m.speed + m.phase) % m.height);
      const angle = this.worldTime * 1.15 + m.phase * 0.12;
      m.mesh.position.set(
        m.baseX + Math.cos(angle) * m.radius,
        m.minY + yProgress,
        m.baseZ + Math.sin(angle) * m.radius,
      );
    }

    // Gently rotate active Canyon Run checkpoint ring
    if (this.circuitActive) {
      const activeMesh = this.circuitGateMeshes[this.circuitGateIndex];
      if (activeMesh) {
        const s = 1.06 + Math.sin(this.worldTime * 5.2) * 0.06;
        activeMesh.scale.set(s, s, s);
      }
    }
  }

  private buildAtmosphereAndTerrain(): void {
    // Seamless 4 km x 4 km procedural terrain mesh (80 x 80 subdivisions)
    const segs = 80;
    const terrainGeo = new THREE.PlaneGeometry(WORLD_SIZE_M, WORLD_SIZE_M, segs, segs);
    terrainGeo.rotateX(-Math.PI / 2);

    const posAttr = terrainGeo.getAttribute('position') as THREE.BufferAttribute;
    const colors = new Float32Array(posAttr.count * 3);
    const cityColor = new THREE.Color(0x090f1d);
    const grassColor = new THREE.Color(0x122620);
    const ridgeColor = new THREE.Color(0x1d3330);
    const canyonColor = new THREE.Color(0x33201b);
    const alpineRockColor = new THREE.Color(0x283546);
    const snowColor = new THREE.Color(0x88b8d6);
    const tmpColor = new THREE.Color();

    for (let i = 0; i < posAttr.count; i++) {
      const x = posAttr.getX(i);
      const z = posAttr.getZ(i);
      const y = this.sampleTerrainHeight(x, z);
      posAttr.setY(i, y);

      if (y < 1.5 && Math.abs(x) < 650 && z < 450) {
        tmpColor.copy(cityColor);
      } else if (x > 520 && z < 980) {
        tmpColor.copy(canyonColor);
      } else if (y > 460) {
        tmpColor.copy(alpineRockColor).lerp(snowColor, clamp((y - 460) / 220, 0, 1));
      } else if (y > 120) {
        tmpColor.copy(ridgeColor).lerp(alpineRockColor, clamp((y - 120) / 340, 0, 1));
      } else {
        tmpColor.copy(grassColor).lerp(ridgeColor, clamp(y / 95, 0, 1));
      }
      colors[i * 3] = tmpColor.r;
      colors[i * 3 + 1] = tmpColor.g;
      colors[i * 3 + 2] = tmpColor.b;
    }

    terrainGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    terrainGeo.computeVertexNormals();

    const terrainMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.94,
      metalness: 0.04,
    });
    const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
    this.root.add(terrainMesh);

    // Subtle neon urban street-grid overlay strictly inside Zone 1 city floor
    const cityGrid = new THREE.GridHelper(1300, 26, 0xff2bd6, 0x164e73);
    cityGrid.position.set(0, 0.12, -260);
    this.root.add(cityGrid);

    // Atmospheric neon horizon glow cylinder
    const horizon = new THREE.Mesh(
      new THREE.CylinderGeometry(HALF_WORLD * 1.45, HALF_WORLD * 1.45, 420, 64, 1, true),
      new THREE.MeshBasicMaterial({
        color: 0x24124a,
        side: THREE.BackSide,
        transparent: true,
        opacity: 0.72,
        fog: false,
      }),
    );
    horizon.position.y = 180;
    this.root.add(horizon);
  }

  private buildZone1NeonMegalopolis(): void {
    const rand = mulberry32(4102026);

    // 1. Define >= 4 illuminated rooftop landing pads (6 total, including STARTING_PAD)
    const padDefs: RooftopPadVolume[] = [
      { ...STARTING_PAD },
      {
        kind: 'rooftopPad',
        id: 'city-north-spire-02',
        zone: 'CITY',
        center: { x: 115, y: 215, z: 280 },
        halfExtents: { x: 18, y: 1, z: 18 },
        surfaceY: 215,
        headingDeg: 180,
      },
      {
        kind: 'rooftopPad',
        id: 'city-east-plaza-03',
        zone: 'CITY',
        center: { x: 240, y: 175, z: -120 },
        halfExtents: { x: 18, y: 1, z: 18 },
        surfaceY: 175,
        headingDeg: 270,
      },
      {
        kind: 'rooftopPad',
        id: 'city-west-helix-04',
        zone: 'CITY',
        center: { x: -240, y: 260, z: -240 },
        halfExtents: { x: 18, y: 1, z: 18 },
        surfaceY: 260,
        headingDeg: 90,
      },
      {
        kind: 'rooftopPad',
        id: 'city-south-citadel-05',
        zone: 'CITY',
        center: { x: 120, y: 310, z: -560 },
        halfExtents: { x: 18, y: 1, z: 18 },
        surfaceY: 310,
        headingDeg: 0,
      },
      {
        kind: 'rooftopPad',
        id: 'city-rim-helipad-06',
        zone: 'CITY',
        center: { x: -360, y: 125, z: 120 },
        halfExtents: { x: 18, y: 1, z: 18 },
        surfaceY: 125,
        headingDeg: 45,
      },
    ];

    for (const pad of padDefs) {
      this.registerRooftopPadBuilding(pad);
    }

    // 2. Procedural skyscrapers (300 - 1,800 ft -> 91.4 m - 548.6 m) via InstancedMesh
    interface TowerSpec {
      x: number;
      z: number;
      w: number;
      d: number;
      h: number;
      neonColorIdx: 0 | 1 | 2;
    }

    const towers: TowerSpec[] = [];
    const blockStep = 120;

    for (let gx = -5; gx <= 5; gx++) {
      for (let gz = -8; gz <= 3; gz++) {
        const cx = gx * blockStep;
        const cz = gz * blockStep;

        // Leave central launch avenue ahead of STARTING_PAD (+Z) clear and skip pad footprints
        if (Math.abs(cx) < 85 && cz >= -60 && cz <= 280) continue;
        let overlapsPad = false;
        for (const pad of padDefs) {
          if (Math.abs(cx - pad.center.x) < 70 && Math.abs(cz - pad.center.z) < 70) {
            overlapsPad = true;
            break;
          }
        }
        if (overlapsPad) continue;

        // Sparse perimeter tapering so city opens naturally into Countryside & Canyon
        const radialDist = Math.hypot(cx, cz + 250);
        if (radialDist > 680 && rand() > 0.45) continue;
        if (rand() < 0.16) continue; // Open plazas & cross-canyons

        const w = 34 + rand() * 28;
        const d = 34 + rand() * 28;
        // 300 ft to 1,800 ft (taller near downtown core)
        const coreFactor = clamp(1 - radialDist / 850, 0, 1);
        const heightFt = 300 + rand() * (650 + coreFactor * 850);
        const h = clamp(heightFt, 300, 1800) * FT_TO_M;
        const neonColorIdx = (Math.floor(rand() * 3) as 0 | 1 | 2);

        towers.push({ x: cx, z: cz, w, d, h, neonColorIdx });

        const aabb: AabbVolume = {
          kind: 'aabb',
          id: `city-tower-${gx}_${gz}`,
          zone: 'CITY',
          min: { x: cx - w * 0.5, y: 0, z: cz - d * 0.5 },
          max: { x: cx + w * 0.5, y: h, z: cz + d * 0.5 },
          solid: true,
        };
        this.aabbs.push(aabb);
        this.volumes.push(aabb);
      }
    }

    // Batch all skyscraper shafts into 1 InstancedMesh with cyber-window PBR skin
    const towerGeo = new THREE.BoxGeometry(1, 1, 1);
    const towerSkin = this.skyscraperSkin;
    if (towerSkin) {
      towerSkin.map.repeat.set(2, 6);
      towerSkin.emissiveMap.repeat.set(2, 6);
      towerSkin.roughnessMap.repeat.set(2, 6);
    }
    const towerMat = new THREE.MeshStandardMaterial({
      color: towerSkin ? 0xdbeafe : 0x0d1424,
      map: towerSkin?.map ?? null,
      emissive: towerSkin ? new THREE.Color(0xffffff) : new THREE.Color(0x000000),
      emissiveMap: towerSkin?.emissiveMap ?? null,
      emissiveIntensity: towerSkin ? 0.95 : 0,
      roughnessMap: towerSkin?.roughnessMap ?? null,
      roughness: towerSkin ? 0.9 : 0.78,
      metalness: towerSkin ? 0.35 : 0.3,
    });
    const towerInst = new THREE.InstancedMesh(towerGeo, towerMat, towers.length);
    const dummy = new THREE.Object3D();
    const towerPalette = [
      new THREE.Color(0xdbeafe),
      new THREE.Color(0xc7d2fe),
      new THREE.Color(0xcfe8f7),
      new THREE.Color(0xe0e7ff),
    ];

    // Batch neon trim strips by color (cyan / magenta / amber) -> 3 InstancedMeshes
    const stripSpecs: Array<Array<{ x: number; y: number; z: number; sx: number; sy: number; sz: number }>> = [
      [],
      [],
      [],
    ];

    for (let i = 0; i < towers.length; i++) {
      const t = towers[i]!;
      dummy.position.set(t.x, t.h * 0.5, t.z);
      dummy.scale.set(t.w, t.h, t.d);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      towerInst.setMatrixAt(i, dummy.matrix);
      towerInst.setColorAt(i, towerPalette[i % towerPalette.length]!);

      const bucket = stripSpecs[t.neonColorIdx]!;
      // Two opposing vertical neon accent strips + rooftop crown band
      bucket.push({ x: t.x + t.w * 0.5 + 0.15, y: t.h * 0.5, z: t.z + t.d * 0.5 + 0.15, sx: 0.6, sy: t.h, sz: 0.6 });
      bucket.push({ x: t.x - t.w * 0.5 - 0.15, y: t.h * 0.5, z: t.z - t.d * 0.5 - 0.15, sx: 0.6, sy: t.h, sz: 0.6 });
      bucket.push({ x: t.x, y: t.h - 1.2, z: t.z, sx: t.w + 0.5, sy: 1.4, sz: t.d + 0.5 });
    }
    towerInst.instanceMatrix.needsUpdate = true;
    if (towerInst.instanceColor) towerInst.instanceColor.needsUpdate = true;
    this.root.add(towerInst);

    const neonPalette = [0x22d3ee, 0xff2bd6, 0xfbbf24] as const;
    for (let c = 0; c < 3; c++) {
      const list = stripSpecs[c]!;
      if (list.length === 0) continue;
      const mat = new THREE.MeshBasicMaterial({ color: neonPalette[c]! });
      const inst = new THREE.InstancedMesh(towerGeo, mat, list.length);
      for (let j = 0; j < list.length; j++) {
        const s = list[j]!;
        dummy.position.set(s.x, s.y, s.z);
        dummy.scale.set(s.sx, s.sy, s.sz);
        dummy.updateMatrix();
        inst.setMatrixAt(j, dummy.matrix);
      }
      inst.instanceMatrix.needsUpdate = true;
      this.root.add(inst);
    }

    // 3. Elevated Neon Sky-Bridges spanning urban avenues
    const bridgeSpecs: Array<{ x: number; y: number; z: number; sx: number; sy: number; sz: number }> = [
      { x: 0, y: 95, z: 120, sx: 110, sy: 5, sz: 10 },
      { x: 120, y: 145, z: -240, sx: 10, sy: 5, sz: 110 },
      { x: -120, y: 125, z: -120, sx: 110, sy: 5, sz: 10 },
      { x: 0, y: 190, z: -360, sx: 110, sy: 5, sz: 10 },
      { x: -240, y: 155, z: -60, sx: 10, sy: 5, sz: 110 },
      { x: 240, y: 130, z: 60, sx: 10, sy: 5, sz: 110 },
    ];

    const bridgeBodyMat = new THREE.MeshStandardMaterial({
      color: this.bridgeSkin ? 0xdbeafe : 0x162138,
      map: this.bridgeSkin?.map ?? null,
      roughness: 0.55,
      metalness: 0.45,
    });
    const bridgeGlowMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });

    for (let i = 0; i < bridgeSpecs.length; i++) {
      const b = bridgeSpecs[i]!;
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(b.sx, b.sy, b.sz), bridgeBodyMat);
      mesh.position.set(b.x, b.y, b.z);
      this.root.add(mesh);

      const glow = new THREE.Mesh(
        new THREE.BoxGeometry(b.sx + 0.3, 0.7, b.sz + 0.3),
        bridgeGlowMat,
      );
      glow.position.set(b.x, b.y - b.sy * 0.5 - 0.35, b.z);
      this.root.add(glow);

      const aabb: AabbVolume = {
        kind: 'aabb',
        id: `city-skybridge-${i + 1}`,
        zone: 'CITY',
        min: { x: b.x - b.sx * 0.5, y: b.y - b.sy * 0.5, z: b.z - b.sz * 0.5 },
        max: { x: b.x + b.sx * 0.5, y: b.y + b.sy * 0.5, z: b.z + b.sz * 0.5 },
        solid: true,
      };
      this.aabbs.push(aabb);
      this.volumes.push(aabb);
    }
  }

  private registerRooftopPadBuilding(pad: RooftopPadVolume): void {
    this.rooftopPads.push(pad);
    this.volumes.push(pad);

    const padW = pad.halfExtents.x * 2;
    const padD = pad.halfExtents.z * 2;
    const towerH = pad.surfaceY;

    // Register solid building shaft AABB slightly below pad surface so landing touches pad cleanly
    const shaftAabb: AabbVolume = {
      kind: 'aabb',
      id: `${pad.id}-shaft`,
      zone: pad.zone,
      min: { x: pad.center.x - padW * 0.5 - 1, y: 0, z: pad.center.z - padD * 0.5 - 1 },
      max: { x: pad.center.x + padW * 0.5 + 1, y: towerH - 0.5, z: pad.center.z + padD * 0.5 + 1 },
      solid: true,
    };
    this.aabbs.push(shaftAabb);
    this.volumes.push(shaftAabb);

    const group = new THREE.Group();

    // Skyscraper shaft with height-scaled cyber-window skin
    const shaftMat = new THREE.MeshStandardMaterial({
      color: this.skyscraperSkin ? 0xdbeafe : 0x10182a,
      roughness: this.skyscraperSkin ? 0.88 : 0.75,
      metalness: 0.35,
    });
    if (this.skyscraperSkin) {
      const repY = Math.max(3, Math.round(towerH / 40));
      const mapTex = this.skyscraperSkin.map.clone();
      mapTex.repeat.set(2, repY);
      mapTex.needsUpdate = true;
      const emTex = this.skyscraperSkin.emissiveMap.clone();
      emTex.repeat.set(2, repY);
      emTex.needsUpdate = true;
      const rghTex = this.skyscraperSkin.roughnessMap.clone();
      rghTex.repeat.set(2, repY);
      rghTex.needsUpdate = true;
      shaftMat.map = mapTex;
      shaftMat.emissive = new THREE.Color(0xffffff);
      shaftMat.emissiveMap = emTex;
      shaftMat.emissiveIntensity = 0.9;
      shaftMat.roughnessMap = rghTex;
    }
    const tower = new THREE.Mesh(
      new THREE.BoxGeometry(padW + 2, towerH, padD + 2),
      shaftMat,
    );
    tower.position.set(pad.center.x, towerH * 0.5, pad.center.z);
    group.add(tower);

    // Vertical neon corner accent strips
    const stripMat = new THREE.MeshBasicMaterial({ color: 0x22d3ee });
    const halfX = padW * 0.5 + 1.1;
    const halfZ = padD * 0.5 + 1.1;
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const strip = new THREE.Mesh(new THREE.BoxGeometry(0.45, towerH, 0.45), stripMat);
        strip.position.set(pad.center.x + sx * halfX, towerH * 0.5, pad.center.z + sz * halfZ);
        group.add(strip);
      }
    }

    // Rooftop landing deck with procedural concrete helipad slab skin
    const deck = new THREE.Mesh(
      new THREE.BoxGeometry(padW, 0.6, padD),
      new THREE.MeshStandardMaterial({
        color: this.padSkin ? 0xe2e8f0 : 0x1b2438,
        map: this.padSkin?.map ?? null,
        roughnessMap: this.padSkin?.roughnessMap ?? null,
        roughness: this.padSkin ? 0.88 : 0.6,
        metalness: 0.22,
      }),
    );
    deck.position.set(pad.center.x, towerH - 0.3, pad.center.z);
    group.add(deck);

    // Cyan illuminated perimeter frame
    const edgeMat = new THREE.MeshBasicMaterial({ color: 0x3ad7ff });
    const northEdge = new THREE.Mesh(new THREE.BoxGeometry(padW, 0.16, 0.5), edgeMat);
    northEdge.position.set(pad.center.x, towerH + 0.08, pad.center.z - padD * 0.5 + 0.25);
    group.add(northEdge);

    const southEdge = northEdge.clone();
    southEdge.position.z = pad.center.z + padD * 0.5 - 0.25;
    group.add(southEdge);

    const eastEdge = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.16, padD), edgeMat);
    eastEdge.position.set(pad.center.x + padW * 0.5 - 0.25, towerH + 0.08, pad.center.z);
    group.add(eastEdge);

    const westEdge = eastEdge.clone();
    westEdge.position.x = pad.center.x - padW * 0.5 + 0.25;
    group.add(westEdge);

    // Launch chevron pointing along pad heading
    const chevronGroup = new THREE.Group();
    chevronGroup.position.set(pad.center.x, towerH + 0.06, pad.center.z);
    chevronGroup.rotation.y = (-pad.headingDeg * Math.PI) / 180;
    const chevronMat = new THREE.MeshBasicMaterial({ color: 0xff2bd6 });
    const centerLine = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.08, padD * 0.52), chevronMat);
    centerLine.position.z = -1.5;
    chevronGroup.add(centerLine);

    const leftWing = new THREE.Mesh(new THREE.BoxGeometry(6, 0.08, 0.6), chevronMat);
    leftWing.position.set(2.1, 0, 8.2);
    leftWing.rotation.y = Math.PI / 4;
    chevronGroup.add(leftWing);

    const rightWing = new THREE.Mesh(new THREE.BoxGeometry(6, 0.08, 0.6), chevronMat);
    rightWing.position.set(-2.1, 0, 8.2);
    rightWing.rotation.y = -Math.PI / 4;
    chevronGroup.add(rightWing);
    group.add(chevronGroup);

    // Corner pulsing beacons
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const mat = new THREE.MeshStandardMaterial({
          color: 0xff5ce6,
          emissive: 0xff2bd6,
          emissiveIntensity: 2.0,
          roughness: 0.2,
        });
        this.beaconMaterials.push(mat);
        const beacon = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.6, 1.8, 10), mat);
        beacon.position.set(
          pad.center.x + sx * (padW * 0.5 - 1.2),
          towerH + 0.9,
          pad.center.z + sz * (padD * 0.5 - 1.2),
        );
        group.add(beacon);
      }
    }

    // Local point light only on primary starting pad to keep shader cost minimal
    if (pad.id === STARTING_PAD.id) {
      const padLight = new THREE.PointLight(0x3ad7ff, 120, 95, 1.5);
      padLight.position.set(pad.center.x, towerH + 12, pad.center.z);
      group.add(padLight);
    }

    this.root.add(group);
  }

  private buildZone2Countryside(): void {
    // 1. Elevated Highway Viaduct stretching from Neon Megalopolis north into Countryside hills
    const deckMat = new THREE.MeshStandardMaterial({
      color: this.bridgeSkin ? 0xcbd5e1 : 0x1a2234,
      map: this.bridgeSkin?.map ?? null,
      roughness: 0.72,
      metalness: 0.22,
    });
    const pierMat = new THREE.MeshStandardMaterial({
      color: 0x263144,
      roughness: 0.85,
      metalness: 0.1,
    });
    const railGlowMat = new THREE.MeshBasicMaterial({ color: 0xfbbf24 });

    const viaductDeckY = 68;
    const viaductSegments = 10;
    const segLen = 85;
    const startZ = 420;

    for (let i = 0; i < viaductSegments; i++) {
      const zCenter = startZ + i * segLen + segLen * 0.5;
      const xCenter = -80 + Math.sin(i * 0.35) * 95;
      const nextX = -80 + Math.sin((i + 1) * 0.35) * 95;
      const yaw = Math.atan2(nextX - xCenter, segLen);

      const deck = new THREE.Mesh(new THREE.BoxGeometry(20, 3.2, segLen + 2), deckMat);
      deck.position.set(xCenter, viaductDeckY, zCenter);
      deck.rotation.y = yaw;
      this.root.add(deck);

      // Amber highway edge light strips
      for (const side of [-9.6, 9.6]) {
        const rail = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.5, segLen + 1), railGlowMat);
        rail.position.set(
          xCenter + Math.cos(yaw) * side,
          viaductDeckY + 1.8,
          zCenter - Math.sin(yaw) * side,
        );
        rail.rotation.y = yaw;
        this.root.add(rail);
      }

      // Support piers descending into terrain
      const terrainY = this.sampleTerrainHeight(xCenter, zCenter);
      const pierH = Math.max(8, viaductDeckY - terrainY);
      const pier = new THREE.Mesh(new THREE.BoxGeometry(5.5, pierH, 5.5), pierMat);
      pier.position.set(xCenter, terrainY + pierH * 0.5, zCenter);
      this.root.add(pier);

      // Register viaduct deck AABB for safe collision
      const aabb: AabbVolume = {
        kind: 'aabb',
        id: `countryside-viaduct-${i + 1}`,
        zone: 'COUNTRYSIDE',
        min: { x: xCenter - 11, y: viaductDeckY - 2, z: zCenter - segLen * 0.5 },
        max: { x: xCenter + 11, y: viaductDeckY + 2, z: zCenter + segLen * 0.5 },
        solid: true,
      };
      this.aabbs.push(aabb);
      this.volumes.push(aabb);
    }

    // 2. Low-Altitude Wind-Shear Volumes in Countryside Corridor
    const shearDefs: WindShearVolume[] = [
      {
        kind: 'windShear',
        id: 'countryside-shear-01',
        zone: 'COUNTRYSIDE',
        min: { x: -420, y: 15, z: 500 },
        max: { x: 260, y: 165, z: 740 },
        windVelocityMps: { x: 8.5, y: 0.4, z: -1.5 },
        turbulence: 4.2,
      },
      {
        kind: 'windShear',
        id: 'countryside-shear-02',
        zone: 'COUNTRYSIDE',
        min: { x: -650, y: 20, z: 780 },
        max: { x: 180, y: 185, z: 1020 },
        windVelocityMps: { x: -9.5, y: -0.6, z: 2.0 },
        turbulence: 4.8,
      },
      {
        kind: 'windShear',
        id: 'countryside-shear-03',
        zone: 'COUNTRYSIDE',
        min: { x: -350, y: 25, z: 1040 },
        max: { x: 340, y: 195, z: 1240 },
        windVelocityMps: { x: 10.5, y: 1.2, z: 0.0 },
        turbulence: 5.2,
      },
    ];

    const streakMat = new THREE.MeshBasicMaterial({
      color: 0x7dd3fc,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
    });

    for (const ws of shearDefs) {
      this.windShears.push(ws);
      this.volumes.push(ws);

      const cx = (ws.min.x + ws.max.x) * 0.5;
      const cy = (ws.min.y + ws.max.y) * 0.5;
      const cz = (ws.min.z + ws.max.z) * 0.5;
      const span = Math.max(ws.max.x - ws.min.x, ws.max.z - ws.min.z) * 0.7;
      const wLen = Math.hypot(ws.windVelocityMps.x, ws.windVelocityMps.z) || 1;
      const dirX = ws.windVelocityMps.x / wLen;
      const dirZ = ws.windVelocityMps.z / wLen;
      const yaw = Math.atan2(dirX, dirZ);

      // Subtle animated wind-streak ribbons so pilots can visually spot wind-shear corridors
      for (let k = 0; k < 7; k++) {
        const streak = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.35, 28), streakMat);
        const offsetY = cy + (k - 3) * 18;
        const offsetZ = cz + ((k % 3) - 1) * 55;
        streak.position.set(cx, offsetY, offsetZ);
        streak.rotation.y = yaw;
        this.root.add(streak);
        this.windStreakMeshes.push({
          mesh: streak,
          baseX: cx,
          baseZ: offsetZ,
          dirX,
          dirZ,
          span,
          phase: k * 23,
        });
      }
    }
  }

  private buildZone3RockCanyon(): void {
    const canyonSkin = this.canyonSkin;
    if (canyonSkin) {
      canyonSkin.map.repeat.set(3, 3);
      canyonSkin.bumpMap.repeat.set(3, 3);
    }
    const rockMat = new THREE.MeshStandardMaterial({
      color: canyonSkin ? 0xd9a78c : 0x3b2621,
      map: canyonSkin?.map ?? null,
      bumpMap: canyonSkin?.bumpMap ?? null,
      bumpScale: canyonSkin ? 2.4 : 0,
      roughness: 0.92,
      metalness: 0.05,
    });
    const darkRockMat = new THREE.MeshStandardMaterial({
      color: canyonSkin ? 0x9b7061 : 0x261a1a,
      map: canyonSkin?.map ?? null,
      bumpMap: canyonSkin?.bumpMap ?? null,
      bumpScale: canyonSkin ? 2.4 : 0,
      roughness: 0.95,
      metalness: 0.06,
    });
    const bioBeaconMat = new THREE.MeshStandardMaterial({
      color: 0x34d399,
      emissive: 0x10b981,
      emissiveIntensity: 2.0,
      roughness: 0.2,
    });
    const indBeaconMat = new THREE.MeshStandardMaterial({
      color: 0xfbbf24,
      emissive: 0xf59e0b,
      emissiveIntensity: 1.9,
      roughness: 0.2,
    });
    this.beaconMaterials.push(bioBeaconMat, indBeaconMat);

    // 1. Expanded winding canyon cliff walls flanking a 270 m wide flyable gorge (~1.68 km long)
    const wallSegments = 20;
    const zStart = -760;
    const zStep = 88;

    for (let i = 0; i < wallSegments; i++) {
      const cz = zStart + i * zStep;
      const gorgeCenterX = this.sampleCanyonCenterX(cz);
      const halfGorgeW = 135; // 270 m wide flyable gorge channel
      const wallW = 95;
      const wallH = 285 + (i % 3) * 40;

      for (const side of [-1, 1]) {
        const wx = gorgeCenterX + side * (halfGorgeW + wallW * 0.5);
        const cliff = new THREE.Mesh(
          new THREE.BoxGeometry(wallW, wallH, zStep + 10),
          side === 1 ? rockMat : darkRockMat,
        );
        cliff.position.set(wx, wallH * 0.5, cz);
        this.root.add(cliff);

        const aabb: AabbVolume = {
          kind: 'aabb',
          id: `canyon-cliff-${i}-${side > 0 ? 'E' : 'W'}`,
          zone: 'CANYON',
          min: { x: wx - wallW * 0.5, y: 0, z: cz - (zStep + 6) * 0.5 },
          max: { x: wx + wallW * 0.5, y: wallH, z: cz + (zStep + 6) * 0.5 },
          solid: true,
        };
        this.aabbs.push(aabb);
        this.volumes.push(aabb);

        // Stepped upper rim rock terrace for dramatic canyon depth
        const rimX = gorgeCenterX + side * (halfGorgeW + wallW + 42);
        const rimH = wallH + 65 + ((i + 1) % 3) * 35;
        const rimMesh = new THREE.Mesh(
          new THREE.BoxGeometry(88, rimH, zStep + 12),
          side === 1 ? darkRockMat : rockMat,
        );
        rimMesh.position.set(rimX, rimH * 0.5, cz);
        this.root.add(rimMesh);

        const rimAabb: AabbVolume = {
          kind: 'aabb',
          id: `canyon-rim-${i}-${side > 0 ? 'E' : 'W'}`,
          zone: 'CANYON',
          min: { x: rimX - 44, y: 0, z: cz - (zStep + 8) * 0.5 },
          max: { x: rimX + 44, y: rimH, z: cz + (zStep + 8) * 0.5 },
          solid: true,
        };
        this.aabbs.push(rimAabb);
        this.volumes.push(rimAabb);
      }
    }

    // 2. Four Grand Natural Stone Arches spanning high over the 270 m rock gorge
    const archZs = [700, 320, -160, -600];
    for (let i = 0; i < archZs.length; i++) {
      const az = archZs[i]!;
      const ax = this.sampleCanyonCenterX(az);
      const archY = 235 + (i % 2) * 24;
      const spanW = 310;
      const thickness = 24;

      const archBeam = new THREE.Mesh(new THREE.BoxGeometry(spanW, thickness, 38), rockMat);
      archBeam.position.set(ax, archY, az);
      this.root.add(archBeam);

      const archAabb: AabbVolume = {
        kind: 'aabb',
        id: `canyon-arch-${i + 1}`,
        zone: 'CANYON',
        min: { x: ax - spanW * 0.5, y: archY - thickness * 0.5, z: az - 19 },
        max: { x: ax + spanW * 0.5, y: archY + thickness * 0.5, z: az + 19 },
        solid: true,
      };
      this.aabbs.push(archAabb);
      this.volumes.push(archAabb);
    }

    // 3. Two Cathedral-Scale Cave Tunnels centered cleanly on the canyon centerline (116 m wide x 96 m tall)
    const tunnelSpecs: Array<{ x: number; y: number; z: number; length: number }> = [
      { x: this.sampleCanyonCenterX(60), y: 115, z: 60, length: 160 },
      { x: this.sampleCanyonCenterX(-420), y: 130, z: -420, length: 155 },
    ];

    for (let tIdx = 0; tIdx < tunnelSpecs.length; tIdx++) {
      const t = tunnelSpecs[tIdx]!;
      const boreHalfW = 58; // 116 m wide flyable interior
      const boreHalfH = 48; // 96 m tall flyable interior
      const wallThick = 26;
      const roofThick = 28;

      // Left & Right cave tunnel walls
      for (const side of [-1, 1]) {
        const wx = t.x + side * (boreHalfW + wallThick * 0.5);
        const wallH = t.y + boreHalfH + roofThick;
        const wall = new THREE.Mesh(
          new THREE.BoxGeometry(wallThick, wallH, t.length),
          darkRockMat,
        );
        wall.position.set(wx, wallH * 0.5, t.z);
        this.root.add(wall);

        const wallAabb: AabbVolume = {
          kind: 'aabb',
          id: `canyon-tunnel-${tIdx + 1}-wall-${side > 0 ? 'E' : 'W'}`,
          zone: 'CANYON',
          min: { x: wx - wallThick * 0.5, y: 0, z: t.z - t.length * 0.5 },
          max: { x: wx + wallThick * 0.5, y: wallH, z: t.z + t.length * 0.5 },
          solid: true,
        };
        this.aabbs.push(wallAabb);
        this.volumes.push(wallAabb);
      }

      // Enclosed cave tunnel roof slab
      const roofW = (boreHalfW + wallThick) * 2;
      const roofY = t.y + boreHalfH + roofThick * 0.5;
      const roof = new THREE.Mesh(
        new THREE.BoxGeometry(roofW, roofThick, t.length),
        rockMat,
      );
      roof.position.set(t.x, roofY, t.z);
      this.root.add(roof);

      const roofAabb: AabbVolume = {
        kind: 'aabb',
        id: `canyon-tunnel-${tIdx + 1}-roof`,
        zone: 'CANYON',
        min: { x: t.x - roofW * 0.5, y: t.y + boreHalfH, z: t.z - t.length * 0.5 },
        max: { x: t.x + roofW * 0.5, y: t.y + boreHalfH + roofThick, z: t.z + t.length * 0.5 },
        solid: true,
      };
      this.aabbs.push(roofAabb);
      this.volumes.push(roofAabb);

      // Glowing bioluminescent & industrial guide beacons lining the cave tunnel interior
      const beaconCount = 6;
      for (let b = 0; b < beaconCount; b++) {
        const bz = t.z - t.length * 0.45 + (b / (beaconCount - 1)) * (t.length * 0.9);
        const mat = b % 2 === 0 ? bioBeaconMat : indBeaconMat;
        for (const side of [-1, 1]) {
          const lamp = new THREE.Mesh(new THREE.BoxGeometry(1.1, 4.2, 1.1), mat);
          lamp.position.set(t.x + side * (boreHalfW - 1.2), t.y + 4, bz);
          this.root.add(lamp);
        }
        const ceilBar = new THREE.Mesh(new THREE.BoxGeometry(boreHalfW * 1.4, 0.8, 1.2), mat);
        ceilBar.position.set(t.x, t.y + boreHalfH - 1.0, bz);
        this.root.add(ceilBar);
      }
    }
  }

  private buildZone4MountainPeak(): void {
    // 1. High-Altitude Summit / Ridge Monolith & Checkpoint Spire at (-480, 748, 1520) (~2,454 ft)
    const summitX = -480;
    const summitZ = 1520;
    const summitGroundY = this.sampleTerrainHeight(summitX, summitZ);

    const spireMat = new THREE.MeshStandardMaterial({
      color: 0x263244,
      roughness: 0.7,
      metalness: 0.25,
    });
    const spire = new THREE.Mesh(new THREE.ConeGeometry(18, 42, 6), spireMat);
    spire.position.set(summitX, summitGroundY + 18, summitZ);
    this.root.add(spire);

    const summitBeaconMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0ea5e9,
      emissiveIntensity: 2.2,
      roughness: 0.15,
    });
    this.beaconMaterials.push(summitBeaconMat);
    const summitRing = new THREE.Mesh(new THREE.TorusGeometry(24, 1.2, 10, 32), summitBeaconMat);
    summitRing.rotation.x = Math.PI / 2;
    summitRing.position.set(summitX, summitGroundY + 42, summitZ);
    this.root.add(summitRing);

    // 2. Five Visible 3D Thermal Updraft Columns wrapping the Mountain Peak approach & ascent
    const thermalDefs: ThermalUpdraftVolume[] = [
      {
        kind: 'thermal',
        id: 'mountain-thermal-01',
        zone: 'MOUNTAIN',
        center: { x: 140, y: 40, z: 1200 },
        radiusM: 75,
        heightM: 700,
        updraftMps: 13.5,
      },
      {
        kind: 'thermal',
        id: 'mountain-thermal-02',
        zone: 'MOUNTAIN',
        center: { x: -120, y: 120, z: 1380 },
        radiusM: 80,
        heightM: 720,
        updraftMps: 14.5,
      },
      {
        kind: 'thermal',
        id: 'mountain-thermal-03',
        zone: 'MOUNTAIN',
        center: { x: -340, y: 260, z: 1220 },
        radiusM: 75,
        heightM: 680,
        updraftMps: 14.0,
      },
      {
        kind: 'thermal',
        id: 'mountain-thermal-04',
        zone: 'MOUNTAIN',
        center: { x: -720, y: 280, z: 1580 },
        radiusM: 82,
        heightM: 680,
        updraftMps: 15.0,
      },
      {
        kind: 'thermal',
        id: 'mountain-thermal-05',
        zone: 'MOUNTAIN',
        center: { x: -240, y: 160, z: 1720 },
        radiusM: 78,
        heightM: 720,
        updraftMps: 13.0,
      },
    ];

    const columnMat = new THREE.MeshBasicMaterial({
      color: 0x34d399,
      transparent: true,
      opacity: 0.08,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const moteMat = new THREE.MeshBasicMaterial({
      color: 0x6ee7b7,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
    });
    const moteGeo = new THREE.BoxGeometry(0.9, 6.5, 0.9);

    for (const th of thermalDefs) {
      this.thermals.push(th);
      this.volumes.push(th);

      // Translucent vertical shimmer cylinder
      const cyl = new THREE.Mesh(
        new THREE.CylinderGeometry(th.radiusM * 0.88, th.radiusM * 0.95, th.heightM, 16, 1, true),
        columnMat,
      );
      cyl.position.set(th.center.x, th.center.y + th.heightM * 0.5, th.center.z);
      this.root.add(cyl);

      // Rising glowing spiral air particles
      for (let m = 0; m < 10; m++) {
        const mote = new THREE.Mesh(moteGeo, moteMat);
        this.root.add(mote);
        this.thermalMotes.push({
          mesh: mote,
          baseX: th.center.x,
          baseZ: th.center.z,
          minY: th.center.y,
          height: th.heightM,
          radius: th.radiusM * (0.35 + (m % 3) * 0.25),
          phase: m * (th.heightM / 10),
          speed: 32 + (m % 4) * 8,
        });
      }
    }
  }

  private buildCanyonRunCircuit(): void {
    // 10 obstacle-free holographic checkpoint rings threading City -> Countryside -> Expanded Canyon & Cathedral Caves -> Mountain Summit -> City
    const cNorthX = this.sampleCanyonCenterX(860);
    const cMidX = this.sampleCanyonCenterX(460);
    const cTun1X = this.sampleCanyonCenterX(60);
    const cTun2X = this.sampleCanyonCenterX(-420);

    const gateSpecs: Array<{ zone: ZoneId; center: Vec3; lookAt: Vec3 }> = [
      { zone: 'CITY', center: { x: 0, y: 175, z: 130 }, lookAt: { x: 0, y: 215, z: 240 } },
      { zone: 'CITY', center: { x: 0, y: 215, z: 240 }, lookAt: { x: 380, y: 175, z: 680 } },
      { zone: 'COUNTRYSIDE', center: { x: 380, y: 175, z: 680 }, lookAt: { x: cNorthX, y: 160, z: 860 } },
      { zone: 'CANYON', center: { x: cNorthX, y: 160, z: 860 }, lookAt: { x: cMidX, y: 145, z: 460 } },
      { zone: 'CANYON', center: { x: cMidX, y: 145, z: 460 }, lookAt: { x: cTun1X, y: 115, z: 60 } },
      { zone: 'CANYON', center: { x: cTun1X, y: 115, z: 60 }, lookAt: { x: cTun2X, y: 130, z: -420 } },
      { zone: 'CANYON', center: { x: cTun2X, y: 130, z: -420 }, lookAt: { x: 180, y: 340, z: 1180 } },
      { zone: 'MOUNTAIN', center: { x: 180, y: 340, z: 1180 }, lookAt: { x: -340, y: 785, z: 1360 } },
      { zone: 'MOUNTAIN', center: { x: -340, y: 785, z: 1360 }, lookAt: { x: -180, y: 590, z: 480 } },
      { zone: 'CITY', center: { x: -180, y: 590, z: 480 }, lookAt: { x: 0, y: 175, z: 130 } },
    ];

    const ringGeo = new THREE.TorusGeometry(30, 1.35, 10, 32);

    for (let i = 0; i < gateSpecs.length; i++) {
      const spec = gateSpecs[i]!;
      const nx = spec.lookAt.x - spec.center.x;
      const ny = spec.lookAt.y - spec.center.y;
      const nz = spec.lookAt.z - spec.center.z;
      const nLen = Math.hypot(nx, ny, nz) || 1;

      const gateVol: CheckpointGateVolume = {
        kind: 'checkpointGate',
        id: `canyon-run-gate-${i + 1}`,
        zone: spec.zone,
        order: i + 1,
        center: spec.center,
        normal: { x: nx / nLen, y: ny / nLen, z: nz / nLen },
        radiusM: 36,
        heatVentFraction: 0.35,
      };
      this.circuitGates.push(gateVol);
      this.volumes.push(gateVol);

      const gateGroup = new THREE.Group();
      gateGroup.position.set(spec.center.x, spec.center.y, spec.center.z);
      gateGroup.lookAt(spec.lookAt.x, spec.lookAt.y, spec.lookAt.z);

      const mat = new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.45,
      });
      const ring = new THREE.Mesh(ringGeo, mat);
      gateGroup.add(ring);

      this.circuitGateMeshes.push(gateGroup);
      this.circuitGroup.add(gateGroup);
    }

    this.circuitGroup.visible = false;
    this.root.add(this.circuitGroup);
  }

  private refreshCircuitGateVisuals(): void {
    for (let i = 0; i < this.circuitGateMeshes.length; i++) {
      const group = this.circuitGateMeshes[i]!;
      const ring = group.children[0] as THREE.Mesh | undefined;
      const mat = ring?.material as THREE.MeshBasicMaterial | undefined;
      if (!mat) continue;

      if (i === this.circuitGateIndex) {
        mat.color.setHex(0xff2bd6);
        mat.opacity = 0.95;
        group.scale.set(1.08, 1.08, 1.08);
      } else {
        mat.color.setHex(0x38bdf8);
        mat.opacity = 0.32;
        group.scale.set(1, 1, 1);
      }
    }
  }
}
