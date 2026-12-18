import {
  ACTION_DEFINITIONS,
  AXIS_DEFINITIONS,
  type DigitalActionId,
  type FlightAxisId,
  formatGamepadAxis,
  formatGamepadBinding,
  formatKeyCode,
  type GamepadDigitalBinding,
  InputController,
} from './input';

type CaptureTarget =
  | { kind: 'axis-kb'; axis: FlightAxisId; polarity: 'neg' | 'pos' }
  | { kind: 'axis-gp'; axis: FlightAxisId }
  | { kind: 'action-kb'; action: DigitalActionId }
  | { kind: 'action-gp'; action: DigitalActionId };

const CYAN = '#38e8ff';
const AMBER = '#fbbf24';
const MAGENTA = '#ff4dff';
const GREEN = '#34d399';
const CRIMSON = '#ff5c7a';

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

/**
 * In-app Scale-Bus side-by-side Keyboard vs Gamepad / Joystick Controls Remapper UI.
 * Persists custom bindings via InputController (localStorage) and supports live capture.
 */
export class ControlsRemapUi {
  private readonly input: InputController;
  private readonly triggerBtn: HTMLButtonElement;
  private readonly backdropEl: HTMLDivElement;
  private readonly modalEl: HTMLDivElement;
  private readonly padBadgeEl: HTMLSpanElement;
  private readonly deadzoneSlider: HTMLInputElement;
  private readonly deadzoneValueEl: HTMLSpanElement;
  private readonly liveMonitorEl: HTMLDivElement;
  private readonly captureHintEl: HTMLDivElement;
  private readonly axesTbody: HTMLTableSectionElement;
  private readonly actionsTbody: HTMLTableSectionElement;

  private openState = false;
  private capture: CaptureTarget | null = null;
  private baselineAxes: number[] = [];
  private baselineButtons = new Set<number>();
  private rafId: number | null = null;

