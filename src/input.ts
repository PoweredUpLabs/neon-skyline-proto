import type { BoosterKitId, ControlInput } from './types';

const STORAGE_KEY = 'neon-skyline-controls-v1';
const DEFAULT_DEADZONE = 0.12;
const MOUSE_SENSITIVITY = 0.0045;
const MOUSE_DECAY_RATE = 4.5;

export type FlightAxisId = 'pitch' | 'roll' | 'yaw';

export type DigitalActionId =
  | 'flap'
  | 'boost'
  | 'sweep'
  | 'flare'
  | 'toggleCamera'
  | 'toggleFlightMode'
  | 'toggleCircuit'
  | 'cycleZoneWarp'
  | 'kit0'
  | 'kit1'
  | 'kit2'
  | 'reset'
  | 'toggleTuningPanel'
  | 'toggleAudioMute'
  | 'payloadDown'
  | 'payloadUp';

export type GamepadDigitalBinding =
  | { kind: 'button'; index: number }
  | { kind: 'axis'; index: number; direction: 1 | -1; threshold?: number };

export interface AxisBindingConfig {
  kbNeg: string | null;
  kbNegAlt?: string | null;
  kbPos: string | null;
  kbPosAlt?: string | null;
  gpAxis: number | null;
  gpInverted: boolean;
}

export interface ActionBindingConfig {
  kb: string | null;
  kbAlt?: string | null;
  gp: GamepadDigitalBinding | null;
  gpAlt?: GamepadDigitalBinding | null;
}

export interface ControlBindingsConfig {
  version: 1;
  deadzone: number;
  axes: Record<FlightAxisId, AxisBindingConfig>;
  actions: Record<DigitalActionId, ActionBindingConfig>;
}

export interface AxisDefinition {
  id: FlightAxisId;
  label: string;
  negLabel: string;
  posLabel: string;
}

export interface ActionDefinition {
  id: DigitalActionId;
  label: string;
  description: string;
}

export interface GamepadSnapshot {
  connected: boolean;
  id: string;
  mapping: string;
  axes: number[];
  activeButtons: number[];
}

export const AXIS_DEFINITIONS: readonly AxisDefinition[] = [
  { id: 'pitch', label: 'Pitch', negLabel: 'Nose Down', posLabel: 'Nose Up' },
  { id: 'roll', label: 'Roll / Bank', negLabel: 'Bank Left', posLabel: 'Bank Right' },
  { id: 'yaw', label: 'Yaw / Rudder', negLabel: 'Yaw Left', posLabel: 'Yaw Right' },
];

export const ACTION_DEFINITIONS: readonly ActionDefinition[] = [
  { id: 'flap', label: 'Wing Flap / Hover', description: 'Vertical elevation & post-stall hover' },
  { id: 'boost', label: 'Saddle Boosters', description: 'Forward thrust (Kits 1 & 2)' },
  { id: 'sweep', label: 'Wing Sweep', description: 'Low-drag dive tuck & cooling' },
  { id: 'flare', label: 'Wing Flare', description: 'High-drag aerodynamic air-brake' },
  { id: 'toggleCamera', label: 'Camera View', description: 'Toggle 3D Chase / Visor Cockpit' },
  { id: 'toggleFlightMode', label: 'Flight Mode', description: 'Toggle SIM / ARCADE handling' },
  { id: 'toggleCircuit', label: 'Canyon Run', description: 'Toggle multi-biome ring circuit' },
  { id: 'cycleZoneWarp', label: 'Zone Warp', description: 'Warp City / Canyon / Mountain' },
  { id: 'kit0', label: 'Kit 0: Organic', description: 'Pure organic dragon (pods hidden)' },
  { id: 'kit1', label: 'Kit 1: Stock', description: 'Stock saddle boosters (TWR 0.65)' },
  { id: 'kit2', label: 'Kit 2: Overclocked', description: 'Overclocked boosters (TWR 1.25)' },
  { id: 'reset', label: 'Reset Rooftop', description: 'Respawn on starting rooftop pad' },
  { id: 'toggleTuningPanel', label: 'Tuning Panel', description: 'Show/hide Scale-Bus tuning panel' },
  { id: 'toggleAudioMute', label: 'Audio Mute', description: 'Mute/unmute procedural sound' },
  { id: 'payloadDown', label: 'Payload -50 kg', description: 'Decrease payload mass' },
  { id: 'payloadUp', label: 'Payload +50 kg', description: 'Increase payload mass' },
];

