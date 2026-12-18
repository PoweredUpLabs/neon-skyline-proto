import * as THREE from 'three';
import {
  AIR_DENSITY_DROP_FT,
  BOOSTER_KITS,
  CEILING_FT,
  GRAVITY_MPS2,
  MAX_PAYLOAD_KG,
  ZONE_ORDER,
} from './constants';
import type { StallStage } from './physics';
import type { BoosterKitId, FlightMode, FlightTelemetry, ZoneId } from './types';

export interface HudCircuitStatus {
  active: boolean;
  elapsedS: number;
  currentGate: number;
  totalGates: number;
  nextGateDistanceM?: number;
}

export interface HudTuningMultipliers {
  gravity: number;
  lift: number;
  drag: number;
}

export interface HudCallbacks {
  onPayloadChange: (payloadKg: number) => void;
  onSelectBoosterKit: (kitId: BoosterKitId) => void;
  onWarpZone: (zone: ZoneId) => void;
  onToggleFlightMode: () => void;
  onToggleCamera: () => void;
  onReset: () => void;
  onTuningChange?: (tuning: HudTuningMultipliers) => void;
  onOpenControls?: () => void;
}

export interface HudRenderContext {
  telemetry: FlightTelemetry;
  camera: THREE.PerspectiveCamera;
  ekNormalized: number;
  stallStage: StallStage;
  overheatLockoutS: number;
  circuit: HudCircuitStatus;
  dt: number;
}

const DEG2RAD = Math.PI / 180;
const CYAN = '#38e8ff';
const CYAN_DIM = 'rgba(56, 232, 255, 0.35)';
const AMBER = '#fbbf24';
const CRIMSON = '#ff3b5c';
const MAGENTA = '#ff4dff';
const GREEN = '#34d399';
const PANEL_BG = 'rgba(6, 12, 24, 0.68)';

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

/**
 * 2D HTML5 Canvas holographic Scale-Bus Telemetry HUD + H-toggled DOM Debug Tuning Panel.
 */
export class ScaleBusHud {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly callbacks: HudCallbacks;

  // Scratch vectors for 3D -> 2D projection (zero per-frame allocations)
  private readonly projVec = new THREE.Vector3();
  private readonly velDir = new THREE.Vector3();

  // Smoothed Specific Energy Rate (Es) state
  private prevSpecificEnergyM = 0;
  private smoothedEsMps = 0;
  private hasEnergySample = false;
  private hudTime = 0;

  // DOM Debug Tuning Panel elements
  private readonly panelEl: HTMLDivElement;
  private readonly payloadSlider: HTMLInputElement;
  private readonly payloadValueEl: HTMLSpanElement;
  private readonly stallReadoutEl: HTMLSpanElement;
  private readonly gravitySlider: HTMLInputElement;
  private readonly gravityValueEl: HTMLSpanElement;
  private readonly liftSlider: HTMLInputElement;
  private readonly liftValueEl: HTMLSpanElement;
  private readonly dragSlider: HTMLInputElement;
  private readonly dragValueEl: HTMLSpanElement;
  private readonly kitButtons = new Map<BoosterKitId, HTMLButtonElement>();
  private readonly zoneButtons = new Map<ZoneId, HTMLButtonElement>();
  private readonly modeBtn: HTMLButtonElement;

  private tuningVisible = false;
  private readonly tuning: HudTuningMultipliers = { gravity: 1.0, lift: 1.0, drag: 1.0 };

