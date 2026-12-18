import * as THREE from 'three';
import { FT_TO_M, STARTING_PAD, WORLD_SIZE_M } from './constants';
import type {
  AabbVolume,
  RooftopPadVolume,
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
 * - Zone 1: Neon Megalopolis (matte-dark skyscrapers 300-1,800 ft via InstancedMesh,
 *   cyan/magenta/amber neon trim, sky-bridges, >= 4 illuminated rooftop landing pads).
 * - Zone 2: Countryside & Outskirts (rolling procedural hills, highway viaducts,
 *   low-altitude wind-shear volumes).
 */
export class ProceduralWorld {
  public readonly root = new THREE.Group();

  private readonly volumes: WorldVolume[] = [];
  private readonly aabbs: AabbVolume[] = [];
  private readonly rooftopPads: RooftopPadVolume[] = [];
  private readonly windShears: WindShearVolume[] = [];
  private readonly beaconMaterials: THREE.MeshStandardMaterial[] = [];
  private readonly windStreakMeshes: Array<{ mesh: THREE.Mesh; baseX: number; baseZ: number; dirX: number; dirZ: number; span: number; phase: number }> = [];

  private readonly queryWindVec = new THREE.Vector3();
  private worldTime = 0;

  constructor() {
    this.buildAtmosphereAndTerrain();
    this.buildZone1NeonMegalopolis();
    this.buildZone2Countryside();
  }

  public getVolumes(): readonly WorldVolume[] {
    return this.volumes;
  }

  public getRooftopPads(): readonly RooftopPadVolume[] {
    return this.rooftopPads;
  }

  public getZoneWarpTarget(zone: ZoneId): { pos: Vec3; headingDeg: number; speedKts: number } {
    switch (zone) {
      case 'CITY':
        return {
          pos: { x: STARTING_PAD.center.x, y: STARTING_PAD.surfaceY + 75, z: STARTING_PAD.center.z - 160 },
          headingDeg: 0,
          speedKts: 125,
        };
      case 'COUNTRYSIDE':
        return {
          pos: { x: -120, y: 175, z: 620 },
          headingDeg: 0,
          speedKts: 135,
        };
      case 'CANYON':
        return {
          pos: { x: 850, y: 210, z: 0 },
          headingDeg: 90,
          speedKts: 150,
        };
      case 'MOUNTAIN':
        return {
          pos: { x: -700, y: 560, z: 1350 },
          headingDeg: 315,
          speedKts: 140,
        };
    }
  }

  /** Continuous heightfield (meters MSL): flat y=0 in Zone 1 city, rolling hills in Zone 2 Countryside. */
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

    // Subtle elevation rise toward distant Mountain quadrant (Zone 4 preview)
    const northRise = smoothstep(1150, 1950, z) * smoothstep(450, -200, x) * 160;

    return (baseHills + northRise) * outsideCity;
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
   * World query interface for physics.ts & hud.ts (AGL, pads, wind-shear, updrafts, building AABBs).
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

      // Top-surface ground height if directly above building roof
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

    // Pulse rooftop pad corner beacons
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
    const tmpColor = new THREE.Color();

    for (let i = 0; i < posAttr.count; i++) {
      const x = posAttr.getX(i);
      const z = posAttr.getZ(i);
      const y = this.sampleTerrainHeight(x, z);
      posAttr.setY(i, y);

      if (y < 1.5) {
        tmpColor.copy(cityColor);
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
        center: { x: 0, y: 215, z: 240 },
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

        // Leave central launch avenue (x=0, z=-120) clear and skip pad footprints
        if (Math.abs(cx) < 20 && Math.abs(cz + 120) < 60) continue;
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

    // Batch all skyscraper shafts into 1 InstancedMesh
    const towerGeo = new THREE.BoxGeometry(1, 1, 1);
    const towerMat = new THREE.MeshStandardMaterial({
      color: 0x0d1424,
      roughness: 0.78,
      metalness: 0.3,
    });
    const towerInst = new THREE.InstancedMesh(towerGeo, towerMat, towers.length);
    const dummy = new THREE.Object3D();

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

      const bucket = stripSpecs[t.neonColorIdx]!;
      // Two opposing vertical neon accent strips + rooftop crown band
      bucket.push({ x: t.x + t.w * 0.5 + 0.15, y: t.h * 0.5, z: t.z + t.d * 0.5 + 0.15, sx: 0.6, sy: t.h, sz: 0.6 });
      bucket.push({ x: t.x - t.w * 0.5 - 0.15, y: t.h * 0.5, z: t.z - t.d * 0.5 - 0.15, sx: 0.6, sy: t.h, sz: 0.6 });
      bucket.push({ x: t.x, y: t.h - 1.2, z: t.z, sx: t.w + 0.5, sy: 1.4, sz: t.d + 0.5 });
    }
    towerInst.instanceMatrix.needsUpdate = true;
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
      color: 0x162138,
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

    // Skyscraper shaft
    const tower = new THREE.Mesh(
      new THREE.BoxGeometry(padW + 2, towerH, padD + 2),
      new THREE.MeshStandardMaterial({ color: 0x10182a, roughness: 0.75, metalness: 0.35 }),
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

    // Rooftop landing deck
    const deck = new THREE.Mesh(
      new THREE.BoxGeometry(padW, 0.6, padD),
      new THREE.MeshStandardMaterial({ color: 0x1b2438, roughness: 0.6, metalness: 0.25 }),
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
      color: 0x1a2234,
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
}