const ALL_ACTION_IDS: readonly DigitalActionId[] = ACTION_DEFINITIONS.map((d) => d.id);
const ALL_AXIS_IDS: readonly FlightAxisId[] = AXIS_DEFINITIONS.map((d) => d.id);

const XBOX_BUTTON_NAMES: Record<number, string> = {
  0: 'A',
  1: 'B',
  2: 'X',
  3: 'Y',
  4: 'LB',
  5: 'RB',
  6: 'LT',
  7: 'RT',
  8: 'View',
  9: 'Menu',
  10: 'L3',
  11: 'R3',
  12: 'D-Up',
  13: 'D-Down',
  14: 'D-Left',
  15: 'D-Right',
  16: 'Xbox',
};

const AXIS_NAMES: Record<number, string> = {
  0: 'L-Stick X',
  1: 'L-Stick Y',
  2: 'R-Stick X',
  3: 'R-Stick Y',
};

const KEY_CODE_NAMES: Record<string, string> = {
  Space: 'SPACE',
  ShiftLeft: 'L-SHIFT',
  ShiftRight: 'R-SHIFT',
  ControlLeft: 'L-CTRL',
  ControlRight: 'R-CTRL',
  AltLeft: 'L-ALT',
  AltRight: 'R-ALT',
  ArrowUp: 'UP',
  ArrowDown: 'DOWN',
  ArrowLeft: 'LEFT',
  ArrowRight: 'RIGHT',
  BracketLeft: '[',
  BracketRight: ']',
  Minus: '-',
  Equal: '=',
  Comma: ',',
  Period: '.',
  Slash: '/',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Backquote: '`',
  Enter: 'ENTER',
  Tab: 'TAB',
  Backspace: 'BKSP',
};

export function formatKeyCode(code: string | null | undefined): string {
  if (!code) return '—';
  if (KEY_CODE_NAMES[code]) return KEY_CODE_NAMES[code];
  if (code.startsWith('Key') && code.length === 4) return code.slice(3);
  if (code.startsWith('Digit') && code.length === 6) return code.slice(5);
  if (code.startsWith('Numpad')) return `NUM ${code.slice(6)}`;
  return code.toUpperCase();
}

export function formatGamepadBinding(binding: GamepadDigitalBinding | null | undefined): string {
  if (!binding) return '—';
  if (binding.kind === 'button') {
    return XBOX_BUTTON_NAMES[binding.index] ?? `Btn ${binding.index}`;
  }
  const axisShort = AXIS_NAMES[binding.index] ?? `Ax${binding.index}`;
  return `${axisShort}${binding.direction > 0 ? '+' : '-'}`;
}

export function formatGamepadAxis(axisIndex: number | null | undefined): string {
  if (axisIndex === null || axisIndex === undefined) return '—';
  const name = AXIS_NAMES[axisIndex];
  return name ? `${name} (Ax${axisIndex})` : `Axis ${axisIndex}`;
}