  constructor(ctx: CanvasRenderingContext2D, callbacks: HudCallbacks) {
    this.ctx = ctx;
    this.callbacks = callbacks;

    // Build compact HTML/DOM Debug Tuning Panel (H toggle)
    this.panelEl = document.createElement('div');
    this.panelEl.id = 'tuning-panel';
    Object.assign(this.panelEl.style, {
      position: 'fixed',
      top: '56px',
      right: '16px',
      width: '272px',
      padding: '12px 14px',
      background: 'rgba(6, 11, 22, 0.88)',
      border: '1px solid rgba(56, 232, 255, 0.45)',
      borderRadius: '6px',
      boxShadow: '0 0 18px rgba(56, 232, 255, 0.16)',
      color: '#d8f6ff',
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
      fontSize: '11px',
      lineHeight: '1.4',
      zIndex: '20',
      display: 'none',
      pointerEvents: 'auto',
      userSelect: 'none',
      backdropFilter: 'blur(6px)',
    });

    const header = document.createElement('div');
    Object.assign(header.style, {
      display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
      borderBottom: '1px solid rgba(56, 232, 255, 0.25)',
      paddingBottom: '6px',
      marginBottom: '10px',
      color: CYAN,
      fontWeight: '700',
      letterSpacing: '0.06em',
    });
    header.innerHTML = '<span>SCALE-BUS TUNING [H]</span>';
    const closeBtn = this.makeSmallButton('✕', () => this.setTuningVisible(false));
    header.appendChild(closeBtn);
    this.panelEl.appendChild(header);

    // Payload Mass Slider (0-500 kg)
    const payloadWrap = this.createSliderRow(
      'PAYLOAD MASS',
      0,
      MAX_PAYLOAD_KG,
      10,
      0,
      (val) => {
        this.payloadValueEl.textContent = `${Math.round(val)} kg`;
        this.callbacks.onPayloadChange(val);
      },
    );
    this.payloadSlider = payloadWrap.slider;
    this.payloadValueEl = payloadWrap.valueEl;
    this.payloadValueEl.textContent = '0 kg';
    this.panelEl.appendChild(payloadWrap.row);

    this.stallReadoutEl = document.createElement('div');
    Object.assign(this.stallReadoutEl.style, {
      color: AMBER,
      fontSize: '10px',
      marginTop: '-4px',
      marginBottom: '8px',
      textAlign: 'right',
    });
    this.stallReadoutEl.textContent = 'V_STALL: 65.0 kts';
    this.panelEl.appendChild(this.stallReadoutEl);

    // Gravity / Lift / Drag Multipliers
    const gravWrap = this.createSliderRow('GRAVITY MULT', 0.5, 1.5, 0.05, 1.0, (val) => {
      this.tuning.gravity = val;
      this.gravityValueEl.textContent = `${val.toFixed(2)}x`;
      this.callbacks.onTuningChange?.({ ...this.tuning });
    });
    this.gravitySlider = gravWrap.slider;
    this.gravityValueEl = gravWrap.valueEl;
    this.gravityValueEl.textContent = '1.00x';
    this.panelEl.appendChild(gravWrap.row);

    const liftWrap = this.createSliderRow('LIFT MULT', 0.5, 1.5, 0.05, 1.0, (val) => {
      this.tuning.lift = val;
      this.liftValueEl.textContent = `${val.toFixed(2)}x`;
      this.callbacks.onTuningChange?.({ ...this.tuning });
    });
    this.liftSlider = liftWrap.slider;
    this.liftValueEl = liftWrap.valueEl;
    this.liftValueEl.textContent = '1.00x';
    this.panelEl.appendChild(liftWrap.row);

    const dragWrap = this.createSliderRow('DRAG MULT', 0.5, 1.5, 0.05, 1.0, (val) => {
      this.tuning.drag = val;
      this.dragValueEl.textContent = `${val.toFixed(2)}x`;
      this.callbacks.onTuningChange?.({ ...this.tuning });
    });
    this.dragSlider = dragWrap.slider;
    this.dragValueEl = dragWrap.valueEl;
    this.dragValueEl.textContent = '1.00x';
    this.panelEl.appendChild(dragWrap.row);

    const resetMultBtn = this.makeSmallButton('RESET MULTIPLIERS (1.0x)', () => {
      this.tuning.gravity = 1.0;
      this.tuning.lift = 1.0;
      this.tuning.drag = 1.0;
      this.gravitySlider.value = '1';
      this.liftSlider.value = '1';
      this.dragSlider.value = '1';
      this.gravityValueEl.textContent = '1.00x';
      this.liftValueEl.textContent = '1.00x';
      this.dragValueEl.textContent = '1.00x';
      this.callbacks.onTuningChange?.({ ...this.tuning });
    });
    resetMultBtn.style.width = '100%';
    resetMultBtn.style.marginBottom = '4px';
    this.panelEl.appendChild(resetMultBtn);

    // Quick Booster Kit buttons
    this.panelEl.appendChild(this.makeSectionLabel('BOOSTER KIT [1 / 2 / 3]'));
    const kitRow = this.makeButtonGrid(3);
    const kitLabels: Array<[BoosterKitId, string]> = [
      [0, '1: ORGANIC'],
      [1, '2: STOCK'],
      [2, '3: OVERCLK'],
    ];
    for (const [id, label] of kitLabels) {
      const btn = this.makeSmallButton(label, () => this.callbacks.onSelectBoosterKit(id));
      this.kitButtons.set(id, btn);
      kitRow.appendChild(btn);
    }
    this.panelEl.appendChild(kitRow);

    // Quick Zone Warp buttons
    this.panelEl.appendChild(this.makeSectionLabel('ZONE WARP [T]'));
    const zoneRow = this.makeButtonGrid(2);
    for (const z of ZONE_ORDER) {
      const btn = this.makeSmallButton(z, () => this.callbacks.onWarpZone(z));
      this.zoneButtons.set(z, btn);
      zoneRow.appendChild(btn);
    }
    this.panelEl.appendChild(zoneRow);

    // Quick Utility Actions
    this.panelEl.appendChild(this.makeSectionLabel('FLIGHT CONTROLS'));
    const utilRow = this.makeButtonGrid(3);
    this.modeBtn = this.makeSmallButton('SIM', () => this.callbacks.onToggleFlightMode());
    const camBtn = this.makeSmallButton('CAM [C]', () => this.callbacks.onToggleCamera());
    const resetBtn = this.makeSmallButton('RESET [R]', () => this.callbacks.onReset());
    utilRow.appendChild(this.modeBtn);
    utilRow.appendChild(camBtn);
    utilRow.appendChild(resetBtn);
    this.panelEl.appendChild(utilRow);

    const remapBtn = this.makeSmallButton('CONTROLS / REMAP [K]', () => {
      this.callbacks.onOpenControls?.();
    });
    remapBtn.id = 'tuning-remap-btn';
    remapBtn.style.width = '100%';
    remapBtn.style.marginTop = '6px';
    remapBtn.style.borderColor = 'rgba(56, 232, 255, 0.55)';
    remapBtn.style.color = CYAN;
    this.panelEl.appendChild(remapBtn);

    document.body.appendChild(this.panelEl);
  }

  public dispose(): void {
    this.panelEl.remove();
  }

  public isTuningVisible(): boolean {
    return this.tuningVisible;
  }

  public setTuningVisible(visible: boolean): void {
    this.tuningVisible = visible;
    this.panelEl.style.display = visible ? 'block' : 'none';
  }

  public toggleTuningPanel(): boolean {
    this.setTuningVisible(!this.tuningVisible);
    return this.tuningVisible;
  }

  public getTuningMultipliers(): HudTuningMultipliers {
    return { ...this.tuning };
  }

  public resetEnergyTracker(): void {
    this.hasEnergySample = false;
    this.smoothedEsMps = 0;
  }

