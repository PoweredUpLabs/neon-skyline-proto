import type { StallStage } from './physics';
import type { FlightTelemetry } from './types';

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function getAudioContextCtor(): typeof AudioContext | null {
  const w = window as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

function makeSoftClipCurve(drive: number): Float32Array<ArrayBuffer> {
  const n = 512;
  const buf = new ArrayBuffer(n * 4);
  const curve = new Float32Array(buf);
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / (n - 1) - 1;
    curve[i] = Math.tanh(drive * x);
  }
  return curve;
}

/**
 * Generates a seamless looping noise buffer by overlapping a short tail crossfade into the start.
 */
function createSeamlessNoiseBuffer(
  ctx: AudioContext,
  durationS: number,
  kind: 'pink' | 'brown',
): AudioBuffer {
  const sampleRate = ctx.sampleRate;
  const length = Math.floor(sampleRate * durationS);
  const xfade = Math.min(Math.floor(sampleRate * 0.1), Math.floor(length * 0.1));
  const total = length + xfade;
  const raw = new Float32Array(total);

  if (kind === 'pink') {
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    for (let i = 0; i < total; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99765 * b0 + white * 0.099046;
      b1 = 0.963 * b1 + white * 0.2965164;
      b2 = 0.57 * b2 + white * 1.0526913;
      raw[i] = clamp((b0 + b1 + b2 + white * 0.1848) * 0.18, -1, 1);
    }
  } else {
    let last = 0;
    for (let i = 0; i < total; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.04 * white) / 1.04;
      raw[i] = clamp(last * 3.2, -1, 1);
    }
  }

  const buffer = ctx.createBuffer(1, length, sampleRate);
  const out = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) {
    out[i] = raw[i]!;
  }
  for (let i = 0; i < xfade; i++) {
    const t = i / xfade;
    out[i] = raw[i]! * t + raw[length + i]! * (1 - t);
  }
  return buffer;
}

/**
 * 100% procedural Web Audio API sound engine for Neon Skyline Prototype.
 * Zero external audio assets; all wind, wingbeats, broadband fighter-jet boosters,
 * chimes, and GPWS alerts are synthesized in real time from FlightTelemetry.
 */
