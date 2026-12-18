import * as THREE from 'three';
import {
  FIXED_DT,
  MAX_FRAME_TIME,
  MAX_PIXEL_RATIO,
  STARTING_PAD,
  ZONE_ORDER,
} from './constants';
import { FlightAudioEngine } from './audio';
import { FlightCamera } from './camera';
import { DragonMesh } from './dragonMesh';
import { ScaleBusHud } from './hud';
import { ControlsRemapUi } from './controlsUi';
import { InputController } from './input';
import { FlightPhysics } from './physics';
import { ProceduralWorld } from './world';
import type { BoosterKitId, ControlInput, FlightTelemetry, ZoneId } from './types';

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

// --- Atmospheric lighting ---
scene.add(new THREE.HemisphereLight(0x6fa8ff, 0x1a0f24, 0.78));
const sun = new THREE.DirectionalLight(0xffe2c0, 1.35);
sun.position.set(300, 520, 220);
scene.add(sun);

// --- Procedural World (Zones 1 & 2: Neon Megalopolis + Countryside) ---
const world = new ProceduralWorld();
scene.add(world.root);

// --- Articulated 100% organic fantasy dragon + attachable external booster kit ---
const dragonMesh = new DragonMesh();
scene.add(dragonMesh.root);
scene.add(dragonMesh.trailsGroup);

// --- Input controller, 60 Hz FlightPhysics solver, Web Audio synth & session state ---
const input = new InputController(webglCanvas);
const physics = new FlightPhysics(STARTING_PAD);
const audio = new FlightAudioEngine();

const badgeRow = document.createElement('div');
badgeRow.style.cssText = [
  'position:fixed',
  'right:14px',
  'bottom:12px',
  'z-index:20',
  'display:flex',
  'align-items:center',
  'gap:8px',
].join(';');
document.body.appendChild(badgeRow);

const controlsUi = new ControlsRemapUi(input, badgeRow);

const audioBadge = document.createElement('button');
audioBadge.type = 'button';
audioBadge.title = 'Toggle procedural audio [N]';
audioBadge.style.cssText = [
  'padding:4px 9px',
  'font:600 11px/1.2 ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
  'letter-spacing:0.06em',
  'color:#7ef9ff',
  'background:rgba(7,12,24,0.78)',
  'border:1px solid rgba(126,249,255,0.45)',
  'border-radius:3px',
  'cursor:pointer',
  'user-select:none',
].join(';');

function syncAudioBadge(): void {
  const muted = audio.isMuted();
  audioBadge.textContent = muted ? 'AUDIO: MUTED [N]' : 'AUDIO: ON [N]';
  audioBadge.style.color = muted ? '#ff7b89' : '#7ef9ff';
  audioBadge.style.borderColor = muted
    ? 'rgba(255,123,137,0.55)'
    : 'rgba(126,249,255,0.45)';
}
syncAudioBadge();

audioBadge.addEventListener('click', (event: MouseEvent) => {
  event.stopPropagation();
  audio.unlock();
  audio.toggleMute();
  syncAudioBadge();
});
badgeRow.appendChild(audioBadge);

const unlockAudio = (): void => {
  audio.unlock();
};
window.addEventListener('pointerdown', unlockAudio, { passive: true });
window.addEventListener('keydown', unlockAudio, { passive: true });

let zoneOverride: ZoneId | undefined;
let zoneIndex = 0;
let latestInput: ControlInput = input.poll(0);
let telemetry: FlightTelemetry = physics.getTelemetry();

// --- Dynamic 3D Chase & First-Person Visor Cockpit camera ---
const flightCamera = new FlightCamera(camera);
let pendingCameraSnap = false;

function warpToZone(targetZone: ZoneId): void {
  const idx = ZONE_ORDER.indexOf(targetZone);
  zoneIndex = idx >= 0 ? idx : 0;
  zoneOverride = targetZone;
  const warp = world.getZoneWarpTarget(targetZone);
  if (warp.onPad) {
    physics.reset(STARTING_PAD);
  } else {
    physics.warpTo(warp.pos, warp.headingDeg, warp.speedKts, targetZone);
  }
  telemetry = physics.getTelemetry();
  dragonMesh.resetTrails();
  hud.resetEnergyTracker();
  pendingCameraSnap = true;
}

function resetToPad(): void {
  zoneIndex = 0;
  zoneOverride = undefined;
  world.setCircuitActive(false);
  physics.reset(STARTING_PAD);
  telemetry = physics.getTelemetry();
  dragonMesh.resetTrails();
  hud.resetEnergyTracker();
  pendingCameraSnap = true;
}

