import * as THREE from 'three';
import type { CameraMode, FlightTelemetry } from './types';

const BASE_CHASE_FOV = 68;
const MAX_CHASE_FOV = 88;
const BASE_VISOR_FOV = 74;
const MAX_VISOR_FOV = 86;

const WORLD_UP = new THREE.Vector3(0, 1, 0);

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Dual-mode flight camera controller:
 * - CHASE (default): Spring-damped 3D third-person camera behind/above the dragon with
 *   speed-reactive FOV (68° -> 88°), roll/bank lag, high-AoA flare drift, and stall buffet.
 * - VISOR (C toggle): First-person rider saddle cockpit anchored behind the dragon's neck
 *   and armored head plate with a clear forward sightline.
 */
export class FlightCamera {
  private readonly camera: THREE.PerspectiveCamera;

  // Spring-damper state for Chase camera
  private readonly currentPos = new THREE.Vector3();
  private readonly currentVel = new THREE.Vector3();
  private readonly currentLook = new THREE.Vector3();
  private readonly smoothedUp = new THREE.Vector3(0, 1, 0);

  // Scratch vectors (zero per-frame allocations)
  private readonly targetPos = new THREE.Vector3();
  private readonly targetLook = new THREE.Vector3();
  private readonly desiredUp = new THREE.Vector3();
  private readonly velDir = new THREE.Vector3();
  private readonly shakeOffset = new THREE.Vector3();
  private readonly displacement = new THREE.Vector3();

  private currentFov = BASE_CHASE_FOV;
  private lastMode: CameraMode = 'CHASE';
  private time = 0;
  private initialized = false;

  constructor(camera: THREE.PerspectiveCamera) {
    this.camera = camera;
    this.currentFov = camera.fov;
  }

  /** Instant zero-lag snap (used on initial boot, R reset, T zone warp, or C mode switch). */
  public snap(telemetry: FlightTelemetry): void {
    this.lastMode = telemetry.cameraMode;
    this.initialized = true;
    this.currentVel.set(0, 0, 0);
    this.smoothedUp.copy(telemetry.up);

    if (telemetry.cameraMode === 'VISOR') {
      this.computeVisorTransform(telemetry, this.currentPos, this.currentLook);
      this.currentFov = BASE_VISOR_FOV;
    } else {
      this.computeChaseTarget(telemetry, this.currentPos, this.currentLook);
      this.currentFov = BASE_CHASE_FOV;
    }

    this.camera.position.copy(this.currentPos);
    this.camera.up.copy(this.smoothedUp);
    this.camera.lookAt(this.currentLook);
    this.applyFov(this.currentFov);
  }