export function createDefaultBindings(): ControlBindingsConfig {
  return {
    version: 1,
    deadzone: DEFAULT_DEADZONE,
    axes: {
      pitch: {
        kbNeg: 'KeyW',
        kbNegAlt: 'ArrowUp',
        kbPos: 'KeyS',
        kbPosAlt: 'ArrowDown',
        gpAxis: 1,
        gpInverted: false,
      },
      roll: {
        kbNeg: 'KeyA',
        kbNegAlt: 'ArrowLeft',
        kbPos: 'KeyD',
        kbPosAlt: 'ArrowRight',
        gpAxis: 0,
        gpInverted: false,
      },
      yaw: {
        kbNeg: 'KeyQ',
        kbNegAlt: null,
        kbPos: 'KeyE',
        kbPosAlt: null,
        gpAxis: 2,
        gpInverted: false,
      },
    },
    actions: {
      flap: {
        kb: 'Space',
        kbAlt: null,
        gp: { kind: 'button', index: 5 }, // RB primary
        gpAlt: { kind: 'button', index: 0 }, // A secondary
      },
      boost: {
        kb: 'ShiftLeft',
        kbAlt: 'ShiftRight',
        gp: { kind: 'button', index: 7 }, // RT primary
        gpAlt: { kind: 'button', index: 1 }, // B secondary
      },
      sweep: {
        kb: 'KeyF',
        kbAlt: null,
        gp: { kind: 'button', index: 2 }, // X
        gpAlt: null,
      },
      flare: {
        kb: 'ControlLeft',
        kbAlt: 'KeyX',
        gp: { kind: 'button', index: 6 }, // LT primary
        gpAlt: { kind: 'button', index: 3 }, // Y secondary
      },
      toggleCamera: {
        kb: 'KeyC',
        kbAlt: null,
        gp: { kind: 'button', index: 4 }, // LB
        gpAlt: null,
      },
      toggleFlightMode: {
        kb: 'KeyM',
        kbAlt: null,
        gp: { kind: 'button', index: 11 }, // R3
        gpAlt: null,
      },
      toggleCircuit: {
        kb: 'KeyG',
        kbAlt: null,
        gp: { kind: 'button', index: 10 }, // L3
        gpAlt: null,
      },
      cycleZoneWarp: {
        kb: 'KeyT',
        kbAlt: null,
        gp: { kind: 'button', index: 13 }, // D-Pad Down
        gpAlt: null,
      },
      kit0: {
        kb: 'Digit1',
        kbAlt: null,
        gp: { kind: 'button', index: 14 }, // D-Pad Left
        gpAlt: null,
      },
      kit1: {
        kb: 'Digit2',
        kbAlt: null,
        gp: { kind: 'button', index: 12 }, // D-Pad Up
        gpAlt: null,
      },
      kit2: {
        kb: 'Digit3',
        kbAlt: null,
        gp: { kind: 'button', index: 15 }, // D-Pad Right
        gpAlt: null,
      },
      reset: {
        kb: 'KeyR',
        kbAlt: null,
        gp: { kind: 'button', index: 8 }, // View / Back
        gpAlt: null,
      },
      toggleTuningPanel: {
        kb: 'KeyH',
        kbAlt: null,
        gp: { kind: 'button', index: 9 }, // Menu / Start
        gpAlt: null,
      },
      toggleAudioMute: {
        kb: 'KeyN',
        kbAlt: null,
        gp: null,
        gpAlt: null,
      },
      payloadDown: {
        kb: 'BracketLeft',
        kbAlt: 'Minus',
        gp: null,
        gpAlt: null,
      },
      payloadUp: {
        kb: 'BracketRight',
        kbAlt: 'Equal',
        gp: null,
        gpAlt: null,
      },
    },
  };
}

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

function cloneGamepadBinding(
  b: GamepadDigitalBinding | null | undefined,
): GamepadDigitalBinding | null {
  if (!b) return null;
  if (b.kind === 'button') {
    return { kind: 'button', index: b.index };
  }
  return {
    kind: 'axis',
    index: b.index,
    direction: b.direction,
    ...(b.threshold !== undefined ? { threshold: b.threshold } : {}),
  };
}

function cloneBindings(cfg: ControlBindingsConfig): ControlBindingsConfig {
  const axes = {} as Record<FlightAxisId, AxisBindingConfig>;
  for (const id of ALL_AXIS_IDS) {
    axes[id] = { ...cfg.axes[id] };
  }
  const actions = {} as Record<DigitalActionId, ActionBindingConfig>;
  for (const id of ALL_ACTION_IDS) {
    const a = cfg.actions[id];
    actions[id] = {
      kb: a.kb,
      kbAlt: a.kbAlt ?? null,
      gp: cloneGamepadBinding(a.gp),
      gpAlt: cloneGamepadBinding(a.gpAlt),
    };
  }
  return {
    version: 1,
    deadzone: cfg.deadzone,
    axes,
    actions,
  };
}

function isValidKeyVal(v: unknown): v is string | null {
  return v === null || typeof v === 'string';
}

function isValidGamepadBinding(v: unknown): v is GamepadDigitalBinding | null {
  if (v === null) return true;
  if (typeof v !== 'object' || v === null) return false;
  const obj = v as Record<string, unknown>;
  if (obj.kind === 'button') {
    return typeof obj.index === 'number' && Number.isInteger(obj.index) && obj.index >= 0;
  }
  if (obj.kind === 'axis') {
    return (
      typeof obj.index === 'number' &&
      Number.isInteger(obj.index) &&
      obj.index >= 0 &&
      (obj.direction === 1 || obj.direction === -1)
    );
  }
  return false;
}