// --- 2D Canvas Scale-Bus Telemetry HUD & H-Toggled Debug Tuning Panel ---
const hud = new ScaleBusHud(hudCtx, {
  onPayloadChange: (payloadKg: number) => {
    physics.setPayloadKg(payloadKg);
    telemetry = physics.getTelemetry();
  },
  onSelectBoosterKit: (kitId: BoosterKitId) => {
    physics.setBoosterKit(kitId);
    telemetry = physics.getTelemetry();
  },
  onWarpZone: (zone: ZoneId) => {
    warpToZone(zone);
  },
  onToggleFlightMode: () => {
    physics.setFlightMode(physics.getFlightMode() === 'SIM' ? 'ARCADE' : 'SIM');
    telemetry = physics.getTelemetry();
  },
  onToggleCamera: () => {
    physics.setCameraMode(physics.getCameraMode() === 'CHASE' ? 'VISOR' : 'CHASE');
    telemetry = physics.getTelemetry();
    pendingCameraSnap = true;
  },
  onReset: () => {
    resetToPad();
  },
  onOpenControls: () => {
    controlsUi.open();
  },
  onToggleAutoLevel: () => {
    const next = !physics.isAutoLevelEnabled();
    physics.setAutoLevel(next);
    return next;
  },
});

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
function step(dt: number): void {
  world.update(dt);
  latestInput = input.poll(dt);

  if (latestInput.toggleAudioMute) {
    audio.unlock();
    audio.toggleMute();
    syncAudioBadge();
  }
  if (latestInput.payloadDelta !== 0) {
    physics.setPayloadKg(physics.getPayloadKg() + latestInput.payloadDelta * 50);
  }
  if (latestInput.toggleCircuit) {
    world.setCircuitActive(!world.isCircuitActive());
  }
  if (latestInput.toggleTuningPanel) {
    hud.toggleTuningPanel();
  }
  if (latestInput.reset) {
    zoneIndex = 0;
    zoneOverride = undefined;
    world.setCircuitActive(false);
    dragonMesh.resetTrails();
    hud.resetEnergyTracker();
    pendingCameraSnap = true;
  }

  if (latestInput.cycleZoneWarp) {
    const nextZone = ZONE_ORDER[(zoneIndex + 1) % ZONE_ORDER.length] ?? 'CITY';
    warpToZone(nextZone);
  }

  const preQuery = world.queryEnvironment(telemetry.position);
  telemetry = physics.step(dt, latestInput, {
    groundHeightM: preQuery.groundHeight,
    volumes: world.getVolumes(),
    zoneId: zoneOverride,
  });

  // Update Multi-Biome Canyon Run checkpoint ring progress & timer
  const circuitStep = world.updateCircuit(telemetry.position, dt);
  if (circuitStep.gatePassed) {
    audio.playGateChime(circuitStep.lapCompleted);
  }

  // Safe lateral AABB bounce / clamp (zero clipping, zero NaN)
  const postQuery = world.queryEnvironment(telemetry.position);
  if (postQuery.collidingAABB !== null && !telemetry.grounded) {
    const push = world.computeAabbPushout(telemetry.position, postQuery.collidingAABB);
    const outHeadingDeg =
      Math.abs(push.normal.x) > 0.5 || Math.abs(push.normal.z) > 0.5
        ? ((Math.atan2(-push.normal.x, push.normal.z) * 180) / Math.PI + 360) % 360
        : telemetry.headingDeg;
    const dampedKts = Math.max(40, telemetry.tasKts * 0.45);
    physics.warpTo(push.position, outHeadingDeg, dampedKts, postQuery.zoneId);
    telemetry = physics.getTelemetry();
  }

  audio.update(telemetry, physics.getStallStage(), dt);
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

  const dtRender = frameTime > 0 ? frameTime : FIXED_DT;
  const stallStage = physics.getStallStage();
  dragonMesh.update(telemetry, latestInput, stallStage, dtRender);
  if (pendingCameraSnap) {
    flightCamera.snap(telemetry);
    pendingCameraSnap = false;
  } else {
    flightCamera.update(telemetry, stallStage, dtRender);
  }

  const circuitState = world.getCircuitState(telemetry.position);
  renderer.render(scene, camera);
  hud.render({
    telemetry,
    camera,
    ekNormalized: physics.getEkNormalized(),
    stallStage,
    overheatLockoutS: physics.getOverheatLockoutRemainingS(),
    circuit: {
      active: circuitState.active,
      elapsedS: circuitState.elapsedS,
      currentGate: circuitState.currentGate,
      totalGates: circuitState.totalGates,
      nextGateDistanceM: circuitState.nextGateDistanceM,
    },
    dt: dtRender,
  });
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