  public render(rc: HudRenderContext): void {
    const { telemetry: t, camera, ekNormalized, stallStage, overheatLockoutS, circuit, dt } = rc;
    const safeDt = Math.max(1 / 240, Math.min(dt, 0.1));
    this.hudTime += safeDt;

    // Update Specific Energy Rate Es = d/dt (h + v^2 / 2g)
    const speedMps = t.velocity.length();
    const specificEnergyM = t.position.y + (speedMps * speedMps) / (2 * GRAVITY_MPS2);
    if (!this.hasEnergySample) {
      this.prevSpecificEnergyM = specificEnergyM;
      this.smoothedEsMps = 0;
      this.hasEnergySample = true;
    } else {
      const rawEs = (specificEnergyM - this.prevSpecificEnergyM) / safeDt;
      this.prevSpecificEnergyM = specificEnergyM;
      const alpha = 1 - Math.exp(-5 * safeDt);
      this.smoothedEsMps += (clamp(rawEs, -60, 60) - this.smoothedEsMps) * alpha;
    }

    // Keep DOM tuning panel synchronized with live telemetry
    if (this.tuningVisible) {
      this.syncTuningPanel(t);
    }

    const ctx = this.ctx;
    const w = window.innerWidth;
    const h = window.innerHeight;
    const cx = w * 0.5;
    const cy = h * 0.5;

    ctx.clearRect(0, 0, w, h);
    ctx.save();

    // 1. Stall Vignette Overlay (Stage 1 amber / Stage 2 pulsing crimson)
    if (stallStage !== 0) {
      this.drawStallVignette(ctx, w, h, stallStage);
    }

    // 2. Top Heading Compass Tape & Compact Header
    this.drawHeadingTape(ctx, cx, t);

    // 3. Center Pitch Ladder, Artificial Horizon, 3D-Projected FPV & AoA Indexer
    this.drawCenterReticle(ctx, w, h, cx, cy, t, camera);

    // 4. Left Vertical Tape: IAS (kts) with dynamic V_stall / cyan / magenta bands + Es arrow
    const tapeOffset = Math.min(280, Math.max(165, w * 0.24));
    this.drawIasTape(ctx, cx - tapeOffset, cy, t);

    // 5. Right Vertical Tape: Altimeter (ASL/AGL ft) + VSI (fpm)
    this.drawAltTape(ctx, cx + tapeOffset, cy, t);

    // 6. Alerts: GPWS PULL UP & Stage 1 / Stage 2 Stall Banner
    this.drawAlerts(ctx, cx, cy, t, stallStage);

    // 7. Bottom Telemetry Cluster: Stamina, Heat/OVERHEAT, Ek, State, Mode, Cam, Kit, Payload, Circuit
    this.drawBottomCluster(ctx, w, h, t, ekNormalized, overheatLockoutS, circuit);

    ctx.restore();
  }

  private drawStallVignette(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    stallStage: 1 | 2,
  ): void {
    const pulse = stallStage === 2 ? 0.55 + Math.sin(this.hudTime * 14) * 0.35 : 0.38 + Math.sin(this.hudTime * 6) * 0.15;
    const grad = ctx.createRadialGradient(
      w * 0.5,
      h * 0.5,
      Math.min(w, h) * 0.28,
      w * 0.5,
      h * 0.5,
      Math.max(w, h) * 0.72,
    );
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(
      1,
      stallStage === 2
        ? `rgba(255, 36, 72, ${(pulse * 0.42).toFixed(3)})`
        : `rgba(251, 191, 36, ${(pulse * 0.26).toFixed(3)})`,
    );
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  }

  private drawHeadingTape(ctx: CanvasRenderingContext2D, cx: number, t: FlightTelemetry): void {
    const tapeW = 280;
    const y = 32;
    const pxPerDeg = 3.2;

    ctx.save();
    ctx.fillStyle = PANEL_BG;
    ctx.fillRect(cx - tapeW * 0.5, y - 16, tapeW, 24);
    ctx.strokeStyle = CYAN_DIM;
    ctx.lineWidth = 1;
    ctx.strokeRect(cx - tapeW * 0.5, y - 16, tapeW, 24);

    ctx.beginPath();
    ctx.rect(cx - tapeW * 0.5, y - 16, tapeW, 24);
    ctx.clip();

    ctx.font = '10px monospace';
    ctx.textAlign = 'center';
    ctx.fillStyle = CYAN;
    ctx.strokeStyle = CYAN;

    const baseDeg = Math.floor(t.headingDeg / 10) * 10;
    for (let offset = -50; offset <= 50; offset += 10) {
      const deg = ((baseDeg + offset) % 360 + 360) % 360;
      let delta = deg - t.headingDeg;
      if (delta > 180) delta -= 360;
      if (delta < -180) delta += 360;
      const x = cx + delta * pxPerDeg;

      ctx.beginPath();
      ctx.moveTo(x, y + 8);
      ctx.lineTo(x, y + 2);
      ctx.stroke();

      let label = `${deg.toString().padStart(3, '0')}`;
      if (deg === 0) label = 'N';
      else if (deg === 90) label = 'E';
      else if (deg === 180) label = 'S';
      else if (deg === 270) label = 'W';
      ctx.fillText(label, x, y - 2);
    }
    ctx.restore();

    // Center heading caret & numeric readout
    ctx.fillStyle = CYAN;
    ctx.beginPath();
    ctx.moveTo(cx, y + 8);
    ctx.lineTo(cx - 5, y + 15);
    ctx.lineTo(cx + 5, y + 15);
    ctx.closePath();
    ctx.fill();

    ctx.font = 'bold 11px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`${Math.round(t.headingDeg).toString().padStart(3, '0')}° · ${t.zoneId}`, cx, y + 28);

    // Top-left G-load & build stamp
    ctx.textAlign = 'left';
    ctx.font = '11px monospace';
    ctx.fillStyle = t.gLoad > 4.5 ? AMBER : CYAN;
    ctx.fillText(`G ${t.gLoad.toFixed(1)}  ·  β ${t.sideslipDeg.toFixed(1)}°`, 16, 24);
  }