function loadBindingsFromStorage(): ControlBindingsConfig {
  const defaults = createDefaultBindings();
  try {
    if (typeof window === 'undefined' || !window.localStorage) return defaults;
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<ControlBindingsConfig>;
    if (!parsed || typeof parsed !== 'object' || parsed.version !== 1) return defaults;

    if (typeof parsed.deadzone === 'number' && Number.isFinite(parsed.deadzone)) {
      defaults.deadzone = clamp(parsed.deadzone, 0.02, 0.35);
    }

    if (parsed.axes && typeof parsed.axes === 'object') {
      for (const id of ALL_AXIS_IDS) {
        const storedAxis = parsed.axes[id];
        if (!storedAxis || typeof storedAxis !== 'object') continue;
        const target = defaults.axes[id];
        if ('kbNeg' in storedAxis && isValidKeyVal(storedAxis.kbNeg)) target.kbNeg = storedAxis.kbNeg;
        if ('kbNegAlt' in storedAxis && isValidKeyVal(storedAxis.kbNegAlt)) {
          target.kbNegAlt = storedAxis.kbNegAlt;
        }
        if ('kbPos' in storedAxis && isValidKeyVal(storedAxis.kbPos)) target.kbPos = storedAxis.kbPos;
        if ('kbPosAlt' in storedAxis && isValidKeyVal(storedAxis.kbPosAlt)) {
          target.kbPosAlt = storedAxis.kbPosAlt;
        }
        if (
          'gpAxis' in storedAxis &&
          (storedAxis.gpAxis === null ||
            (typeof storedAxis.gpAxis === 'number' &&
              Number.isInteger(storedAxis.gpAxis) &&
              storedAxis.gpAxis >= 0))
        ) {
          target.gpAxis = storedAxis.gpAxis;
        }
        if (typeof storedAxis.gpInverted === 'boolean') {
          target.gpInverted = storedAxis.gpInverted;
        }
      }
    }

    if (parsed.actions && typeof parsed.actions === 'object') {
      for (const id of ALL_ACTION_IDS) {
        const storedAct = parsed.actions[id];
        if (!storedAct || typeof storedAct !== 'object') continue;
        const target = defaults.actions[id];
        if ('kb' in storedAct && isValidKeyVal(storedAct.kb)) target.kb = storedAct.kb;
        if ('kbAlt' in storedAct && isValidKeyVal(storedAct.kbAlt)) target.kbAlt = storedAct.kbAlt;
        if ('gp' in storedAct && isValidGamepadBinding(storedAct.gp)) {
          target.gp = cloneGamepadBinding(storedAct.gp);
        }
        if ('gpAlt' in storedAct && isValidGamepadBinding(storedAct.gpAlt)) {
          target.gpAlt = cloneGamepadBinding(storedAct.gpAlt);
        }
      }
    }

    return defaults;
  } catch {
    return defaults;
  }
}

function saveBindingsToStorage(cfg: ControlBindingsConfig): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
    }
  } catch {
    // Ignore storage quota or private-browsing errors cleanly
  }
}

/**
 * Unified customizable Keyboard + Mouse + Gamepad/HOTAS input controller.
 * Edge-triggered actions are queued on DOM events and edge-detected for gamepad buttons/axes.
 */
export class InputController {
  private readonly targetElement: HTMLElement;
  private readonly keysDown = new Set<string>();
  private readonly pendingActions = new Set<DigitalActionId>();
  private readonly prevGamepadActionDown: Record<DigitalActionId, boolean>;

  private bindings: ControlBindingsConfig;
  private suspended = false;

  // Virtual mouse stick deflection in [-1, 1]
  private mousePitch = 0;
  private mouseRoll = 0;
  private mouseDragging = false;