  public update(telemetry: FlightTelemetry, stallStage: 0 | 1 | 2, dt: number): void {
    const safeDt = Math.max(1 / 240, Math.min(dt, 0.08));
    this.time += safeDt;

    if (!this.initialized || telemetry.cameraMode !== this.lastMode) {
      this.snap(telemetry);
      return;
    }

    // Speed factor (0 at <= 70 kts, 1 at >= 260 kts) + afterburner kick
    const speedNorm = clamp((telemetry.iasKts - 70) / 190, 0, 1);
    const boostKick = telemetry.boosterThrottle * 0.35;

    // Stall buffet + afterburner micro-rumble
    const stallShake = stallStage === 2 ? 0.32 : stallStage === 1 ? 0.11 : 0;
    const boostShake = telemetry.boosterThrottle * 0.045;
    const shakeAmp = stallShake + boostShake;

    if (shakeAmp > 0.001) {
      const sx =
        Math.sin(this.time * 43.1) * 0.6 + Math.sin(this.time * 71.7) * 0.4;
      const sy =
        Math.cos(this.time * 39.3) * 0.6 + Math.sin(this.time * 63.9) * 0.4;
      const sz = Math.sin(this.time * 29.7) * 0.4;
      this.shakeOffset
        .set(0, 0, 0)
        .addScaledVector(telemetry.right, sx * shakeAmp)
        .addScaledVector(telemetry.up, sy * shakeAmp)
        .addScaledVector(telemetry.forward, sz * shakeAmp * 0.5);
    } else {
      this.shakeOffset.set(0, 0, 0);
    }

    if (telemetry.cameraMode === 'VISOR') {
      this.computeVisorTransform(telemetry, this.targetPos, this.targetLook);

      // Anchored rigidly to rider seat with visceral buffet
      this.currentPos.copy(this.targetPos).addScaledVector(this.shakeOffset, 0.35);
      this.currentLook.copy(this.targetLook).addScaledVector(this.shakeOffset, 0.8);
      this.smoothedUp.copy(telemetry.up);

      const targetFov = lerp(BASE_VISOR_FOV, MAX_VISOR_FOV, clamp(speedNorm + boostKick * 0.5, 0, 1));
      this.currentFov = lerp(this.currentFov, targetFov, 1 - Math.exp(-6 * safeDt));

      this.camera.position.copy(this.currentPos);
      this.camera.up.copy(this.smoothedUp);
      this.camera.lookAt(this.currentLook);
      this.applyFov(this.currentFov);
      return;
    }

    // --- 3D Third-Person Chase Camera ---
    this.computeChaseTarget(telemetry, this.targetPos, this.targetLook);

    // Critically-damped spring tracking for weighty, fluid chase feel
    const stiffness = 62;
    const damping = 15.8;
    this.displacement.subVectors(this.targetPos, this.currentPos);
    this.currentVel.addScaledVector(this.displacement, stiffness * safeDt);
    this.currentVel.multiplyScalar(Math.exp(-damping * safeDt));
    this.currentPos.addScaledVector(this.currentVel, safeDt);

    // Smooth look target
    const lookAlpha = 1 - Math.exp(-14 * safeDt);
    this.currentLook.lerp(this.targetLook, lookAlpha);

    // Roll / bank lag: blend gently toward world up in level flight, follow dragon dorsal up in steep maneuvers
    const uprightness = clamp(telemetry.up.dot(WORLD_UP), 0, 1);
    const horizonBlend = 0.25 * uprightness;
    this.desiredUp
      .copy(telemetry.up)
      .lerp(WORLD_UP, horizonBlend)
      .normalize();
    const upLagAlpha = 1 - Math.exp(-5.5 * safeDt);
    this.smoothedUp.lerp(this.desiredUp, upLagAlpha).normalize();

    // Speed-reactive FOV: 68° cruise -> 88° afterburner / high-speed dive
    const fovFactor = clamp(speedNorm * 0.8 + boostKick, 0, 1);
    const targetFov = lerp(BASE_CHASE_FOV, MAX_CHASE_FOV, fovFactor);
    this.currentFov = lerp(this.currentFov, targetFov, 1 - Math.exp(-5.5 * safeDt));

    this.camera.position.copy(this.currentPos).add(this.shakeOffset);
    this.camera.up.copy(this.smoothedUp);
    this.camera.lookAt(
      this.currentLook.x + this.shakeOffset.x * 0.45,
      this.currentLook.y + this.shakeOffset.y * 0.45,
      this.currentLook.z + this.shakeOffset.z * 0.45,
    );
    this.applyFov(this.currentFov);
  }

  private computeChaseTarget(
    t: FlightTelemetry,
    outPos: THREE.Vector3,
    outLook: THREE.Vector3,
  ): void {
    // Pull back slightly on afterburner boost; drift slightly wider/lower during high-AoA flare
    const flareDrift = clamp(t.wingFlare + Math.max(0, (Math.abs(t.aoaDeg) - 10) / 22), 0, 1);
    const backDist = 15.2 + t.boosterThrottle * 2.6 - flareDrift * 1.4;
    const upHeight = 4.6 - flareDrift * 0.75;

    outPos
      .copy(t.position)
      .addScaledVector(t.forward, -backDist)
      .addScaledVector(t.up, upHeight);

    // High-AoA flare drift: shift camera slightly opposite velocity vector so flight path stays clear
    const speedSq = t.velocity.lengthSq();
    if (speedSq > 25 && flareDrift > 0.05) {
      this.velDir.copy(t.velocity).normalize();
      outPos.addScaledVector(this.velDir, -flareDrift * 2.2);
    }

    // Look ahead along nose + slight blend toward flight path vector
    outLook
      .copy(t.position)
      .addScaledVector(t.forward, 18)
      .addScaledVector(t.up, 1.9);

    if (speedSq > 25 && flareDrift > 0.05) {
      outLook.addScaledVector(this.velDir, flareDrift * 6.5);
    }
  }

  private computeVisorTransform(
    t: FlightTelemetry,
    outPos: THREE.Vector3,
    outLook: THREE.Vector3,
  ): void {
    // Anchored to rider seat behind dragon's neck & armored head plate with clear forward sightline
    outPos
      .copy(t.position)
      .addScaledVector(t.up, 2.75)
      .addScaledVector(t.forward, 0.85);

    outLook
      .copy(outPos)
      .addScaledVector(t.forward, 80)
      .addScaledVector(t.up, -1.2);
  }

  private applyFov(fov: number): void {
    if (Math.abs(this.camera.fov - fov) > 0.01) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
  }
}