  private drawCenterReticle(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    cx: number,
    cy: number,
    t: FlightTelemetry,
    camera: THREE.PerspectiveCamera,
  ): void {
    const pxPerDeg = 5.4;
    const clipR = Math.min(155, Math.min(w, h) * 0.27);

    // --- Artificial Horizon & Rotating Pitch Ladder ---
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, clipR, 0, Math.PI * 2);
    ctx.clip();

    ctx.translate(cx, cy);
    ctx.rotate(-t.rollDeg * DEG2RAD);

    ctx.strokeStyle = 'rgba(56, 232, 255, 0.72)';
    ctx.fillStyle = CYAN;
    ctx.font = '10px monospace';
    ctx.lineWidth = 1.25;

    for (let deg = -60; deg <= 60; deg += 5) {
      const yOff = (t.pitchDeg - deg) * pxPerDeg;
      if (Math.abs(yOff) > clipR + 24) continue;

      if (deg === 0) {
        // Solid artificial horizon bar
        ctx.setLineDash([]);
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(-110, yOff);
        ctx.lineTo(-24, yOff);
        ctx.moveTo(24, yOff);
        ctx.lineTo(110, yOff);
        ctx.stroke();
        ctx.lineWidth = 1.25;
        continue;
      }

      const isMajor = deg % 10 === 0;
      const inner = 22;
      const outer = isMajor ? 56 : 38;
      const tipDir = deg > 0 ? 6 : -6;

      ctx.setLineDash(deg < 0 ? [5, 4] : []);
      ctx.beginPath();
      // Left rung
      ctx.moveTo(-outer, yOff);
      ctx.lineTo(-inner, yOff);
      ctx.lineTo(-inner, yOff + tipDir);
      // Right rung
      ctx.moveTo(outer, yOff);
      ctx.lineTo(inner, yOff);
      ctx.lineTo(inner, yOff + tipDir);
      ctx.stroke();

      if (isMajor) {
        ctx.setLineDash([]);
        ctx.textAlign = 'right';
        ctx.fillText(`${deg}`, -outer - 5, yOff + 3);
        ctx.textAlign = 'left';
        ctx.fillText(`${deg}`, outer + 5, yOff + 3);
      }
    }
    ctx.restore();

    // --- Boresight (Nose Vector) Watermark ---
    const bore = this.projectWorldDirection(t.position, t.forward, camera, w, h);
    const bx = bore.visible ? clamp(bore.x, cx - clipR, cx + clipR) : cx;
    const by = bore.visible ? clamp(bore.y, cy - clipR, cy + clipR) : cy;

    ctx.save();
    ctx.strokeStyle = 'rgba(56, 232, 255, 0.85)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(bx - 16, by);
    ctx.lineTo(bx - 6, by);
    ctx.lineTo(bx, by + 5);
    ctx.lineTo(bx + 6, by);
    ctx.lineTo(bx + 16, by);
    ctx.stroke();
    ctx.restore();

    // --- 3D-Projected Flight Path Vector (FPV) ---
    const speedSq = t.velocity.lengthSq();
    let fpvX = bx;
    let fpvY = by;
    let fpvClamped = false;

    if (speedSq > 9) {
      this.velDir.copy(t.velocity).normalize();
      const proj = this.projectWorldDirection(t.position, this.velDir, camera, w, h);
      if (proj.visible) {
        const clampedX = clamp(proj.x, cx - clipR, cx + clipR);
        const clampedY = clamp(proj.y, cy - clipR, cy + clipR);
        fpvClamped = Math.abs(clampedX - proj.x) > 1 || Math.abs(clampedY - proj.y) > 1;
        fpvX = clampedX;
        fpvY = clampedY;
      } else {
        fpvClamped = true;
      }
    }

    ctx.save();
    const fpvColor = Math.abs(t.aoaDeg) > 20 ? CRIMSON : Math.abs(t.aoaDeg) > 12 ? AMBER : GREEN;
    ctx.strokeStyle = fpvColor;
    ctx.lineWidth = 1.8;
    if (fpvClamped) ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.arc(fpvX, fpvY, 7, 0, Math.PI * 2);
    ctx.moveTo(fpvX - 18, fpvY);
    ctx.lineTo(fpvX - 7, fpvY);
    ctx.moveTo(fpvX + 7, fpvY);
    ctx.lineTo(fpvX + 18, fpvY);
    ctx.moveTo(fpvX, fpvY - 7);
    ctx.lineTo(fpvX, fpvY - 14);
    ctx.stroke();
    ctx.restore();