  constructor(targetElement: HTMLElement) {
    this.targetElement = targetElement;
    this.bindings = loadBindingsFromStorage();
    this.prevGamepadActionDown = {} as Record<DigitalActionId, boolean>;
    for (const id of ALL_ACTION_IDS) {
      this.prevGamepadActionDown[id] = false;
    }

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

  public getBindings(): ControlBindingsConfig {
    return cloneBindings(this.bindings);
  }

  public setAxisBinding(axis: FlightAxisId, patch: Partial<AxisBindingConfig>): void {
    this.bindings.axes[axis] = {
      ...this.bindings.axes[axis],
      ...patch,
    };
    saveBindingsToStorage(this.bindings);
  }

  public setActionBinding(action: DigitalActionId, patch: Partial<ActionBindingConfig>): void {
    const current = this.bindings.actions[action];
    this.bindings.actions[action] = {
      kb: 'kb' in patch ? (patch.kb ?? null) : current.kb,
      kbAlt: 'kbAlt' in patch ? (patch.kbAlt ?? null) : (current.kbAlt ?? null),
      gp: 'gp' in patch ? cloneGamepadBinding(patch.gp) : cloneGamepadBinding(current.gp),
      gpAlt:
        'gpAlt' in patch ? cloneGamepadBinding(patch.gpAlt) : cloneGamepadBinding(current.gpAlt),
    };
    saveBindingsToStorage(this.bindings);
  }

  public setDeadzone(deadzone: number): void {
    this.bindings.deadzone = clamp(deadzone, 0.02, 0.35);
    saveBindingsToStorage(this.bindings);
  }

  public resetBindingsToDefault(): void {
    this.bindings = createDefaultBindings();
    saveBindingsToStorage(this.bindings);
  }

  public setSuspended(suspended: boolean): void {
    this.suspended = suspended;
    if (suspended) {
      this.keysDown.clear();
      this.pendingActions.clear();
      this.mouseDragging = false;
      this.mousePitch = 0;
      this.mouseRoll = 0;
      for (const id of ALL_ACTION_IDS) {
        this.prevGamepadActionDown[id] = false;
      }
    }
  }

  public getGamepadSnapshot(): GamepadSnapshot {
    const pad = this.getActiveGamepad();
    if (!pad) {
      return {
        connected: false,
        id: '',
        mapping: '',
        axes: [],
        activeButtons: [],
      };
    }
    const activeButtons: number[] = [];
    for (let i = 0; i < pad.buttons.length; i++) {
      const b = pad.buttons[i];
      if (b && (b.pressed || b.value > 0.25)) {
        activeButtons.push(i);
      }
    }
    return {
      connected: true,
      id: pad.id,
      mapping: pad.mapping,
      axes: pad.axes.map((v) => (Number.isFinite(v) ? v : 0)),
      activeButtons,
    };
  }

  public poll(dt: number): ControlInput {
    if (this.suspended) {
      this.pendingActions.clear();
      return {
        pitch: 0,
        roll: 0,
        yaw: 0,
        flap: false,
        flapJustPressed: false,
        boost: false,
        sweep: false,
        flare: false,
        toggleCamera: false,
        toggleFlightMode: false,
        toggleCircuit: false,
        cycleZoneWarp: false,
        selectBoosterKit: null,
        reset: false,
        toggleTuningPanel: false,
        toggleAudioMute: false,
        payloadDelta: 0,
      };
    }

    const pad = this.getActiveGamepad();
    const deadzone = this.bindings.deadzone;

    // --- Keyboard + Gamepad analog flight axes ---
    const sampleKbAxis = (axisId: FlightAxisId): number => {
      const cfg = this.bindings.axes[axisId];
      const pos = this.isCodeActive(cfg.kbPos) || this.isCodeActive(cfg.kbPosAlt) ? 1 : 0;
      const neg = this.isCodeActive(cfg.kbNeg) || this.isCodeActive(cfg.kbNegAlt) ? 1 : 0;
      return pos - neg;
    };

    const sampleGpAxis = (axisId: FlightAxisId): number => {
      if (!pad) return 0;
      const cfg = this.bindings.axes[axisId];
      if (cfg.gpAxis === null) return 0;
      const raw = pad.axes[cfg.gpAxis] ?? 0;
      const val = applyDeadzone(raw, deadzone);
      return cfg.gpInverted ? -val : val;
    };

    // --- Digital action evaluation (hold + edge-triggered across Keyboard & Gamepad) ---
    const heldAction = {} as Record<DigitalActionId, boolean>;
    const edgeAction = {} as Record<DigitalActionId, boolean>;

    for (const id of ALL_ACTION_IDS) {
      const cfg = this.bindings.actions[id];
      const kbDown = this.isCodeActive(cfg.kb) || this.isCodeActive(cfg.kbAlt);
      const gpDown =
        pad !== null &&
        (this.isGamepadBindingActive(pad, cfg.gp) || this.isGamepadBindingActive(pad, cfg.gpAlt));
      const gpJust = gpDown && !this.prevGamepadActionDown[id];
      this.prevGamepadActionDown[id] = gpDown;

      heldAction[id] = kbDown || gpDown;
      edgeAction[id] = this.pendingActions.has(id) || gpJust;
    }

    // Gentle mouse stick recentering when pointer-locked or idle
    if (!this.mouseDragging) {
      const decay = Math.exp(-MOUSE_DECAY_RATE * dt);
      this.mousePitch *= decay;
      this.mouseRoll *= decay;
      if (Math.abs(this.mousePitch) < 0.002) this.mousePitch = 0;
      if (Math.abs(this.mouseRoll) < 0.002) this.mouseRoll = 0;
    }

    let selectBoosterKit: BoosterKitId | null = null;
    if (edgeAction.kit0) selectBoosterKit = 0;
    else if (edgeAction.kit1) selectBoosterKit = 1;
    else if (edgeAction.kit2) selectBoosterKit = 2;

    const pDown = edgeAction.payloadDown;
    const pUp = edgeAction.payloadUp;
    const payloadDelta: -1 | 0 | 1 = pDown && !pUp ? -1 : pUp && !pDown ? 1 : 0;

    const input: ControlInput = {
      pitch: clamp(sampleKbAxis('pitch') + this.mousePitch + sampleGpAxis('pitch'), -1, 1),
      roll: clamp(sampleKbAxis('roll') + this.mouseRoll + sampleGpAxis('roll'), -1, 1),
      yaw: clamp(sampleKbAxis('yaw') + sampleGpAxis('yaw'), -1, 1),
      flap: heldAction.flap,
      flapJustPressed: edgeAction.flap,
      boost: heldAction.boost,
      sweep: heldAction.sweep,
      flare: heldAction.flare,
      toggleCamera: edgeAction.toggleCamera,
      toggleFlightMode: edgeAction.toggleFlightMode,
      toggleCircuit: edgeAction.toggleCircuit,
      cycleZoneWarp: edgeAction.cycleZoneWarp,
      selectBoosterKit,
      reset: edgeAction.reset,
      toggleTuningPanel: edgeAction.toggleTuningPanel,
      toggleAudioMute: edgeAction.toggleAudioMute,
      payloadDelta,
    };

    this.pendingActions.clear();
    return input;
  }

  private isCodeActive(code: string | null | undefined): boolean {
    return typeof code === 'string' && code.length > 0 && this.keysDown.has(code);
  }

  private isGamepadBindingActive(
    pad: Gamepad,
    binding: GamepadDigitalBinding | null | undefined,
  ): boolean {
    if (!binding) return false;
    if (binding.kind === 'button') {
      const btn = pad.buttons[binding.index];
      if (!btn) return false;
      return Boolean(btn.pressed) || btn.value > 0.25;
    }
    const val = pad.axes[binding.index] ?? 0;
    const threshold = binding.threshold ?? 0.5;
    return val * binding.direction > threshold;
  }

  private getActiveGamepad(): Gamepad | null {
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
      return null;
    }
    const pads = navigator.getGamepads();
    let fallback: Gamepad | null = null;
    for (let i = 0; i < pads.length; i++) {
      const candidate = pads[i];
      if (!candidate || !candidate.connected) continue;
      if (candidate.mapping === 'standard') return candidate;
      if (!fallback) fallback = candidate;
    }
    return fallback;
  }

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (this.suspended || isEditableTarget(e.target)) return;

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

    for (const id of ALL_ACTION_IDS) {
      const cfg = this.bindings.actions[id];
      if (cfg.kb === e.code || cfg.kbAlt === e.code) {
        this.pendingActions.add(id);
      }
    }
  };

  private readonly onKeyUp = (e: KeyboardEvent): void => {
    this.keysDown.delete(e.code);
  };

  private readonly onBlur = (): void => {
    this.keysDown.clear();
    this.pendingActions.clear();
    this.mouseDragging = false;
    this.mousePitch = 0;
    this.mouseRoll = 0;
  };

  private readonly onMouseDown = (e: MouseEvent): void => {
    if (this.suspended || e.button !== 0) return;
    this.mouseDragging = true;
  };

  private readonly onMouseUp = (e: MouseEvent): void => {
    if (e.button !== 0) return;
    this.mouseDragging = false;
  };

  private readonly onMouseMove = (e: MouseEvent): void => {
    if (this.suspended) return;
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
