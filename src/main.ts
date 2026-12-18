import * as THREE from 'three';
import {
  BOOSTER_KITS,
  FIXED_DT,
  MAX_FRAME_TIME,
  MAX_PAYLOAD_KG,
  MAX_PIXEL_RATIO,
  STARTING_PAD,
  ZONE_ORDER,
} from './constants';
import { FlightCamera } from './camera';
import { DragonMesh } from './dragonMesh';
import { InputController } from './input';
import { FlightPhysics } from './physics';
import type { ControlInput, FlightTelemetry, Vec3, ZoneId } from './types';

function getCanvas(id: string): HTMLCanvasElement {
  const el = document.getElementById(id);
  if (!(el instanceof HTMLCanvasElement)) {
    throw new Error(`Missing <canvas id="${id}">`);
  }
  return el;
}

const webglCanvas = getCanvas('webgl-canvas');
const hudCanvas = getCanvas('hud-canvas');
const hudCtx = hudCanvas.getContext('2d');
if (!hudCtx) throw new Error('2D HUD context unavailable');

// --- Renderer (WebGL2 is the default context for modern three.js) ---
const renderer = new THREE.WebGLRenderer({ canvas: webglCanvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO));
renderer.setSize(window.innerWidth, window.innerHeight, false);
renderer.outputColorSpace = THREE.SRGBColorSpace;

// --- Scene (right-handed, Y-up) ---
const scene = new THREE.Scene();
const BG = new THREE.Color(0x05070d);
scene.background = BG;
scene.fog = new THREE.Fog(0x0a1020, 400, 6000);

const camera = new THREE.PerspectiveCamera(
  68,
  window.innerWidth / window.innerHeight,
  0.5,
  8000,
);

// --- Temporary lit grid / horizon boot frame ---
scene.add(new THREE.HemisphereLight(0x6fa8ff, 0x1a0f24, 0.7));
const sun = new THREE.DirectionalLight(0xffe2c0, 1.4);
sun.position.set(300, 500, 200);
scene.add(sun);

const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(16000, 16000),
  new THREE.MeshStandardMaterial({
    color: 0x0b1222,
    roughness: 0.95,
    metalness: 0.0,
  }),
);
ground.rotation.x = -Math.PI / 2;
scene.add(ground);

const grid = new THREE.GridHelper(8000, 160, 0xff2bd6, 0x1f5f8f);
grid.position.y = 0.05;
scene.add(grid);

// Horizon glow ring
const horizon = new THREE.Mesh(
  new THREE.CylinderGeometry(5000, 5000, 200, 64, 1, true),
  new THREE.MeshBasicMaterial({
    color: 0x2a1450,
    side: THREE.BackSide,
    fog: false,
  }),
);
horizon.position.y = 100;
scene.add(horizon);

// --- Temporary illuminated starting skyscraper rooftop pad ---
const beaconMaterials: THREE.MeshStandardMaterial[] = [];