export class FlightAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private preMasterGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private pinkNoiseBuffer: AudioBuffer | null = null;
  private brownNoiseBuffer: AudioBuffer | null = null;

  // Continuous Wind Rush nodes
  private windSource: AudioBufferSourceNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;

  // Multi-Layer Fighter Jet / Afterburner Engine Bus
  private boosterRumbleSource: AudioBufferSourceNode | null = null;
  private boosterRumbleFilter: BiquadFilterNode | null = null;
  private boosterShaper: WaveShaperNode | null = null;
  private boosterRumbleGain: GainNode | null = null;

  private boosterSubOsc: OscillatorNode | null = null;
  private boosterSubGain: GainNode | null = null;

  private boosterRoarSource: AudioBufferSourceNode | null = null;
  private boosterRoarFilter: BiquadFilterNode | null = null;
  private boosterRoarGain: GainNode | null = null;

  private boosterShearSource: AudioBufferSourceNode | null = null;
  private boosterShearFilter: BiquadFilterNode | null = null;
  private boosterShearGain: GainNode | null = null;

  private muted = false;
  private initialized = false;
  private simTime = 0;

  // Edge-detection & alarm cadence timers
  private prevFlapPhase = 0;
  private prevFlapping = false;
  private lastWingbeatTime = -1;
  private prevBoosterActive = false;
  private prevOverheated = false;
  private gpwsTimer = 0;

  /**
   * Lazily initializes or resumes the AudioContext on the first user gesture
   * (click/pointerdown or keydown) to satisfy browser autoplay policies.
   */
  public unlock(): void {
    if (!this.initialized) {
      const Ctor = getAudioContextCtor();
      if (!Ctor) return;
      try {
        this.ctx = new Ctor();
        this.buildGraph(this.ctx);
        this.initialized = true;
      } catch {
        this.ctx = null;
        return;
      }
    }

    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {
        // Ignore autoplay rejection until next user gesture
      });
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public toggleMute(): boolean {
    this.muted = !this.muted;
    this.applyMuteState();
    return this.muted;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    this.applyMuteState();
  }

  private applyMuteState(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const target = this.muted ? 0 : 0.85;
    this.masterGain.gain.setTargetAtTime(target, now, 0.025);
  }

  private buildGraph(ctx: AudioContext): void {
    // Master anti-clipping limiter chain
    this.preMasterGain = ctx.createGain();
    this.preMasterGain.gain.value = 0.9;

    this.compressor = ctx.createDynamicsCompressor();
    this.compressor.threshold.value = -10;
    this.compressor.knee.value = 6;
    this.compressor.ratio.value = 12;
    this.compressor.attack.value = 0.003;
    this.compressor.release.value = 0.12;

    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = this.muted ? 0 : 0.85;

    this.preMasterGain.connect(this.compressor);
    this.compressor.connect(this.masterGain);
    this.masterGain.connect(ctx.destination);

    // Seamless 4-second procedural noise buffers
    this.pinkNoiseBuffer = createSeamlessNoiseBuffer(ctx, 4.0, 'pink');
    this.brownNoiseBuffer = createSeamlessNoiseBuffer(ctx, 4.0, 'brown');

    // --- Wind Rush Bus ---
    this.windSource = ctx.createBufferSource();
    this.windSource.buffer = this.pinkNoiseBuffer;
    this.windSource.loop = true;

    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.frequency.value = 260;
    this.windFilter.Q.value = 1.35;

    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;

    this.windSource.connect(this.windFilter);
    this.windFilter.connect(this.windGain);
    this.windGain.connect(this.preMasterGain);
    this.windSource.start();

    // --- Layer 1: Sub-Bass Afterburner Rumble (Brown Noise + Soft Clip + Sine Sub) ---
    this.boosterRumbleSource = ctx.createBufferSource();
    this.boosterRumbleSource.buffer = this.brownNoiseBuffer;
    this.boosterRumbleSource.loop = true;
    this.boosterRumbleSource.playbackRate.value = 0.85;

    this.boosterRumbleFilter = ctx.createBiquadFilter();
    this.boosterRumbleFilter.type = 'lowpass';
    this.boosterRumbleFilter.frequency.value = 95;
    this.boosterRumbleFilter.Q.value = 0.65;

    this.boosterShaper = ctx.createWaveShaper();
    this.boosterShaper.curve = makeSoftClipCurve(2.2);
    this.boosterShaper.oversample = '2x';

    this.boosterRumbleGain = ctx.createGain();
    this.boosterRumbleGain.gain.value = 0;

    this.boosterRumbleSource.connect(this.boosterRumbleFilter);
    this.boosterRumbleFilter.connect(this.boosterShaper);
    this.boosterShaper.connect(this.boosterRumbleGain);
    this.boosterRumbleGain.connect(this.preMasterGain);
    this.boosterRumbleSource.start();

    this.boosterSubOsc = ctx.createOscillator();
    this.boosterSubOsc.type = 'sine';
    this.boosterSubOsc.frequency.value = 38;

    this.boosterSubGain = ctx.createGain();
    this.boosterSubGain.gain.value = 0;

    this.boosterSubOsc.connect(this.boosterSubGain);
    this.boosterSubGain.connect(this.preMasterGain);
    this.boosterSubOsc.start();

    // --- Layer 2: Broadband Jet Exhaust Roar (Primary Fighter Jet Sound) ---
    this.boosterRoarSource = ctx.createBufferSource();
    this.boosterRoarSource.buffer = this.pinkNoiseBuffer;
    this.boosterRoarSource.loop = true;
    this.boosterRoarSource.playbackRate.value = 1.07;

    this.boosterRoarFilter = ctx.createBiquadFilter();
    this.boosterRoarFilter.type = 'lowpass';
    this.boosterRoarFilter.frequency.value = 380;
    this.boosterRoarFilter.Q.value = 0.55;

    this.boosterRoarGain = ctx.createGain();
    this.boosterRoarGain.gain.value = 0;

    this.boosterRoarSource.connect(this.boosterRoarFilter);
    this.boosterRoarFilter.connect(this.boosterRoarGain);
    this.boosterRoarGain.connect(this.preMasterGain);
    this.boosterRoarSource.start();

    // --- Layer 3: Supersonic Exhaust Air Shear / Hot Jet Hiss ---
    this.boosterShearSource = ctx.createBufferSource();
    this.boosterShearSource.buffer = this.pinkNoiseBuffer;
    this.boosterShearSource.loop = true;
    this.boosterShearSource.playbackRate.value = 0.93;

    this.boosterShearFilter = ctx.createBiquadFilter();
    this.boosterShearFilter.type = 'bandpass';
    this.boosterShearFilter.frequency.value = 1400;
    this.boosterShearFilter.Q.value = 0.65;

    this.boosterShearGain = ctx.createGain();
    this.boosterShearGain.gain.value = 0;

    this.boosterShearSource.connect(this.boosterShearFilter);
    this.boosterShearFilter.connect(this.boosterShearGain);
    this.boosterShearGain.connect(this.preMasterGain);
    this.boosterShearSource.start();
  }

  /**
   * Updates continuous synthesis buses and checks discrete flight audio triggers.
   */
  public update(telemetry: FlightTelemetry, _stallStage: StallStage, dt: number): void {
    this.simTime += dt;
    if (!this.ctx || !this.preMasterGain || this.ctx.state !== 'running') {
      this.prevFlapPhase = telemetry.flapPhase;
      this.prevFlapping =
        telemetry.flightState === 'FlappingAscent' ||
        telemetry.flightState === 'PostStallHover';
      this.prevBoosterActive =
        telemetry.boosterThrottle > 0.12 &&
        telemetry.boosterKitId !== 0 &&
        !telemetry.boosterOverheated;
      this.prevOverheated = telemetry.boosterOverheated;
      return;
    }

    const now = this.ctx.currentTime;

    // 1. Wind Rush: scales smoothly with V_ias + flare & high-speed dive spikes
    this.updateWindRush(telemetry, now);

    // 2. Organic Wingbeat Thumps on FlappingAscent / PostStallHover downstrokes
    this.updateWingbeats(telemetry, now);

    // 3. Broadband Fighter-Jet / Afterburner Roar
    this.updateBoosterRoar(telemetry, now);

    // 4. GPWS Dive Alert Only (stall alarms removed for dragon vertical freedom)
    this.updateAlarms(telemetry, dt, now);
  }

  private updateWindRush(t: FlightTelemetry, now: number): void {
    if (!this.windFilter || !this.windGain) return;

    const speedNorm = clamp(t.iasKts / 285, 0, 1);
    const flareSpike = clamp(t.wingFlare, 0, 1);
    const diveFactor =
      t.iasKts > 165 && t.verticalSpeedFpm < -1100
        ? clamp((-t.verticalSpeedFpm - 1100) / 2200, 0, 1) *
          clamp((t.iasKts - 165) / 100, 0, 1)
        : 0;

    const baseCutoff = 220 + Math.pow(speedNorm, 1.35) * 1550;
    const cutoff = clamp(baseCutoff + flareSpike * 480 + diveFactor * 320, 180, 2800);
    const q = 1.2 + flareSpike * 0.65;

    let gain = Math.pow(speedNorm, 1.45) * 0.22 + flareSpike * 0.12 + diveFactor * 0.08;
    if (t.grounded && t.iasKts < 8) {
      gain = 0;
    }

    this.windFilter.frequency.setTargetAtTime(cutoff, now, 0.04);
    this.windFilter.Q.setTargetAtTime(q, now, 0.05);
    this.windGain.gain.setTargetAtTime(clamp(gain, 0, 0.38), now, 0.04);
  }

  private updateWingbeats(t: FlightTelemetry, now: number): void {
    const isFlapping =
      t.flightState === 'FlappingAscent' || t.flightState === 'PostStallHover';
    const phase = t.flapPhase;

    if (isFlapping) {
      const wrapped = phase < this.prevFlapPhase - 0.5;
      const crossedDownstroke = this.prevFlapPhase < 0.04 && phase >= 0.04;
      const justStarted = !this.prevFlapping;

      if (
        (justStarted || wrapped || crossedDownstroke) &&
        this.simTime - this.lastWingbeatTime >= 0.18
      ) {
        this.triggerWingbeat(t.flightState === 'PostStallHover', now);
        this.lastWingbeatTime = this.simTime;
      }
    }

    this.prevFlapPhase = phase;
    this.prevFlapping = isFlapping;
  }

  private triggerWingbeat(isHover: boolean, now: number): void {
    if (!this.ctx || !this.preMasterGain || !this.pinkNoiseBuffer) return;

    // Low-frequency pitched membrane thump
    const thumpOsc = this.ctx.createOscillator();
    const thumpGain = this.ctx.createGain();
    thumpOsc.type = 'triangle';
    const startFreq = isHover ? 112 : 94;
    const endFreq = isHover ? 42 : 35;
    thumpOsc.frequency.setValueAtTime(startFreq, now);
    thumpOsc.frequency.exponentialRampToValueAtTime(endFreq, now + 0.15);

    thumpGain.gain.setValueAtTime(0.0001, now);
    thumpGain.gain.linearRampToValueAtTime(isHover ? 0.24 : 0.28, now + 0.012);
    thumpGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.19);

    thumpOsc.connect(thumpGain);
    thumpGain.connect(this.preMasterGain);
    thumpOsc.start(now);
    thumpOsc.stop(now + 0.21);

    // Soft air displacement whoosh
    const whoosh = this.ctx.createBufferSource();
    whoosh.buffer = this.pinkNoiseBuffer;
    const whooshFilter = this.ctx.createBiquadFilter();
    whooshFilter.type = 'bandpass';
    whooshFilter.frequency.setValueAtTime(isHover ? 380 : 320, now);
    whooshFilter.frequency.exponentialRampToValueAtTime(170, now + 0.2);
    whooshFilter.Q.value = 0.9;

    const whooshGain = this.ctx.createGain();
    whooshGain.gain.setValueAtTime(0.0001, now);
    whooshGain.gain.linearRampToValueAtTime(0.11, now + 0.028);
    whooshGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);

    whoosh.connect(whooshFilter);
    whooshFilter.connect(whooshGain);
    whooshGain.connect(this.preMasterGain);
    whoosh.start(now);
    whoosh.stop(now + 0.24);
  }

  private updateBoosterRoar(t: FlightTelemetry, now: number): void {
    if (
      !this.boosterRumbleFilter ||
      !this.boosterRumbleGain ||
      !this.boosterSubOsc ||
      !this.boosterSubGain ||
      !this.boosterRoarFilter ||
      !this.boosterRoarGain ||
      !this.boosterShearFilter ||
      !this.boosterShearGain
    ) {
      return;
    }

    // Overheat flameout cut on rising edge
    if (t.boosterOverheated && !this.prevOverheated && t.boosterKitId !== 0) {
      this.triggerOverheatDropoff(now);
    }
    this.prevOverheated = t.boosterOverheated;

    // Kit 0 (Pure Organic) has zero saddle boosters -> completely silent
    if (t.boosterKitId === 0) {
      this.prevBoosterActive = false;
      this.boosterRumbleGain.gain.setTargetAtTime(0, now, 0.03);
      this.boosterSubGain.gain.setTargetAtTime(0, now, 0.03);
      this.boosterRoarGain.gain.setTargetAtTime(0, now, 0.03);
      this.boosterShearGain.gain.setTargetAtTime(0, now, 0.03);
      return;
    }

    const throttle = clamp(t.boosterThrottle, 0, 1);
    const heat = clamp(t.boosterHeat, 0, 1);
    const isOverclocked = t.boosterKitId === 2;
    const boosterActive = throttle > 0.12 && !t.boosterOverheated;

    // Layer 4: Afterburner Ignition WHUMP / BOOM transient on throttle engagement
    if (boosterActive && !this.prevBoosterActive) {
      this.triggerAfterburnerIgnition(isOverclocked, now);
    }
    this.prevBoosterActive = boosterActive;

    const tierScale = isOverclocked ? 1.0 : 0.72;
    const speedRatio = clamp(t.iasKts / 285, 0, 1);

    // Layer 1: Deep brown-noise rumble + clean low sine sub-weight (zero sawtooth buzz)
    const rumbleCutoff = 95 + throttle * (isOverclocked ? 195 : 115) + heat * 40;
    const subFreq = 38 + throttle * (isOverclocked ? 16 : 12);

    // Layer 2: Broadband fighter-jet exhaust roar
    const roarCutoff = 380 + throttle * (isOverclocked ? 3420 : 1820) + heat * 350;

    // Layer 3: Supersonic exhaust air shear
    const shearCutoff = clamp(
      1400 + throttle * (isOverclocked ? 1900 : 1250) + speedRatio * 450,
      1200,
      3800,
    );

    const active = throttle > 0.01;
    const rumbleGain = active ? throttle * 0.26 * tierScale : 0;
    const subGain = active ? clamp(throttle * 0.055 * tierScale, 0, 0.055) : 0;
    const roarGain = active ? throttle * 0.28 * tierScale : 0;
    const shearGain = active ? throttle * (isOverclocked ? 0.18 : 0.11) : 0;

    this.boosterRumbleFilter.frequency.setTargetAtTime(rumbleCutoff, now, 0.045);
    this.boosterRumbleGain.gain.setTargetAtTime(rumbleGain, now, 0.04);

    this.boosterSubOsc.frequency.setTargetAtTime(subFreq, now, 0.04);
    this.boosterSubGain.gain.setTargetAtTime(subGain, now, 0.04);

    this.boosterRoarFilter.frequency.setTargetAtTime(roarCutoff, now, 0.045);
    this.boosterRoarGain.gain.setTargetAtTime(roarGain, now, 0.04);

    this.boosterShearFilter.frequency.setTargetAtTime(shearCutoff, now, 0.045);
    this.boosterShearGain.gain.setTargetAtTime(shearGain, now, 0.045);
  }

  private triggerAfterburnerIgnition(isOverclocked: boolean, now: number): void {
    if (!this.ctx || !this.preMasterGain || !this.brownNoiseBuffer) return;

    // Visceral low-frequency ignition pressure punch (78 -> 30 Hz)
    const boomOsc = this.ctx.createOscillator();
    const boomGain = this.ctx.createGain();
    boomOsc.type = 'sine';
    boomOsc.frequency.setValueAtTime(78, now);
    boomOsc.frequency.exponentialRampToValueAtTime(30, now + 0.3);

    boomGain.gain.setValueAtTime(0.0001, now);
    boomGain.gain.linearRampToValueAtTime(isOverclocked ? 0.24 : 0.17, now + 0.018);
    boomGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.32);

    boomOsc.connect(boomGain);
    boomGain.connect(this.preMasterGain);
    boomOsc.start(now);
    boomOsc.stop(now + 0.34);

    // Sub-bass brown-noise ignition burst (260 Hz lowpass)
    const blast = this.ctx.createBufferSource();
    blast.buffer = this.brownNoiseBuffer;

    const blastFilter = this.ctx.createBiquadFilter();
    blastFilter.type = 'lowpass';
    blastFilter.frequency.setValueAtTime(260, now);
    blastFilter.frequency.exponentialRampToValueAtTime(110, now + 0.3);

    const blastGain = this.ctx.createGain();
    blastGain.gain.setValueAtTime(0.0001, now);
    blastGain.gain.linearRampToValueAtTime(isOverclocked ? 0.22 : 0.15, now + 0.02);
    blastGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.32);

    blast.connect(blastFilter);
    blastFilter.connect(blastGain);
    blastGain.connect(this.preMasterGain);
    blast.start(now);
    blast.stop(now + 0.34);
  }

  private triggerOverheatDropoff(now: number): void {
    if (!this.ctx || !this.preMasterGain || !this.pinkNoiseBuffer) return;

    // Deep sub flameout drop (zero turbine sawtooth whine)
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(120, now);
    osc.frequency.exponentialRampToValueAtTime(38, now + 0.42);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 420;

    gain.gain.setValueAtTime(0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.44);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.preMasterGain);
    osc.start(now);
    osc.stop(now + 0.46);

    // Thermal pressure vent hiss
    const hiss = this.ctx.createBufferSource();
    hiss.buffer = this.pinkNoiseBuffer;
    const hissFilter = this.ctx.createBiquadFilter();
    hissFilter.type = 'highpass';
    hissFilter.frequency.value = 1800;
    const hissGain = this.ctx.createGain();
    hissGain.gain.setValueAtTime(0.0001, now);
    hissGain.gain.linearRampToValueAtTime(0.14, now + 0.02);
    hissGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.38);

    hiss.connect(hissFilter);
    hissFilter.connect(hissGain);
    hissGain.connect(this.preMasterGain);
    hiss.start(now);
    hiss.stop(now + 0.4);
  }

  /**
   * Crisp harmonic synth arpeggio chime on Canyon Run gate pass (Scale-Bus Gate Sync).
   */
  public playGateChime(lapCompleted = false): void {
    if (!this.ctx || !this.preMasterGain || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const notes = lapCompleted
      ? [523.25, 659.25, 783.99, 1046.5] // C5 - E5 - G5 - C6
      : [523.25, 659.25, 783.99]; // C5 - E5 - G5
    const stepS = 0.055;
    const decayS = lapCompleted ? 0.42 : 0.28;

    notes.forEach((freq, idx) => {
      if (!this.ctx || !this.preMasterGain) return;
      const t0 = now + idx * stepS;

      const osc = this.ctx.createOscillator();
      const overtone = this.ctx.createOscillator();
      const gain = this.ctx.createGain();

      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t0);

      overtone.type = 'sine';
      overtone.frequency.setValueAtTime(freq * 2, t0);

      const overtoneGain = this.ctx.createGain();
      overtoneGain.gain.value = 0.25;

      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.linearRampToValueAtTime(0.16, t0 + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + decayS);

      osc.connect(gain);
      overtone.connect(overtoneGain);
      overtoneGain.connect(gain);
      gain.connect(this.preMasterGain);

      osc.start(t0);
      overtone.start(t0);
      osc.stop(t0 + decayS + 0.02);
      overtone.stop(t0 + decayS + 0.02);
    });
  }

  private updateAlarms(
    t: FlightTelemetry,
    dt: number,
    now: number,
  ): void {
    // GPWS PULL UP check only for rapid low-altitude dives
    const sinkFps = -t.verticalSpeedFpm / 60;
    const timeToGroundS = sinkFps > 1 ? t.aglFt / sinkFps : 999;
    const gpwsPullUp =
      !t.grounded &&
      t.verticalSpeedFpm < -1400 &&
      timeToGroundS < 2.2;

    if (gpwsPullUp) {
      this.gpwsTimer -= dt;
      if (this.gpwsTimer <= 0) {
        this.triggerGpwsBeep(now);
        this.gpwsTimer = 0.34;
      }
    } else {
      this.gpwsTimer = 0;
    }
  }

  private triggerGpwsBeep(now: number): void {
    if (!this.ctx || !this.preMasterGain) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(1320, now);
    osc.frequency.setValueAtTime(1680, now + 0.075);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 3200;

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.095, now + 0.005);
    gain.gain.setValueAtTime(0.095, now + 0.13);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.17);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.preMasterGain);
    osc.start(now);
    osc.stop(now + 0.18);
  }
}
