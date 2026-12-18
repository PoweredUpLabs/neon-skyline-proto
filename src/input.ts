import type { BoosterKitId, ControlInput } from './types';

const GAMEPAD_DEADZONE = 0.12;
const MOUSE_SENSITIVITY = 0.0045;
const MOUSE_DECAY_RATE = 4.5;

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

function applyDeadzone(value: number, deadzone: number): number {
  const abs = Math.abs(value);
  if (abs <= deadzone) return 0;
  const scaled = (abs - deadzone) / (1 - deadzone);
  return Math.sign(value) * clamp(scaled, 0, 1);
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

/**
 * Unified Keyboard + Mouse + Gamepad/HOTAS input controller.
 * Edge-triggered hotkeys are queued on DOM events and consumed once per fixed-step poll().
 */
export class InputController {
  private readonly targetElement: HTMLElement;
  private readonly keysDown = new Set<string>();

  // Virtual mouse stick deflection in [-1, 1]
  private mousePitch = 0;
  private mouseRoll = 0;
  private mouseDragging = false;

  // Queued one-shot actions consumed on poll()
  private pendingFlapPress = false;
  private pendingToggleCamera = false;
  private pendingToggleFlightMode = false;
  private pendingToggleCircuit = false;
  private pendingCycleZoneWarp = false;
  private pendingBoosterKit: BoosterKitId | null = null;
  private pendingReset = false;
  private pendingToggleTuningPanel = false;

  // Previous gamepad button states for edge detection
  private prevPadButtons: boolean[] = [];

  constructor(targetElement: HTMLElement) {
    this.targetElement = targetElement;
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    this.targetElement.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mouseup', this.onMouseUp);
    window.addEventListener('mousemove', this.onMouseMove);
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    this.targetElement.removeEventListener('mousedown', this.onMouseDown);
    window.removeEventListener('mouseup', this.onMouseUp);
    window.removeEventListener('mousemove', this.onMouseMove);
  }

  public requestPointerLock(): void {
    if (document.pointerLockElement !== this.targetElement) {
      this.targetElement.requestPointerLock?.();
    }
  }

  public poll(dt: number): ControlInput {
    // --- Keyboard axes ---
    const kbPitch =
      (this.isDown('KeyS') || this.isDown('ArrowDown') ? 1 : 0) -
      (this.isDown('KeyW') || this.isDown('ArrowUp') ? 1 : 0);
    const kbRoll =
      (this.isDown('KeyD') || this.isDown('ArrowRight') ? 1 : 0) -
      (this.isDown('KeyA') || this.isDown('ArrowLeft') ? 1 : 0);
    const kbYaw =
      (this.isDown('KeyE') ? 1 : 0) -
      (this.isDown('KeyQ') ? 1 : 0);

    const kbFlap = this.isDown('Space');
    const kbBoost = this.isDown('ShiftLeft') || this.isDown('ShiftRight');
    const kbSweep = this.isDown('KeyF');
    const kbFlare =
      this.isDown('ControlLeft') || this.isDown('ControlRight') || this.isDown('KeyX');

    // --- Gamepad / HOTAS polling ---
    let padPitch = 0;
    let padRoll = 0;
    let padYaw = 0;
    let padFlap = false;
    let padBoost = false;
    let padSweep = false;
    let padFlare = false;
    let padFlapJustPressed = false;
    let padToggleCamera = false;
    let padToggleMode = false;
    let padReset = false;
    let padToggleTuning = false;

    const pad = this.getActiveGamepad();
    if (pad) {
      padRoll = applyDeadzone(pad.axes[0] ?? 0, GAMEPAD_DEADZONE);
      padPitch = applyDeadzone(pad.axes[1] ?? 0, GAMEPAD_DEADZONE);

      // Axis 2 (twist rudder / right stick X) or analog triggers L2/R2
      const twistYaw = applyDeadzone(pad.axes[2] ?? 0, GAMEPAD_DEADZONE);
      const triggerYaw = (pad.buttons[7]?.value ?? 0) - (pad.buttons[6]?.value ?? 0);
      padYaw = Math.abs(twistYaw) > 0.01 ? twistYaw : applyDeadzone(triggerYaw, GAMEPAD_DEADZONE);

      const btn = (idx: number): boolean => Boolean(pad.buttons[idx]?.pressed);
      const justPressed = (idx: number): boolean => btn(idx) && !this.prevPadButtons[idx];

      padFlap = btn(0);
      padFlapJustPressed = justPressed(0);
      padBoost = btn(1) || (pad.buttons[7]?.value ?? 0) > 0.5;
      padSweep = btn(2);
      padFlare = btn(3) || (pad.buttons[6]?.value ?? 0) > 0.5;
      padToggleCamera = justPressed(4);
      padToggleMode = justPressed(5);
      padReset = justPressed(8);
      padToggleTuning = justPressed(9);

      this.prevPadButtons = pad.buttons.map((b) => b.pressed);
    } else if (this.prevPadButtons.length > 0) {
      this.prevPadButtons = [];
    }

    // Gentle mouse stick recentering when pointer-locked or idle
    if (!this.mouseDragging) {
      const decay = Math.exp(-MOUSE_DECAY_RATE * dt);
      this.mousePitch *= decay;
      this.mouseRoll *= decay;
      if (Math.abs(this.mousePitch) < 0.002) this.mousePitch = 0;
      if (Math.abs(this.mouseRoll) < 0.002) this.mouseRoll = 0;
    }

    const input: ControlInput = {
      pitch: clamp(kbPitch + this.mousePitch + padPitch, -1, 1),
      roll: clamp(kbRoll + this.mouseRoll + padRoll, -1, 1),
      yaw: clamp(kbYaw + padYaw, -1, 1),
      flap: kbFlap || padFlap,
      flapJustPressed: this.pendingFlapPress || padFlapJustPressed,
      boost: kbBoost || padBoost,
      sweep: kbSweep || padSweep,
      flare: kbFlare || padFlare,
      toggleCamera: this.pendingToggleCamera || padToggleCamera,
      toggleFlightMode: this.pendingToggleFlightMode || padToggleMode,
      toggleCircuit: this.pendingToggleCircuit,
      cycleZoneWarp: this.pendingCycleZoneWarp,
      selectBoosterKit: this.pendingBoosterKit,
      reset: this.pendingReset || padReset,
      toggleTuningPanel: this.pendingToggleTuningPanel || padToggleTuning,
    };

    // Consume one-shot flags
    this.pendingFlapPress = false;
    this.pendingToggleCamera = false;
    this.pendingToggleFlightMode = false;
    this.pendingToggleCircuit = false;
    this.pendingCycleZoneWarp = false;
    this.pendingBoosterKit = null;
    this.pendingReset = false;
    this.pendingToggleTuningPanel = false;

    return input;
  }

  private isDown(code: string): boolean {
    return this.keysDown.has(code);
  }

  private getActiveGamepad(): Gamepad | null {
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
      return null;
    }
    const pads = navigator.getGamepads();
    for (let i = 0; i < pads.length; i++) {
      const candidate = pads[i];
      if (candidate && candidate.connected) return candidate;
    }
    return null;
  }

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (isEditableTarget(e.target)) return;

    if (
      e.code === 'Space' ||
      e.code === 'ArrowUp' ||
      e.code === 'ArrowDown' ||
      e.code === 'ArrowLeft' ||
      e.code === 'ArrowRight'
    ) {
      e.preventDefault();
    }

    const isFirstPress = !this.keysDown.has(e.code) && !e.repeat;
    this.keysDown.add(e.code);

    if (!isFirstPress) return;

    switch (e.code) {
      case 'Space':
        this.pendingFlapPress = true;
        break;
      case 'KeyC':
        this.pendingToggleCamera = true;
        break;
      case 'KeyM':
        this.pendingToggleFlightMode = true;
        break;
      case 'KeyG':
        this.pendingToggleCircuit = true;
        break;
      case 'KeyT':
        this.pendingCycleZoneWarp = true;
        break;
      case 'Digit1':
        this.pendingBoosterKit = 0;
        break;
      case 'Digit2':
        this.pendingBoosterKit = 1;
        break;
      case 'Digit3':
        this.pendingBoosterKit = 2;
        break;
      case 'KeyR':
        this.pendingReset = true;
        break;
      case 'KeyH':
        this.pendingToggleTuningPanel = true;
        break;
      default:
        break;
    }
  };

  private readonly onKeyUp = (e: KeyboardEvent): void => {
    this.keysDown.delete(e.code);
  };

  private readonly onBlur = (): void => {
    this.keysDown.clear();
    this.mouseDragging = false;
    this.mousePitch = 0;
    this.mouseRoll = 0;
  };

  private readonly onMouseDown = (e: MouseEvent): void => {
    if (e.button !== 0) return;
    this.mouseDragging = true;
  };

  private readonly onMouseUp = (e: MouseEvent): void => {
    if (e.button !== 0) return;
    this.mouseDragging = false;
  };

  private readonly onMouseMove = (e: MouseEvent): void => {
    if (document.pointerLockElement === this.targetElement) {
      this.mouseRoll = clamp(this.mouseRoll + e.movementX * MOUSE_SENSITIVITY, -1, 1);
      this.mousePitch = clamp(this.mousePitch + e.movementY * MOUSE_SENSITIVITY, -1, 1);
    } else if (this.mouseDragging) {
      const w = Math.max(window.innerWidth, 1);
      const h = Math.max(window.innerHeight, 1);
      const nx = (e.clientX / w) * 2 - 1;
      const ny = (e.clientY / h) * 2 - 1;
      this.mouseRoll = applyDeadzone(nx, 0.05);
      this.mousePitch = applyDeadzone(ny, 0.05);
    }
  };
}