function createStartingRooftopPad(): THREE.Group {
  const group = new THREE.Group();
  const padW = STARTING_PAD.halfExtents.x * 2;
  const padD = STARTING_PAD.halfExtents.z * 2;
  const towerH = STARTING_PAD.surfaceY;

  // Skyscraper shaft
  const tower = new THREE.Mesh(
    new THREE.BoxGeometry(padW + 2, towerH, padD + 2),
    new THREE.MeshStandardMaterial({
      color: 0x10182a,
      roughness: 0.75,
      metalness: 0.35,
    }),
  );
  tower.position.set(
    STARTING_PAD.center.x,
    towerH * 0.5,
    STARTING_PAD.center.z,
  );
  group.add(tower);

  // Vertical neon corner accent strips along the skyscraper shaft
  const stripMat = new THREE.MeshStandardMaterial({
    color: 0x22d3ee,
    emissive: 0x0ea5e9,
    emissiveIntensity: 1.6,
    roughness: 0.2,
  });
  const halfTowerX = padW * 0.5 + 1.05;
  const halfTowerZ = padD * 0.5 + 1.05;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const strip = new THREE.Mesh(
        new THREE.BoxGeometry(0.4, towerH, 0.4),
        stripMat,
      );
      strip.position.set(
        STARTING_PAD.center.x + sx * halfTowerX,
        towerH * 0.5,
        STARTING_PAD.center.z + sz * halfTowerZ,
      );
      group.add(strip);
    }
  }

  // Rooftop landing deck
  const deck = new THREE.Mesh(
    new THREE.BoxGeometry(padW, 0.6, padD),
    new THREE.MeshStandardMaterial({
      color: 0x1b2438,
      roughness: 0.6,
      metalness: 0.25,
    }),
  );
  deck.position.set(
    STARTING_PAD.center.x,
    STARTING_PAD.surfaceY - 0.3,
    STARTING_PAD.center.z,
  );
  group.add(deck);

  // Illuminated cyan perimeter frame
  const edgeMat = new THREE.MeshStandardMaterial({
    color: 0x3ad7ff,
    emissive: 0x22c8ff,
    emissiveIntensity: 2.0,
    roughness: 0.2,
  });
  const northEdge = new THREE.Mesh(
    new THREE.BoxGeometry(padW, 0.16, 0.5),
    edgeMat,
  );
  northEdge.position.set(
    STARTING_PAD.center.x,
    STARTING_PAD.surfaceY + 0.08,
    STARTING_PAD.center.z - padD * 0.5 + 0.25,
  );
  group.add(northEdge);

  const southEdge = northEdge.clone();
  southEdge.position.z = STARTING_PAD.center.z + padD * 0.5 - 0.25;
  group.add(southEdge);

  const eastEdge = new THREE.Mesh(
    new THREE.BoxGeometry(0.5, 0.16, padD),
    edgeMat,
  );
  eastEdge.position.set(
    STARTING_PAD.center.x + padW * 0.5 - 0.25,
    STARTING_PAD.surfaceY + 0.08,
    STARTING_PAD.center.z,
  );
  group.add(eastEdge);

  const westEdge = eastEdge.clone();
  westEdge.position.x = STARTING_PAD.center.x - padW * 0.5 + 0.25;
  group.add(westEdge);

  // Launch centerline & forward chevron pointing +Z (headingDeg = 0)
  const chevronMat = new THREE.MeshStandardMaterial({
    color: 0xff2bd6,
    emissive: 0xff2bd6,
    emissiveIntensity: 1.8,
    roughness: 0.2,
  });
  const centerLine = new THREE.Mesh(
    new THREE.BoxGeometry(0.6, 0.08, padD * 0.55),
    chevronMat,
  );
  centerLine.position.set(
    STARTING_PAD.center.x,
    STARTING_PAD.surfaceY + 0.05,
    STARTING_PAD.center.z - 1.5,
  );
  group.add(centerLine);

  const leftWing = new THREE.Mesh(
    new THREE.BoxGeometry(6, 0.08, 0.6),
    chevronMat,
  );
  leftWing.position.set(
    STARTING_PAD.center.x + 2.1,
    STARTING_PAD.surfaceY + 0.05,
    STARTING_PAD.center.z + 8.5,
  );
  leftWing.rotation.y = Math.PI / 4;
  group.add(leftWing);

  const rightWing = new THREE.Mesh(
    new THREE.BoxGeometry(6, 0.08, 0.6),
    chevronMat,
  );
  rightWing.position.set(
    STARTING_PAD.center.x - 2.1,
    STARTING_PAD.surfaceY + 0.05,
    STARTING_PAD.center.z + 8.5,
  );
  rightWing.rotation.y = -Math.PI / 4;
  group.add(rightWing);

  // Corner pulsing beacons
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const mat = new THREE.MeshStandardMaterial({
        color: 0xff5ce6,
        emissive: 0xff2bd6,
        emissiveIntensity: 2.2,
        roughness: 0.2,
      });
      beaconMaterials.push(mat);
      const beacon = new THREE.Mesh(
        new THREE.CylinderGeometry(0.45, 0.6, 1.8, 12),
        mat,
      );
      beacon.position.set(
        STARTING_PAD.center.x + sx * (padW * 0.5 - 1.2),
        STARTING_PAD.surfaceY + 0.9,
        STARTING_PAD.center.z + sz * (padD * 0.5 - 1.2),
      );
      group.add(beacon);
    }
  }

  // Local pad deck illumination
  const padLight = new THREE.PointLight(0x3ad7ff, 120, 90, 1.5);
  padLight.position.set(
    STARTING_PAD.center.x,
    STARTING_PAD.surfaceY + 12,
    STARTING_PAD.center.z,
  );
  group.add(padLight);

  return group;
}

scene.add(createStartingRooftopPad());

