import * as THREE from 'three';

// Fixed-timestep simulation rate (60 Hz) — decoupled from requestAnimationFrame.
const FIXED_DT = 1 / 60;
const MAX_FRAME_TIME = 0.25; // clamp to avoid spiral-of-death after tab stalls
const MAX_PIXEL_RATIO = 2;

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

const camera = new THREE.PerspectiveCamera(68, window.innerWidth / window.innerHeight, 0.5, 8000);
camera.position.set(0, 40, 120);
camera.lookAt(0, 20, 0);

// --- Temporary lit grid / horizon boot frame ---
scene.add(new THREE.HemisphereLight(0x6fa8ff, 0x1a0f24, 0.7));
const sun = new THREE.DirectionalLight(0xffe2c0, 1.4);
sun.position.set(300, 500, 200);
scene.add(sun);

const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(16000, 16000),
  new THREE.MeshStandardMaterial({ color: 0x0b1222, roughness: 0.95, metalness: 0.0 }),
);
ground.rotation.x = -Math.PI / 2;
scene.add(ground);

const grid = new THREE.GridHelper(8000, 160, 0xff2bd6, 0x1f5f8f);
grid.position.y = 0.05;
scene.add(grid);

// Horizon glow ring
const horizon = new THREE.Mesh(
  new THREE.CylinderGeometry(5000, 5000, 200, 64, 1, true),
  new THREE.MeshBasicMaterial({ color: 0x2a1450, side: THREE.BackSide, fog: false }),
);
horizon.position.y = 100;
scene.add(horizon);

// Reference pylon so lighting is visible on the boot frame
const pylon = new THREE.Mesh(
  new THREE.BoxGeometry(12, 40, 12),
  new THREE.MeshStandardMaterial({ color: 0x3ad7ff, emissive: 0x0a3550, roughness: 0.4 }),
);
pylon.position.set(0, 20, 0);
scene.add(pylon);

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

// --- Fixed-step simulation ---
let simTime = 0;
function step(dt: number): void {
  simTime += dt;
  pylon.rotation.y = simTime * 0.5;
}

function drawHud(): void {
  const ctx = hudCtx!;
  ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
  ctx.fillStyle = '#3ad7ff';
  ctx.font = '12px monospace';
  ctx.fillText(`NEON SKYLINE v0.1.0 · t=${simTime.toFixed(2)}s`, 12, 20);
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

  renderer.render(scene, camera);
  drawHud();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