  constructor(input: InputController, triggerHost?: HTMLElement) {
    this.input = input;

    // Trigger badge button
    this.triggerBtn = document.createElement('button');
    this.triggerBtn.id = 'controls-toggle-btn';
    this.triggerBtn.type = 'button';
    this.triggerBtn.title = 'Customize Keyboard & Gamepad / Joystick Controls [K]';
    Object.assign(this.triggerBtn.style, {
      padding: '4px 9px',
      font: '600 11px/1.2 ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
      letterSpacing: '0.06em',
      color: CYAN,
      background: 'rgba(7,12,24,0.78)',
      border: '1px solid rgba(56,232,255,0.45)',
      borderRadius: '3px',
      cursor: 'pointer',
      userSelect: 'none',
    });
    if (!triggerHost) {
      Object.assign(this.triggerBtn.style, {
        position: 'fixed',
        right: '148px',
        bottom: '12px',
        zIndex: '20',
      });
    }
    this.triggerBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggle();
    });
    (triggerHost ?? document.body).appendChild(this.triggerBtn);

    // Backdrop + Modal container
    this.backdropEl = document.createElement('div');
    this.backdropEl.id = 'controls-modal';
    Object.assign(this.backdropEl.style, {
      position: 'fixed',
      inset: '0',
      zIndex: '30',
      display: 'none',
      alignItems: 'center',
      justifyContent: 'center',
      background: 'rgba(2, 6, 14, 0.72)',
      backdropFilter: 'blur(5px)',
      pointerEvents: 'auto',
      userSelect: 'none',
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
    });
    this.backdropEl.addEventListener('mousedown', (e) => {
      e.stopPropagation();
      if (e.target === this.backdropEl) {
        if (this.capture) {
          this.cancelCapture();
        } else {
          this.close();
        }
      }
    });

    this.modalEl = document.createElement('div');
    Object.assign(this.modalEl.style, {
      width: 'min(780px, calc(100vw - 24px))',
      maxHeight: '86vh',
      display: 'flex',
      flexDirection: 'column',
      background: 'rgba(6, 11, 22, 0.96)',
      border: '1px solid rgba(56, 232, 255, 0.55)',
      borderRadius: '8px',
      boxShadow: '0 0 32px rgba(56, 232, 255, 0.2)',
      color: '#d8f6ff',
      fontSize: '11px',
      overflow: 'hidden',
    });
    this.modalEl.addEventListener('mousedown', (e) => e.stopPropagation());
    this.backdropEl.appendChild(this.modalEl);

    // Header bar
    const header = document.createElement('div');
    Object.assign(header.style, {
      display: 'flex',
      flexWrap: 'wrap',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: '8px',
      padding: '12px 16px',
      borderBottom: '1px solid rgba(56, 232, 255, 0.25)',
      background: 'rgba(10, 18, 34, 0.9)',
    });

    const titleGroup = document.createElement('div');
    Object.assign(titleGroup.style, {
      display: 'flex',
      flexDirection: 'column',
      gap: '3px',
    });
    const titleEl = document.createElement('div');
    titleEl.textContent = 'CONTROLS // KEYBOARD vs GAMEPAD REMAP';
    Object.assign(titleEl.style, {
      color: CYAN,
      fontSize: '13px',
      fontWeight: '700',
      letterSpacing: '0.08em',
    });
    this.padBadgeEl = document.createElement('span');
    Object.assign(this.padBadgeEl.style, {
      fontSize: '10px',
      color: 'rgba(216, 246, 255, 0.72)',
    });
    titleGroup.appendChild(titleEl);
    titleGroup.appendChild(this.padBadgeEl);

    const headerActions = document.createElement('div');
    Object.assign(headerActions.style, {
      display: 'flex',
      alignItems: 'center',
      gap: '8px',
    });
    const resetBtn = this.makeButton('RESET DEFAULTS', () => {
      this.cancelCapture();
      this.input.resetBindingsToDefault();
      this.renderBindings();
    });
    resetBtn.id = 'controls-reset-btn';
    Object.assign(resetBtn.style, {
      borderColor: 'rgba(251, 191, 36, 0.5)',
      color: AMBER,
    });
    const closeBtn = this.makeButton('✕ CLOSE [ESC]', () => this.close());
    closeBtn.id = 'controls-close-btn';
    headerActions.appendChild(resetBtn);
    headerActions.appendChild(closeBtn);
    header.appendChild(titleGroup);
    header.appendChild(headerActions);
    this.modalEl.appendChild(header);

    // Gamepad Deadzone + Live Monitor strip
    const monitorStrip = document.createElement('div');
    Object.assign(monitorStrip.style, {
      display: 'flex',
      flexWrap: 'wrap',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: '12px',
      padding: '8px 16px',
      borderBottom: '1px solid rgba(56, 232, 255, 0.18)',
      background: 'rgba(8, 15, 28, 0.72)',
    });

    const dzWrap = document.createElement('div');
    Object.assign(dzWrap.style, {
      display: 'flex',
      alignItems: 'center',
      gap: '8px',
    });
    const dzLabel = document.createElement('span');
    dzLabel.textContent = 'STICK DEADZONE';
    dzLabel.style.color = 'rgba(216, 246, 255, 0.85)';
    this.deadzoneSlider = document.createElement('input');
    this.deadzoneSlider.type = 'range';
    this.deadzoneSlider.min = '0.02';
    this.deadzoneSlider.max = '0.35';
    this.deadzoneSlider.step = '0.01';
    this.deadzoneSlider.value = String(this.input.getBindings().deadzone);
    Object.assign(this.deadzoneSlider.style, {
      width: '120px',
      accentColor: CYAN,
      cursor: 'pointer',
    });
    this.deadzoneValueEl = document.createElement('span');
    this.deadzoneValueEl.style.color = CYAN;
    this.deadzoneValueEl.style.minWidth = '34px';
    this.deadzoneSlider.addEventListener('input', () => {
      const val = Number(this.deadzoneSlider.value);
      this.input.setDeadzone(val);
      this.deadzoneValueEl.textContent = `${Math.round(val * 100)}%`;
    });
    dzWrap.appendChild(dzLabel);
    dzWrap.appendChild(this.deadzoneSlider);
    dzWrap.appendChild(this.deadzoneValueEl);

    this.liveMonitorEl = document.createElement('div');
    Object.assign(this.liveMonitorEl.style, {
      fontSize: '10px',
      color: 'rgba(126, 249, 255, 0.85)',
      letterSpacing: '0.03em',
    });
    this.liveMonitorEl.textContent = 'AXES: — | BTNS: —';

    monitorStrip.appendChild(dzWrap);
    monitorStrip.appendChild(this.liveMonitorEl);
    this.modalEl.appendChild(monitorStrip);

    // Capture prompt banner
    this.captureHintEl = document.createElement('div');
    Object.assign(this.captureHintEl.style, {
      display: 'none',
      padding: '7px 16px',
      fontSize: '11px',
      fontWeight: '700',
      letterSpacing: '0.05em',
      borderBottom: '1px solid rgba(251, 191, 36, 0.4)',
    });
    this.modalEl.appendChild(this.captureHintEl);

    // Scrollable Tables area
    const bodyEl = document.createElement('div');
    Object.assign(bodyEl.style, {
      padding: '12px 16px 16px',
      overflowY: 'auto',
      display: 'flex',
      flexDirection: 'column',
      gap: '14px',
    });

    // Section 1: Flight Axes Table
    bodyEl.appendChild(this.makeSectionHeading('FLIGHT AXES (STICK / JOYSTICK vs KEYBOARD)'));
    const axesTable = this.makeTable(['Flight Axis', 'Keyboard (- / +)', 'Gamepad / Joystick Axis', 'Invert']);
    this.axesTbody = axesTable.tbody;
    bodyEl.appendChild(axesTable.table);

    // Section 2: Flight & System Actions Table
    bodyEl.appendChild(this.makeSectionHeading('FLIGHT & SYSTEM ACTIONS (SIDE-BY-SIDE)'));
    const actionsTable = this.makeTable(['Action', 'Keyboard', 'Gamepad / Joystick']);
    this.actionsTbody = actionsTable.tbody;
    bodyEl.appendChild(actionsTable.table);

    this.modalEl.appendChild(bodyEl);
    document.body.appendChild(this.backdropEl);

    window.addEventListener('keydown', this.onGlobalKeyDown, { capture: true });
    window.addEventListener('gamepadconnected', this.onGamepadConnectionChange);
    window.addEventListener('gamepaddisconnected', this.onGamepadConnectionChange);

    this.refreshGamepadStatus();
    this.renderBindings();
  }

  public dispose(): void {
    this.stopRaf();
    window.removeEventListener('keydown', this.onGlobalKeyDown, { capture: true });
    window.removeEventListener('gamepadconnected', this.onGamepadConnectionChange);
    window.removeEventListener('gamepaddisconnected', this.onGamepadConnectionChange);
    this.triggerBtn.remove();
    this.backdropEl.remove();
  }

  public isOpen(): boolean {
    return this.openState;
  }

  public open(): void {
    if (this.openState) return;
    this.openState = true;
    this.input.setSuspended(true);
    this.backdropEl.style.display = 'flex';
    this.renderBindings();
    this.refreshGamepadStatus();
    this.startRaf();
  }

  public close(): void {
    if (!this.openState) return;
    this.cancelCapture();
    this.openState = false;
    this.backdropEl.style.display = 'none';
    this.stopRaf();
    this.input.setSuspended(false);
  }

  public toggle(): void {
    if (this.openState) {
      this.close();
    } else {
      this.open();
    }
  }

  private readonly onGamepadConnectionChange = (): void => {
    this.refreshGamepadStatus();
  };

  private refreshGamepadStatus(): void {
    const snap = this.input.getGamepadSnapshot();
    if (snap.connected) {
      const shortId = snap.id.length > 44 ? `${snap.id.slice(0, 41)}...` : snap.id;
      this.triggerBtn.textContent = 'CONTROLS [K] · PAD';
      this.triggerBtn.style.borderColor = 'rgba(52, 211, 153, 0.6)';
      this.padBadgeEl.textContent = `CONNECTED (${snap.mapping || 'raw'}): ${shortId}`;
      this.padBadgeEl.style.color = GREEN;

      const axisParts = snap.axes
        .slice(0, 6)
        .map((v, i) => `${i}:${v.toFixed(2)}`)
        .join(' ');
      const btnText =
        snap.activeButtons.length > 0 ? snap.activeButtons.join(', ') : 'none';
      this.liveMonitorEl.textContent = `AXES: ${axisParts || '—'} | BTNS: ${btnText}`;
    } else {
      this.triggerBtn.textContent = 'CONTROLS [K]';
      this.triggerBtn.style.borderColor = 'rgba(56, 232, 255, 0.45)';
      this.padBadgeEl.textContent = 'No controller detected — press any button to wake USB/Bluetooth pad';
      this.padBadgeEl.style.color = 'rgba(216, 246, 255, 0.68)';
      this.liveMonitorEl.textContent = 'AXES: — | BTNS: none';
    }
  }

  private startRaf(): void {
    if (this.rafId !== null) return;
    const tick = (): void => {
      if (!this.openState) {
        this.rafId = null;
        return;
      }
      this.refreshGamepadStatus();
      this.pollGamepadCapture();
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private stopRaf(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private beginCapture(target: CaptureTarget): void {
    this.capture = target;
    const snap = this.input.getGamepadSnapshot();
    this.baselineAxes = snap.axes.slice();
    this.baselineButtons = new Set<number>(snap.activeButtons);

    if (target.kind === 'axis-kb' || target.kind === 'action-kb') {
      this.captureHintEl.style.display = 'block';
      this.captureHintEl.style.background = 'rgba(251, 191, 36, 0.14)';
      this.captureHintEl.style.color = AMBER;
      this.captureHintEl.textContent =
        'KEYBOARD CAPTURE ACTIVE — Press any key to bind (ESC to cancel)';
    } else {
      this.captureHintEl.style.display = 'block';
      this.captureHintEl.style.background = 'rgba(255, 77, 255, 0.14)';
      this.captureHintEl.style.color = MAGENTA;
      this.captureHintEl.textContent =
        target.kind === 'axis-gp'
          ? 'JOYSTICK AXIS CAPTURE — Move any stick or axis past 45% (ESC to cancel)'
          : 'GAMEPAD CAPTURE ACTIVE — Press any controller button or push stick (ESC to cancel)';
    }

    this.renderBindings();
  }

  private cancelCapture(): void {
    if (!this.capture) return;
    this.capture = null;
    this.captureHintEl.style.display = 'none';
    this.renderBindings();
  }

  private pollGamepadCapture(): void {
    if (!this.capture || (this.capture.kind !== 'axis-gp' && this.capture.kind !== 'action-gp')) {
      return;
    }
    const snap = this.input.getGamepadSnapshot();
    if (!snap.connected) return;

    // Wait for baseline buttons to release if user held one when entering capture
    for (const oldBtn of Array.from(this.baselineButtons)) {
      if (!snap.activeButtons.includes(oldBtn)) {
        this.baselineButtons.delete(oldBtn);
      }
    }

    if (this.capture.kind === 'action-gp') {
      // 1. Check newly pressed button
      for (const btnIndex of snap.activeButtons) {
        if (!this.baselineButtons.has(btnIndex)) {
          const binding: GamepadDigitalBinding = { kind: 'button', index: btnIndex };
          this.input.setActionBinding(this.capture.action, { gp: binding, gpAlt: null });
          this.cancelCapture();
          return;
        }
      }

      // 2. Check deflected stick/axis (> 0.50 delta from baseline)
      let bestAxis = -1;
      let bestDelta = 0;
      for (let i = 0; i < snap.axes.length; i++) {
        const base = this.baselineAxes[i] ?? 0;
        const delta = (snap.axes[i] ?? 0) - base;
        if (Math.abs(delta) > 0.5 && Math.abs(delta) > Math.abs(bestDelta)) {
          bestAxis = i;
          bestDelta = delta;
        }
      }
      if (bestAxis >= 0) {
        const binding: GamepadDigitalBinding = {
          kind: 'axis',
          index: bestAxis,
          direction: bestDelta >= 0 ? 1 : -1,
          threshold: 0.5,
        };
        this.input.setActionBinding(this.capture.action, { gp: binding, gpAlt: null });
        this.cancelCapture();
      }
      return;
    }

    // axis-gp capture: pick first axis deflected > 0.45 from baseline
    let bestAxis = -1;
    let bestAbsDelta = 0;
    for (let i = 0; i < snap.axes.length; i++) {
      const base = this.baselineAxes[i] ?? 0;
      const absDelta = Math.abs((snap.axes[i] ?? 0) - base);
      if (absDelta > 0.45 && absDelta > bestAbsDelta) {
        bestAxis = i;
        bestAbsDelta = absDelta;
      }
    }
    if (bestAxis >= 0) {
      this.input.setAxisBinding(this.capture.axis, { gpAxis: bestAxis });
      this.cancelCapture();
    }
  }

  private readonly onGlobalKeyDown = (e: KeyboardEvent): void => {
    if (this.capture) {
      if (e.code === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        this.cancelCapture();
        return;
      }
      if (this.capture.kind === 'axis-kb') {
        e.preventDefault();
        e.stopPropagation();
        if (this.capture.polarity === 'neg') {
          this.input.setAxisBinding(this.capture.axis, { kbNeg: e.code, kbNegAlt: null });
        } else {
          this.input.setAxisBinding(this.capture.axis, { kbPos: e.code, kbPosAlt: null });
        }
        this.cancelCapture();
        return;
      }
      if (this.capture.kind === 'action-kb') {
        e.preventDefault();
        e.stopPropagation();
        this.input.setActionBinding(this.capture.action, { kb: e.code, kbAlt: null });
        this.cancelCapture();
        return;
      }
      // During gamepad capture, ignore non-Escape keys cleanly
      return;
    }

    if (isEditableTarget(e.target)) return;

    if (e.code === 'KeyK' && !e.repeat) {
      e.preventDefault();
      e.stopPropagation();
      this.toggle();
      return;
    }

    if (this.openState && e.code === 'Escape' && !e.repeat) {
      e.preventDefault();
      e.stopPropagation();
      this.close();
    }
  };

  private renderBindings(): void {
    const cfg = this.input.getBindings();
    this.deadzoneSlider.value = String(cfg.deadzone);
    this.deadzoneValueEl.textContent = `${Math.round(cfg.deadzone * 100)}%`;

    // --- Render Axes Rows ---
    this.axesTbody.innerHTML = '';
    for (const def of AXIS_DEFINITIONS) {
      const axisCfg = cfg.axes[def.id];
      const tr = document.createElement('tr');
      tr.style.borderBottom = '1px solid rgba(56, 232, 255, 0.12)';

      // Col 1: Label
      const tdLabel = document.createElement('td');
      tdLabel.style.padding = '7px 8px';
      tdLabel.innerHTML = `<div style="font-weight:700;color:#e6fbff">${def.label}</div><div style="font-size:10px;color:rgba(216,246,255,0.58)">${def.negLabel} (-) / ${def.posLabel} (+)</div>`;
      tr.appendChild(tdLabel);

      // Col 2: Keyboard (- / +)
      const tdKb = document.createElement('td');
      tdKb.style.padding = '7px 8px';
      const kbPair = document.createElement('div');
      Object.assign(kbPair.style, { display: 'flex', flexWrap: 'wrap', gap: '4px', alignItems: 'center' });

      const negCapturing =
        this.capture?.kind === 'axis-kb' &&
        this.capture.axis === def.id &&
        this.capture.polarity === 'neg';
      const negLabel = negCapturing
        ? 'PRESS KEY...'
        : `- ${formatKeyCode(axisCfg.kbNeg)}${axisCfg.kbNegAlt ? ` / ${formatKeyCode(axisCfg.kbNegAlt)}` : ''}`;
      const negGroup = this.makeBindPair(
        negLabel,
        negCapturing ? 'kb' : null,
        () =>
          negCapturing
            ? this.cancelCapture()
            : this.beginCapture({ kind: 'axis-kb', axis: def.id, polarity: 'neg' }),
        () => {
          this.cancelCapture();
          this.input.setAxisBinding(def.id, { kbNeg: null, kbNegAlt: null });
          this.renderBindings();
        },
        axisCfg.kbNeg !== null || Boolean(axisCfg.kbNegAlt),
      );
      negGroup.bindBtn.dataset.controlsAxis = def.id;
      negGroup.bindBtn.dataset.controlsSlot = 'kbNeg';

      const posCapturing =
        this.capture?.kind === 'axis-kb' &&
        this.capture.axis === def.id &&
        this.capture.polarity === 'pos';
      const posLabel = posCapturing
        ? 'PRESS KEY...'
        : `+ ${formatKeyCode(axisCfg.kbPos)}${axisCfg.kbPosAlt ? ` / ${formatKeyCode(axisCfg.kbPosAlt)}` : ''}`;
      const posGroup = this.makeBindPair(
        posLabel,
        posCapturing ? 'kb' : null,
        () =>
          posCapturing
            ? this.cancelCapture()
            : this.beginCapture({ kind: 'axis-kb', axis: def.id, polarity: 'pos' }),
        () => {
          this.cancelCapture();
          this.input.setAxisBinding(def.id, { kbPos: null, kbPosAlt: null });
          this.renderBindings();
        },
        axisCfg.kbPos !== null || Boolean(axisCfg.kbPosAlt),
      );
      posGroup.bindBtn.dataset.controlsAxis = def.id;
      posGroup.bindBtn.dataset.controlsSlot = 'kbPos';

      kbPair.appendChild(negGroup.wrap);
      kbPair.appendChild(posGroup.wrap);
      tdKb.appendChild(kbPair);
      tr.appendChild(tdKb);

      // Col 3: Gamepad Axis
      const tdGp = document.createElement('td');
      tdGp.style.padding = '7px 8px';
      const gpCapturing = this.capture?.kind === 'axis-gp' && this.capture.axis === def.id;
      const gpPair = this.makeBindPair(
        gpCapturing ? 'MOVE STICK...' : formatGamepadAxis(axisCfg.gpAxis),
        gpCapturing ? 'gp' : null,
        () =>
          gpCapturing
            ? this.cancelCapture()
            : this.beginCapture({ kind: 'axis-gp', axis: def.id }),
        () => {
          this.cancelCapture();
          this.input.setAxisBinding(def.id, { gpAxis: null });
          this.renderBindings();
        },
        axisCfg.gpAxis !== null,
      );
      gpPair.bindBtn.dataset.controlsAxis = def.id;
      gpPair.bindBtn.dataset.controlsSlot = 'gpAxis';
      tdGp.appendChild(gpPair.wrap);
      tr.appendChild(tdGp);

      // Col 4: Invert
      const tdInv = document.createElement('td');
      tdInv.style.padding = '7px 8px';
      const invBtn = this.makeButton(axisCfg.gpInverted ? 'INVERTED' : 'NORMAL', () => {
        this.input.setAxisBinding(def.id, { gpInverted: !axisCfg.gpInverted });
        this.renderBindings();
      });
      invBtn.dataset.controlsAxis = def.id;
      invBtn.dataset.controlsSlot = 'gpInvert';
      if (axisCfg.gpInverted) {
        invBtn.style.borderColor = AMBER;
        invBtn.style.color = AMBER;
        invBtn.style.background = 'rgba(251, 191, 36, 0.14)';
      }
      tdInv.appendChild(invBtn);
      tr.appendChild(tdInv);

      this.axesTbody.appendChild(tr);
    }

    // --- Render Actions Rows ---
    this.actionsTbody.innerHTML = '';
    for (const def of ACTION_DEFINITIONS) {
      const actCfg = cfg.actions[def.id];
      const tr = document.createElement('tr');
      tr.style.borderBottom = '1px solid rgba(56, 232, 255, 0.1)';

      // Col 1: Action
      const tdLabel = document.createElement('td');
      tdLabel.style.padding = '6px 8px';
      tdLabel.innerHTML = `<div style="font-weight:700;color:#e6fbff">${def.label}</div><div style="font-size:10px;color:rgba(216,246,255,0.55)">${def.description}</div>`;
      tr.appendChild(tdLabel);

      // Col 2: Keyboard
      const tdKb = document.createElement('td');
      tdKb.style.padding = '6px 8px';
      const kbCap = this.capture?.kind === 'action-kb' && this.capture.action === def.id;
      const kbText = kbCap
        ? 'PRESS KEY...'
        : `${formatKeyCode(actCfg.kb)}${actCfg.kbAlt ? ` (alt: ${formatKeyCode(actCfg.kbAlt)})` : ''}`;
      const kbPair = this.makeBindPair(
        kbText,
        kbCap ? 'kb' : null,
        () =>
          kbCap
            ? this.cancelCapture()
            : this.beginCapture({ kind: 'action-kb', action: def.id }),
        () => {
          this.cancelCapture();
          this.input.setActionBinding(def.id, { kb: null, kbAlt: null });
          this.renderBindings();
        },
        actCfg.kb !== null || Boolean(actCfg.kbAlt),
      );
      kbPair.bindBtn.dataset.controlsAction = def.id;
      kbPair.bindBtn.dataset.controlsDevice = 'kb';
      tdKb.appendChild(kbPair.wrap);
      tr.appendChild(tdKb);

      // Col 3: Gamepad / Joystick
      const tdGp = document.createElement('td');
      tdGp.style.padding = '6px 8px';
      const gpCap = this.capture?.kind === 'action-gp' && this.capture.action === def.id;
      const gpText = gpCap
        ? 'PRESS BTN / MOVE STICK...'
        : `${formatGamepadBinding(actCfg.gp)}${actCfg.gpAlt ? ` (alt: ${formatGamepadBinding(actCfg.gpAlt)})` : ''}`;
      const gpPair = this.makeBindPair(
        gpText,
        gpCap ? 'gp' : null,
        () =>
          gpCap
            ? this.cancelCapture()
            : this.beginCapture({ kind: 'action-gp', action: def.id }),
        () => {
          this.cancelCapture();
          this.input.setActionBinding(def.id, { gp: null, gpAlt: null });
          this.renderBindings();
        },
        actCfg.gp !== null || Boolean(actCfg.gpAlt),
      );
      gpPair.bindBtn.dataset.controlsAction = def.id;
      gpPair.bindBtn.dataset.controlsDevice = 'gp';
      tdGp.appendChild(gpPair.wrap);
      tr.appendChild(tdGp);

      this.actionsTbody.appendChild(tr);
    }
  }

  private makeSectionHeading(text: string): HTMLDivElement {
    const el = document.createElement('div');
    el.textContent = text;
    Object.assign(el.style, {
      color: CYAN,
      fontSize: '10px',
      fontWeight: '700',
      letterSpacing: '0.07em',
      marginBottom: '-6px',
    });
    return el;
  }

  private makeTable(headers: string[]): {
    table: HTMLTableElement;
    tbody: HTMLTableSectionElement;
  } {
    const table = document.createElement('table');
    Object.assign(table.style, {
      width: '100%',
      borderCollapse: 'collapse',
      background: 'rgba(10, 17, 32, 0.55)',
      border: '1px solid rgba(56, 232, 255, 0.22)',
      borderRadius: '4px',
    });
    const thead = document.createElement('thead');
    const headRow = document.createElement('tr');
    headRow.style.background = 'rgba(56, 232, 255, 0.08)';
    headRow.style.borderBottom = '1px solid rgba(56, 232, 255, 0.24)';
    for (const h of headers) {
      const th = document.createElement('th');
      th.textContent = h;
      Object.assign(th.style, {
        textAlign: 'left',
        padding: '6px 8px',
        fontSize: '10px',
        color: 'rgba(56, 232, 255, 0.9)',
        letterSpacing: '0.05em',
        fontWeight: '700',
      });
      headRow.appendChild(th);
    }
    thead.appendChild(headRow);
    const tbody = document.createElement('tbody');
    table.appendChild(thead);
    table.appendChild(tbody);
    return { table, tbody };
  }

  private makeBindPair(
    label: string,
    captureMode: 'kb' | 'gp' | null,
    onBind: () => void,
    onClear: () => void,
    hasValue: boolean,
  ): { wrap: HTMLDivElement; bindBtn: HTMLButtonElement; clearBtn: HTMLButtonElement } {
    const wrap = document.createElement('div');
    Object.assign(wrap.style, {
      display: 'inline-flex',
      alignItems: 'center',
      gap: '4px',
    });

    const bindBtn = this.makeButton(label, onBind);
    bindBtn.style.minWidth = '112px';
    bindBtn.style.textAlign = 'left';
    if (captureMode === 'kb') {
      bindBtn.style.borderColor = AMBER;
      bindBtn.style.color = AMBER;
      bindBtn.style.background = 'rgba(251, 191, 36, 0.16)';
    } else if (captureMode === 'gp') {
      bindBtn.style.borderColor = MAGENTA;
      bindBtn.style.color = MAGENTA;
      bindBtn.style.background = 'rgba(255, 77, 255, 0.16)';
    } else if (!hasValue) {
      bindBtn.style.color = 'rgba(216, 246, 255, 0.45)';
    }

    const clearBtn = this.makeButton('×', onClear);
    clearBtn.title = 'Clear binding';
    Object.assign(clearBtn.style, {
      padding: '4px 6px',
      color: hasValue ? CRIMSON : 'rgba(216, 246, 255, 0.25)',
      borderColor: hasValue ? 'rgba(255, 92, 122, 0.4)' : 'rgba(56, 232, 255, 0.15)',
    });
    clearBtn.disabled = !hasValue;

    wrap.appendChild(bindBtn);
    wrap.appendChild(clearBtn);
    return { wrap, bindBtn, clearBtn };
  }

  private makeButton(label: string, onClick: () => void): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = label;
    Object.assign(btn.style, {
      background: 'rgba(15, 23, 42, 0.85)',
      color: '#d8f6ff',
      border: '1px solid rgba(56, 232, 255, 0.34)',
      borderRadius: '4px',
      padding: '4px 8px',
      fontSize: '10px',
      fontFamily: 'inherit',
      cursor: 'pointer',
    });
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      onClick();
    });
    return btn;
  }
}