// --- Articulated 100% organic fantasy dragon + attachable external booster kit ---
const dragonMesh = new DragonMesh();
scene.add(dragonMesh.root);
scene.add(dragonMesh.trailsGroup);

// --- Zone warp test coordinates (refined in Tasks 4.1 & 4.2 by procedural World) ---
const ZONE_WARP_TARGETS: Readonly<Record<ZoneId, { pos: Vec3; headingDeg: number; speedKts: number }>> = {
  CITY: {
    pos: { x: STARTING_PAD.center.x, y: STARTING_PAD.surfaceY + 80, z: STARTING_PAD.center.z - 120 },
    headingDeg: 0,
    speedKts: 125,
  },
  COUNTRYSIDE: {
    pos: { x: 0, y: 180, z: 750 },
    headingDeg: 0,
    speedKts: 135,
  },
  CANYON: {
    pos: { x: 850, y: 210, z: 0 },
    headingDeg: 90,
    speedKts: 150,
  },
  MOUNTAIN: {
    pos: { x: -700, y: 560, z: 1350 },
    headingDeg: 315,
    speedKts: 140,
  },
};

// --- Input controller, 60 Hz FlightPhysics solver & session state ---
const input = new InputController(webglCanvas);
const physics = new FlightPhysics(STARTING_PAD);

let zoneOverride: ZoneId | undefined;
let zoneIndex = 0;
let circuitActive = false;
let tuningPanelOpen = false;
let resetCount = 0;
let latestInput: ControlInput = input.poll(0);
let telemetry: FlightTelemetry = physics.getTelemetry();

// Payload adjustment hotkeys ([ / ] or - / = step 0-500 kg payload until Task 3.2 builds H slider UI)
window.addEventListener('keydown', (event: KeyboardEvent) => {
  if (event.code === 'BracketLeft' || event.code === 'Minus') {
    physics.setPayloadKg(physics.getPayloadKg() - 50);
  } else if (event.code === 'BracketRight' || event.code === 'Equal') {
    physics.setPayloadKg(physics.getPayloadKg() + 50);
  }
});

// --- Dynamic 3D Chase & First-Person Visor Cockpit camera ---
const flightCamera = new FlightCamera(camera);
let pendingCameraSnap = false;

dragonMesh.update(telemetry, latestInput, physics.getStallStage(), FIXED_DT);
flightCamera.snap(telemetry);

// --- Resize handling (WebGL + HUD) ---
function resize(): void {
  const w = window.innerWidth;
  const h = window.innerHeight;
  const dpr = Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO);
  renderer.setPixelRatio(dpr);
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  hudCanvas.width = Math.floor(w * dpr);
  hudCanvas.height = Math.floor(h * dpr);
  hudCtx!.setTransform(dpr, 0, 0, dpr, 0, 0);
}
window.addEventListener('resize', resize);
resize();

// --- Fixed-step 60 Hz simulation ---
let simTime = 0;
const defaultEnvVolumes = [STARTING_PAD] as const;

function step(dt: number): void {
  simTime += dt;
  latestInput = input.poll(dt);

  if (latestInput.toggleCircuit) {
    circuitActive = !circuitActive;
  }
  if (latestInput.toggleTuningPanel) {
    tuningPanelOpen = !tuningPanelOpen;
  }
  if (latestInput.reset) {
    resetCount += 1;
    zoneIndex = 0;
    zoneOverride = undefined;
    circuitActive = false;
    dragonMesh.resetTrails();
    pendingCameraSnap = true;
  }

  if (latestInput.cycleZoneWarp) {
    zoneIndex = (zoneIndex + 1) % ZONE_ORDER.length;
    const targetZone = ZONE_ORDER[zoneIndex] ?? 'CITY';
    zoneOverride = targetZone;
    const warp = ZONE_WARP_TARGETS[targetZone];
    physics.warpTo(warp.pos, warp.headingDeg, warp.speedKts, targetZone);
    dragonMesh.resetTrails();
    pendingCameraSnap = true;
  }

  telemetry = physics.step(dt, latestInput, {
    volumes: defaultEnvVolumes,
    zoneId: zoneOverride,
  });

  // Pulse rooftop corner beacons
  const pulse = 1.4 + Math.sin(simTime * 3.5) * 0.8;
  for (let i = 0; i < beaconMaterials.length; i++) {
    beaconMaterials[i]!.emissiveIntensity = pulse;
  }
}