    // --- 3-Tier AoA (alpha) Indexer ---
    this.drawAoAIndexer(ctx, cx - clipR + 18, cy, t.aoaDeg);
  }

  private drawAoAIndexer(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    aoaDeg: number,
  ): void {
    const absAoa = Math.abs(aoaDeg);
    const inGreen = absAoa <= 12;
    const inAmber = absAoa > 12 && absAoa <= 20;
    const inRed = absAoa > 20;

    ctx.save();
    ctx.lineWidth = 2;

    // Top: Red Inverted Chevron (> 20°)
    ctx.strokeStyle = inRed ? CRIMSON : 'rgba(255, 59, 92, 0.22)';
    ctx.beginPath();
    ctx.moveTo(x - 7, y - 24);
    ctx.lineTo(x, y - 16);
    ctx.lineTo(x + 7, y - 24);
    ctx.stroke();

    // Middle: Amber Chevron (12-20°)
    ctx.strokeStyle = inAmber ? AMBER : 'rgba(251, 191, 36, 0.22)';
    ctx.beginPath();
    ctx.moveTo(x - 7, y + 3);
    ctx.lineTo(x, y - 5);
    ctx.lineTo(x + 7, y + 3);
    ctx.stroke();

    // Bottom: Green Circle (0-12°)
    ctx.strokeStyle = inGreen ? GREEN : 'rgba(52, 211, 153, 0.22)';
    ctx.beginPath();
    ctx.arc(x, y + 18, 5.5, 0, Math.PI * 2);
    ctx.stroke();

    // Numeric AoA degree readout
    ctx.font = 'bold 11px monospace';
    ctx.textAlign = 'center';
    ctx.fillStyle = inRed ? CRIMSON : inAmber ? AMBER : GREEN;
    ctx.fillText(`α ${aoaDeg.toFixed(1)}°`, x, y + 38);
    ctx.restore();
  }

  private drawIasTape(
    ctx: CanvasRenderingContext2D,
    x: number,
    cy: number,
    t: FlightTelemetry,
  ): void {
    const tapeW = 68;
    const tapeH = 240;
    const top = cy - tapeH * 0.5;
    const pxPerKt = 2.6;

    ctx.save();
    ctx.fillStyle = PANEL_BG;
    ctx.fillRect(x - tapeW, top, tapeW, tapeH);
    ctx.strokeStyle = CYAN_DIM;
    ctx.lineWidth = 1;
    ctx.strokeRect(x - tapeW, top, tapeW, tapeH);

    // Clip tape interior
    ctx.save();
    ctx.beginPath();
    ctx.rect(x - tapeW, top, tapeW, tapeH);
    ctx.clip();

    // Dynamic envelope color bands along right edge:
    // Amber (< V_stall), Cyan (V_stall - 220 kts), Magenta (> 220 kts)
    const ktToY = (kt: number): number => cy - (kt - t.iasKts) * pxPerKt;
    const y0 = ktToY(0);
    const yStall = ktToY(t.dynamicStallKts);
    const yHigh = ktToY(220);
    const yMax = ktToY(320);

    // Amber stall band
    ctx.fillStyle = 'rgba(251, 191, 36, 0.65)';
    ctx.fillRect(x - 6, yStall, 6, Math.max(0, y0 - yStall));

    // Cyan normal envelope band
    ctx.fillStyle = 'rgba(56, 232, 255, 0.55)';
    ctx.fillRect(x - 6, yHigh, 6, Math.max(0, yStall - yHigh));

    // Magenta high-speed / overclock band
    ctx.fillStyle = 'rgba(255, 77, 255, 0.7)';
    ctx.fillRect(x - 6, yMax, 6, Math.max(0, yHigh - yMax));

    // Scrolling ticks & knot labels
    ctx.strokeStyle = CYAN;
    ctx.fillStyle = CYAN;
    ctx.font = '10px monospace';
    ctx.textAlign = 'right';
    const minKt = Math.max(0, Math.floor((t.iasKts - 60) / 10) * 10);
    const maxKt = Math.min(320, Math.ceil((t.iasKts + 60) / 10) * 10);

    for (let kt = minKt; kt <= maxKt; kt += 10) {
      const ty = ktToY(kt);
      const isMajor = kt % 20 === 0;
      ctx.beginPath();
      ctx.moveTo(x - 6, ty);
      ctx.lineTo(x - (isMajor ? 16 : 11), ty);
      ctx.stroke();
      if (isMajor) {
        ctx.fillText(`${kt}`, x - 19, ty + 3);
      }
    }

    // Dynamic V_stall chevron bug
    ctx.fillStyle = AMBER;
    ctx.beginPath();
    ctx.moveTo(x - 6, yStall);
    ctx.lineTo(x - 14, yStall - 4);
    ctx.lineTo(x - 14, yStall + 4);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Current IAS digital readout box
    const iasColor =
      t.iasKts < t.dynamicStallKts ? AMBER : t.iasKts > 220 ? MAGENTA : CYAN;
    ctx.fillStyle = 'rgba(4, 10, 20, 0.94)';
    ctx.strokeStyle = iasColor;
    ctx.lineWidth = 1.6;
    ctx.fillRect(x - tapeW - 8, cy - 13, tapeW + 4, 26);
    ctx.strokeRect(x - tapeW - 8, cy - 13, tapeW + 4, 26);

    ctx.fillStyle = iasColor;
    ctx.font = 'bold 14px monospace';
    ctx.textAlign = 'right';
    ctx.fillText(`${Math.round(t.iasKts)}`, x - 10, cy + 5);

    // Header & footer labels
    ctx.font = 'bold 10px monospace';
    ctx.textAlign = 'right';
    ctx.fillStyle = CYAN;
    ctx.fillText('IAS KTS', x, top - 6);
    ctx.fillStyle = AMBER;
    ctx.fillText(`Vs ${t.dynamicStallKts.toFixed(0)}`, x, top + tapeH + 14);
    ctx.fillStyle = 'rgba(216, 246, 255, 0.72)';
    ctx.fillText(`TAS ${Math.round(t.tasKts)}`, x, top + tapeH + 27);

    // Specific Energy Rate (Es) up/down trend arrow right of IAS tape
    const esPx = clamp(this.smoothedEsMps * 3.2, -72, 72);
    if (Math.abs(esPx) > 3) {
      const arrowX = x + 10;
      const esColor = esPx > 0 ? GREEN : AMBER;
      ctx.strokeStyle = esColor;
      ctx.fillStyle = esColor;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(arrowX, cy);
      ctx.lineTo(arrowX, cy - esPx);
      ctx.stroke();

      const tipY = cy - esPx;
      const dir = Math.sign(esPx);
      ctx.beginPath();
      ctx.moveTo(arrowX, tipY);
      ctx.lineTo(arrowX - 4, tipY + dir * 6);
      ctx.lineTo(arrowX + 4, tipY + dir * 6);
      ctx.closePath();
      ctx.fill();

      ctx.font = '9px monospace';
      ctx.textAlign = 'left';
      ctx.fillText('Es', arrowX + 5, cy + 3);
    }

    ctx.restore();
  }

  private drawAltTape(
    ctx: CanvasRenderingContext2D,
    x: number,
    cy: number,
    t: FlightTelemetry,
  ): void {
    const tapeW = 74;
    const tapeH = 240;
    const top = cy - tapeH * 0.5;
    const pxPerFt = 0.22;

    ctx.save();
    ctx.fillStyle = PANEL_BG;
    ctx.fillRect(x, top, tapeW, tapeH);
    ctx.strokeStyle = CYAN_DIM;
    ctx.lineWidth = 1;
    ctx.strokeRect(x, top, tapeW, tapeH);

    // Clip tape interior
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, top, tapeW, tapeH);
    ctx.clip();

    const ftToY = (ft: number): number => cy - (ft - t.altitudeFt) * pxPerFt;

    // Air-density drop-off line (1,500 ft) & Service Ceiling line (3,000 ft)
    const yDrop = ftToY(AIR_DENSITY_DROP_FT);
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.45)';
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(x, yDrop);
    ctx.lineTo(x + tapeW, yDrop);
    ctx.stroke();

    const yCeil = ftToY(CEILING_FT);
    ctx.strokeStyle = 'rgba(255, 77, 255, 0.7)';
    ctx.beginPath();
    ctx.moveTo(x, yCeil);
    ctx.lineTo(x + tapeW, yCeil);
    ctx.stroke();
    ctx.setLineDash([]);

    // Scrolling altitude ticks
    ctx.strokeStyle = CYAN;
    ctx.fillStyle = CYAN;
    ctx.font = '10px monospace';
    ctx.textAlign = 'left';
    const minFt = Math.max(0, Math.floor((t.altitudeFt - 650) / 100) * 100);
    const maxFt = Math.min(CEILING_FT + 500, Math.ceil((t.altitudeFt + 650) / 100) * 100);

    for (let ft = minFt; ft <= maxFt; ft += 100) {
      const ty = ftToY(ft);
      const isMajor = ft % 200 === 0;
      ctx.beginPath();
      ctx.moveTo(x, ty);
      ctx.lineTo(x + (isMajor ? 12 : 7), ty);
      ctx.stroke();
      if (isMajor) {
        ctx.fillText(`${ft}`, x + 15, ty + 3);
      }
    }
    ctx.restore();

    // Current ASL digital readout box
    ctx.fillStyle = 'rgba(4, 10, 20, 0.94)';
    ctx.strokeStyle = CYAN;
    ctx.lineWidth = 1.6;
    ctx.fillRect(x + 4, cy - 13, tapeW + 6, 26);
    ctx.strokeRect(x + 4, cy - 13, tapeW + 6, 26);

    ctx.fillStyle = CYAN;
    ctx.font = 'bold 14px monospace';
    ctx.textAlign = 'left';
    ctx.fillText(`${Math.round(t.altitudeFt)}`, x + 10, cy + 5);

    // Header & AGL footer
    ctx.font = 'bold 10px monospace';
    ctx.fillText('ALT FT', x, top - 6);
    ctx.fillStyle = t.aglFt < 120 && !t.grounded ? AMBER : GREEN;
    ctx.fillText(`AGL ${Math.round(t.aglFt)}`, x, top + tapeH + 14);

    // Vertical Speed Indicator (VSI) bar + numeric readout to right of alt tape
    const vsiX = x + tapeW + 14;
    const vsiMaxH = 88;
    const vsiNorm = clamp(t.verticalSpeedFpm / 4000, -1, 1);
    const vsiH = vsiNorm * vsiMaxH;
    const vsiColor =
      t.verticalSpeedFpm < -1800 ? CRIMSON : t.verticalSpeedFpm < -400 ? AMBER : CYAN;

    ctx.strokeStyle = CYAN_DIM;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(vsiX, cy - vsiMaxH);
    ctx.lineTo(vsiX, cy + vsiMaxH);
    ctx.stroke();

    ctx.strokeStyle = vsiColor;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(vsiX, cy);
    ctx.lineTo(vsiX, cy - vsiH);
    ctx.stroke();

    ctx.font = '10px monospace';
    ctx.fillStyle = vsiColor;
    const sign = t.verticalSpeedFpm >= 0 ? '+' : '';
    ctx.fillText(`${sign}${Math.round(t.verticalSpeedFpm)} fpm`, x, top + tapeH + 27);

    ctx.restore();
  }

  private drawAlerts(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    t: FlightTelemetry,
    stallStage: StallStage,
  ): void {
    const flash = Math.sin(this.hudTime * 14) > 0;

    // GPWS PULL UP alert: rapid descent with insufficient flare height
    const sinkFps = -t.verticalSpeedFpm / 60;
    const timeToGroundS = sinkFps > 1 ? t.aglFt / sinkFps : 999;
    const gpwsPullUp =
      !t.grounded &&
      t.verticalSpeedFpm < -650 &&
      (timeToGroundS < 3.2 || (t.aglFt < 120 && t.verticalSpeedFpm < -950));

    if (gpwsPullUp && flash) {
      ctx.save();
      const boxW = 190;
      const boxY = cy - 120;
      ctx.fillStyle = 'rgba(180, 18, 42, 0.88)';
      ctx.strokeStyle = CRIMSON;
      ctx.lineWidth = 2;
      ctx.fillRect(cx - boxW * 0.5, boxY, boxW, 28);
      ctx.strokeRect(cx - boxW * 0.5, boxY, boxW, 28);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 14px monospace';
      ctx.textAlign = 'center';
      ctx.fillText('▲ PULL UP ▲', cx, boxY + 19);
      ctx.restore();
    }

    // Stage 2 Active Stall vs Stage 1 Pre-Stall banner
    if (stallStage === 2) {
      ctx.save();
      const boxW = 320;
      const boxY = cy + 96;
      ctx.fillStyle = flash ? 'rgba(200, 20, 48, 0.9)' : 'rgba(120, 12, 28, 0.72)';
      ctx.strokeStyle = CRIMSON;
      ctx.lineWidth = 2;
      ctx.fillRect(cx - boxW * 0.5, boxY, boxW, 38);
      ctx.strokeRect(cx - boxW * 0.5, boxY, boxW, 38);

      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 13px monospace';
      ctx.textAlign = 'center';
      ctx.fillText('STALL // WING SEPARATION', cx, boxY + 16);
      ctx.font = '10px monospace';
      ctx.fillStyle = '#ffd6de';
      ctx.fillText('NOSE DOWN (<12° AoA) OR HOLD [SPACE + CTRL/X]', cx, boxY + 31);
      ctx.restore();
    } else if (stallStage === 1) {
      ctx.save();
      const boxW = 240;
      const boxY = cy + 102;
      ctx.fillStyle = 'rgba(92, 62, 10, 0.76)';
      ctx.strokeStyle = AMBER;
      ctx.lineWidth = 1.4;
      ctx.fillRect(cx - boxW * 0.5, boxY, boxW, 22);
      ctx.strokeRect(cx - boxW * 0.5, boxY, boxW, 22);
      ctx.fillStyle = AMBER;
      ctx.font = 'bold 11px monospace';
      ctx.textAlign = 'center';
      ctx.fillText('CAUTION // PRE-STALL', cx, boxY + 15);
      ctx.restore();
    }
  }

  private drawBottomCluster(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    t: FlightTelemetry,
    ekNormalized: number,
    overheatLockoutS: number,
    circuit: HudCircuitStatus,
  ): void {
    const clusterW = Math.min(760, w - 24);
    const clusterH = 66;
    const left = (w - clusterW) * 0.5;
    const top = h - clusterH - 12;

    ctx.save();
    ctx.fillStyle = PANEL_BG;
    ctx.fillRect(left, top, clusterW, clusterH);
    ctx.strokeStyle = CYAN_DIM;
    ctx.lineWidth = 1;
    ctx.strokeRect(left, top, clusterW, clusterH);

    // Three resource bars: Stamina, Thruster Heat, Kinetic Energy (Ek)
    const barW = Math.floor((clusterW - 48) / 3);
    const barY = top + 20;
    const barH = 10;

    // 1. Stamina
    const stamColor = t.stamina < 0.25 ? AMBER : GREEN;
    this.drawResourceBar(
      ctx,
      left + 12,
      barY,
      barW,
      barH,
      t.stamina,
      stamColor,
      `STAMINA ${Math.round(t.stamina * 100)}%`,
    );

    // 2. Thruster Heat (or Pure Organic indicator on Kit 0)
    const heatX = left + 24 + barW;
    if (t.boosterKitId === 0) {
      this.drawResourceBar(ctx, heatX, barY, barW, barH, 0, CYAN_DIM, 'BOOSTERS: PURE ORGANIC');
    } else if (t.boosterOverheated) {
      const flash = Math.sin(this.hudTime * 16) > 0;
      this.drawResourceBar(
        ctx,
        heatX,
        barY,
        barW,
        barH,
        1,
        flash ? CRIMSON : '#7f1d1d',
        `OVERHEAT LOCKOUT (${overheatLockoutS.toFixed(1)}s)`,
      );
    } else {
      const heatColor = t.boosterHeat > 0.78 ? CRIMSON : t.boosterHeat > 0.5 ? AMBER : CYAN;
      this.drawResourceBar(
        ctx,
        heatX,
        barY,
        barW,
        barH,
        t.boosterHeat,
        heatColor,
        `HEAT ${Math.round(t.boosterHeat * 100)}%`,
      );
    }

    // 3. Kinetic Energy (Ek)
    const ekX = left + 36 + barW * 2;
    this.drawResourceBar(
      ctx,
      ekX,
      barY,
      barW,
      barH,
      ekNormalized,
      MAGENTA,
      `Ek RESERVE ${Math.round(ekNormalized * 100)}%`,
    );

    // Status row below bars
    const kit = BOOSTER_KITS[t.boosterKitId];
    const rowY = top + 49;
    ctx.font = 'bold 11px monospace';
    ctx.textAlign = 'left';
    ctx.fillStyle = CYAN;
    ctx.fillText(
      `STATE: ${t.flightState.toUpperCase()}  |  MODE: ${t.flightMode}  |  CAM: ${t.cameraMode}  |  KIT[${kit.id + 1}]: ${kit.name.toUpperCase()}  |  PAYLOAD: ${Math.round(t.payloadKg)} kg`,
      left + 12,
      rowY,
    );

    // Optional Canyon Run circuit timer / next-gate indicator (top-right of cluster)
    if (circuit.active) {
      const gateDist =
        circuit.nextGateDistanceM !== undefined
          ? ` · NEXT ${Math.round(circuit.nextGateDistanceM)}m`
          : '';
      const circuitText = `CANYON RUN  ${circuit.elapsedS.toFixed(1)}s  GATE ${circuit.currentGate}/${circuit.totalGates}${gateDist}`;
      ctx.fillStyle = MAGENTA;
      ctx.font = 'bold 11px monospace';
      ctx.textAlign = 'right';
      ctx.fillText(circuitText, left + clusterW - 12, top - 8);
    }

    // Compact hotkey hint
    ctx.font = '10px monospace';
    ctx.fillStyle = 'rgba(216, 246, 255, 0.55)';
    ctx.textAlign = 'left';
    ctx.fillText('[H] TUNING  [C] CAM  [M] MODE  [1/2/3] KIT  [G] CIRCUIT  [T] WARP  [R] RESET', left, top - 8);

    ctx.restore();
  }

  private drawResourceBar(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    fraction: number,
    color: string,
    label: string,
  ): void {
    ctx.font = 'bold 10px monospace';
    ctx.textAlign = 'left';
    ctx.fillStyle = color;
    ctx.fillText(label, x, y - 4);

    ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = color;
    ctx.fillRect(x, y, Math.max(0, Math.min(1, fraction)) * w, h);
    ctx.strokeStyle = 'rgba(56, 232, 255, 0.35)';
    ctx.lineWidth = 1;
    ctx.strokeRect(x, y, w, h);
  }

  private projectWorldDirection(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    camera: THREE.PerspectiveCamera,
    w: number,
    h: number,
  ): { x: number; y: number; visible: boolean } {
    this.projVec.copy(origin).addScaledVector(dir, 200).project(camera);
    const visible = this.projVec.z >= -1 && this.projVec.z <= 1;
    return {
      x: (this.projVec.x * 0.5 + 0.5) * w,
      y: (-this.projVec.y * 0.5 + 0.5) * h,
      visible,
    };
  }

  private syncTuningPanel(t: FlightTelemetry): void {
    const roundedPayload = Math.round(t.payloadKg);
    if (Number(this.payloadSlider.value) !== roundedPayload) {
      this.payloadSlider.value = String(roundedPayload);
      this.payloadValueEl.textContent = `${roundedPayload} kg`;
    }
    this.stallReadoutEl.textContent = `DYNAMIC V_STALL: ${t.dynamicStallKts.toFixed(1)} kts`;

    for (const [id, btn] of this.kitButtons) {
      const active = t.boosterKitId === id;
      btn.style.background = active ? 'rgba(56, 232, 255, 0.28)' : 'rgba(15, 23, 42, 0.8)';
      btn.style.borderColor = active ? CYAN : 'rgba(56, 232, 255, 0.3)';
    }

    for (const [zone, btn] of this.zoneButtons) {
      const active = t.zoneId === zone;
      btn.style.background = active ? 'rgba(255, 77, 255, 0.25)' : 'rgba(15, 23, 42, 0.8)';
      btn.style.borderColor = active ? MAGENTA : 'rgba(56, 232, 255, 0.3)';
    }

    const modeLabel: FlightMode = t.flightMode;
    this.modeBtn.textContent = `MODE: ${modeLabel}`;
  }

  private createSliderRow(
    label: string,
    min: number,
    max: number,
    step: number,
    initial: number,
    onChange: (value: number) => void,
  ): { row: HTMLDivElement; slider: HTMLInputElement; valueEl: HTMLSpanElement } {
    const row = document.createElement('div');
    Object.assign(row.style, { marginBottom: '8px' });

    const topRow = document.createElement('div');
    Object.assign(topRow.style, {
      display: 'flex',
      justifyContent: 'space-between',
      marginBottom: '2px',
    });

    const lbl = document.createElement('span');
    lbl.textContent = label;
    const valueEl = document.createElement('span');
    valueEl.style.color = CYAN;
    topRow.appendChild(lbl);
    topRow.appendChild(valueEl);

    const slider = document.createElement('input');
    slider.type = 'range';
    slider.min = String(min);
    slider.max = String(max);
    slider.step = String(step);
    slider.value = String(initial);
    Object.assign(slider.style, {
      width: '100%',
      accentColor: CYAN,
      cursor: 'pointer',
    });
    slider.addEventListener('input', () => {
      onChange(Number(slider.value));
    });

    row.appendChild(topRow);
    row.appendChild(slider);
    return { row, slider, valueEl };
  }

  private makeSectionLabel(text: string): HTMLDivElement {
    const el = document.createElement('div');
    el.textContent = text;
    Object.assign(el.style, {
      color: 'rgba(56, 232, 255, 0.8)',
      fontSize: '10px',
      letterSpacing: '0.05em',
      marginTop: '8px',
      marginBottom: '4px',
    });
    return el;
  }

  private makeButtonGrid(cols: number): HTMLDivElement {
    const grid = document.createElement('div');
    Object.assign(grid.style, {
      display: 'grid',
      gridTemplateColumns: `repeat(${cols}, 1fr)`,
      gap: '4px',
    });
    return grid;
  }

  private makeSmallButton(label: string, onClick: () => void): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = label;
    Object.assign(btn.style, {
      background: 'rgba(15, 23, 42, 0.8)',
      color: '#d8f6ff',
      border: '1px solid rgba(56, 232, 255, 0.3)',
      borderRadius: '4px',
      padding: '4px 6px',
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