function drawHud(): void {
  const ctx = hudCtx!;
  const t = telemetry;
  const kit = BOOSTER_KITS[t.boosterKitId];
  const ekPct = Math.round(physics.getEkNormalized() * 100);
  const staminaPct = Math.round(t.stamina * 100);
  const heatPct = Math.round(t.boosterHeat * 100);
  const stallStage = physics.getStallStage();
  const lockoutS = physics.getOverheatLockoutRemainingS();

  ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
  ctx.font = '12px monospace';
  ctx.fillStyle = '#3ad7ff';

  ctx.fillText(
    `NEON SKYLINE v0.1.0 (v26.12.17b6) · STATE=${t.flightState} · MODE=${t.flightMode} · CAM=${t.cameraMode} · ZONE=${t.zoneId} · PAD=${t.onPadId ?? 'AIRBORNE'}`,
    12,
    20,
  );
  ctx.fillText(
    `KIT[${kit.id + 1}] ${kit.name} (TWR ${kit.twr.toFixed(2)}) · IAS=${t.iasKts.toFixed(1)} kts · TAS=${t.tasKts.toFixed(1)} kts · V_STALL=${t.dynamicStallKts.toFixed(1)} kts · ALT=${t.altitudeFt.toFixed(0)} ft (AGL ${t.aglFt.toFixed(0)} ft) · VS=${t.verticalSpeedFpm.toFixed(0)} fpm`,
    12,
    38,
  );
  ctx.fillText(
    `AoA=${t.aoaDeg.toFixed(1)}° · BETA=${t.sideslipDeg.toFixed(1)}° · PITCH=${t.pitchDeg.toFixed(1)}° · ROLL=${t.rollDeg.toFixed(1)}° · HDG=${t.headingDeg.toFixed(0)}° · G=${t.gLoad.toFixed(2)}G · PAYLOAD=${t.payloadKg.toFixed(0)}/${MAX_PAYLOAD_KG} kg ([ / ] adjust)`,
    12,
    56,
  );

  const heatLabel = t.boosterOverheated
    ? `OVERHEAT (${lockoutS.toFixed(1)}s)`
    : `${heatPct}%`;
  ctx.fillStyle = t.boosterOverheated ? '#ff4d6d' : '#3ad7ff';
  ctx.fillText(
    `STAMINA=${staminaPct}% · HEAT=${heatLabel} · Ek=${ekPct}% (${(t.kineticEnergyJ / 1e6).toFixed(2)} MJ) · SWEEP=${Math.round(t.wingSweep * 100)}% · FLARE=${Math.round(t.wingFlare * 100)}% · CIRCUIT=${circuitActive ? 'ON' : 'OFF'} · TUNING=${tuningPanelOpen ? 'OPEN' : 'CLOSED'} · RESETS=${resetCount}`,
    12,
    74,
  );

  if (stallStage === 2) {
    ctx.fillStyle = '#ff3b5c';
    ctx.fillText(
      'ALERT: STAGE 2 ACTIVE STALL — LOWER NOSE (<12° AoA) OR HOLD [SPACE + CTRL/X] TO ARREST INTO HOVER',
      12,
      94,
    );
  } else if (stallStage === 1) {
    ctx.fillStyle = '#fbbf24';
    ctx.fillText(
      'CAUTION: STAGE 1 PRE-STALL — HIGH AoA (>18°) OR LOW IAS (<V_STALL + 10 KTS)',
      12,
      94,
    );
  }
}

// --- Accumulator loop ---
let accumulator = 0;
let lastTime = performance.now() / 1000;

function frame(nowMs: number): void {
  const now = nowMs / 1000;
  const frameTime = Math.min(now - lastTime, MAX_FRAME_TIME);
  lastTime = now;
  accumulator += Math.max(0, frameTime);

  while (accumulator >= FIXED_DT) {
    step(FIXED_DT);
    accumulator -= FIXED_DT;
  }

  const stallStage = physics.getStallStage();
  dragonMesh.update(telemetry, latestInput, stallStage, frameTime > 0 ? frameTime : FIXED_DT);
  if (pendingCameraSnap) {
    flightCamera.snap(telemetry);
    pendingCameraSnap = false;
  } else {
    flightCamera.update(telemetry, stallStage, frameTime > 0 ? frameTime : FIXED_DT);
  }

  renderer.render(scene, camera);
  drawHud();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
