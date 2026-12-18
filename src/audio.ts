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

/**
 * 100% procedural Web Audio API sound engine for Neon Skyline Prototype.
 * Zero external audio assets; all wind, wingbeats, boosters, chimes, and
 * cockpit/dragon alarms are synthesized in real time from FlightTelemetry.
 */
export class FlightAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private preMasterGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  // Continuous Wind Rush nodes
  private windSource: AudioBufferSourceNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;

  // Continuous Saddle Booster Roar nodes (dual-layer saw + filtered noise)
  private boosterOsc: OscillatorNode | null = null;
  private boosterOscFilter: BiquadFilterNode | null = null;
  private boosterOscGain: GainNode | null = null;
  private boosterNoise: AudioBufferSourceNode | null = null;
  private boosterNoiseFilter: BiquadFilterNode | null = null;
  private boosterNoiseGain: GainNode | null = null;

  private muted = false;
  private initialized = false;
  private simTime = 0;

  // Edge-detection & alarm cadence timers
  private prevFlapPhase = 0;
  private prevFlapping = false;
  private lastWingbeatTime = -1;
  private prevOverheated = false;
  private stallTimer = 0;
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

    // 2-second procedural noise buffer (pink-tinted white noise)
    const sampleRate = ctx.sampleRate;
    const length = Math.floor(sampleRate * 2);
    const buffer = ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99765 * b0 + white * 0.099046;
      b1 = 0.963 * b1 + white * 0.2965164;
      b2 = 0.57 * b2 + white * 1.0526913;
      data[i] = clamp((b0 + b1 + b2 + white * 0.1848) * 0.18, -1, 1);
    }
    this.noiseBuffer = buffer;

    // --- Wind Rush Bus ---
    this.windSource = ctx.createBufferSource();
    this.windSource.buffer = buffer;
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

    // --- Saddle Booster Roar Bus (Dual-layer saw + filtered noise) ---
    this.boosterOsc = ctx.createOscillator();
    this.boosterOsc.type = 'sawtooth';
    this.boosterOsc.frequency.value = 62;

    this.boosterOscFilter = ctx.createBiquadFilter();
    this.boosterOscFilter.type = 'lowpass';
    this.boosterOscFilter.frequency.value = 420;
    this.boosterOscFilter.Q.value = 2.4;

    this.boosterOscGain = ctx.createGain();
    this.boosterOscGain.gain.value = 0;

    this.boosterOsc.connect(this.boosterOscFilter);
    this.boosterOscFilter.connect(this.boosterOscGain);
    this.boosterOscGain.connect(this.preMasterGain);
    this.boosterOsc.start();

    this.boosterNoise = ctx.createBufferSource();
    this.boosterNoise.buffer = buffer;
    this.boosterNoise.loop = true;

    this.boosterNoiseFilter = ctx.createBiquadFilter();
    this.boosterNoiseFilter.type = 'bandpass';
    this.boosterNoiseFilter.frequency.value = 500;
    this.boosterNoiseFilter.Q.value = 1.1;

    this.boosterNoiseGain = ctx.createGain();
    this.boosterNoiseGain.gain.value = 0;

    this.boosterNoise.connect(this.boosterNoiseFilter);
    this.boosterNoiseFilter.connect(this.boosterNoiseGain);
    this.boosterNoiseGain.connect(this.preMasterGain);
    this.boosterNoise.start();
  }

  /**
   * Updates continuous synthesis buses and checks discrete flight audio triggers.
   */
  public update(telemetry: FlightTelemetry, stallStage: StallStage, dt: number): void {
    this.simTime += dt;
    if (!this.ctx || !this.preMasterGain || this.ctx.state !== 'running') {
      this.prevFlapPhase = telemetry.flapPhase;
      this.prevFlapping =
        telemetry.flightState === 'FlappingAscent' ||
        telemetry.flightState === 'PostStallHover';
      this.prevOverheated = telemetry.boosterOverheated;
      return;
    }

    const now = this.ctx.currentTime;

    // 1. Wind Rush: scales smoothly with V_ias + flare & high-speed dive spikes
    this.updateWindRush(telemetry, now);

    // 2. Organic Wingbeat Thumps on FlappingAscent / PostStallHover downstrokes
    this.updateWingbeats(telemetry, now);

    // 3. Saddle Booster Roar: kit-tier scaled, heat shimmer, overheat dropoff
    this.updateBoosterRoar(telemetry, now);

    // 4. Multi-Stage Stall & GPWS Alarms
    this.updateAlarms(telemetry, stallStage, dt, now);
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

    let gain = Math.pow(speedNorm, 1.45) * 0.24 + flareSpike * 0.13 + diveFactor * 0.08;
    if (t.grounded && t.iasKts < 8) {
      gain = 0;
    }

    this.windFilter.frequency.setTargetAtTime(cutoff, now, 0.04);
    this.windFilter.Q.setTargetAtTime(q, now, 0.05);
    this.windGain.gain.setTargetAtTime(clamp(gain, 0, 0.42), now, 0.04);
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
    if (!this.ctx || !this.preMasterGain || !this.noiseBuffer) return;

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
    whoosh.buffer = this.noiseBuffer;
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
      !this.boosterOsc ||
      !this.boosterOscFilter ||
      !this.boosterOscGain ||
      !this.boosterNoiseFilter ||
      !this.boosterNoiseGain
    ) {
      return;
    }

    // Overheat lockout spool-down / thermal vent cue on rising edge
    if (t.boosterOverheated && !this.prevOverheated && t.boosterKitId !== 0) {
      this.triggerOverheatDropoff(now);
    }
    this.prevOverheated = t.boosterOverheated;

    // Kit 0 (Pure Organic) has zero saddle boosters -> completely silent
    if (t.boosterKitId === 0) {
      this.boosterOscGain.gain.setTargetAtTime(0, now, 0.03);
      this.boosterNoiseGain.gain.setTargetAtTime(0, now, 0.03);
      return;
    }

    const throttle = clamp(t.boosterThrottle, 0, 1);
    const heat = clamp(t.boosterHeat, 0, 1);
    const isOverclocked = t.boosterKitId === 2;

    const tierGainScale = isOverclocked ? 1.0 : 0.62;
    const baseFreq = isOverclocked ? 84 : 60;
    const shimmer = heat * 26 + Math.sin(this.simTime * 26) * heat * 5.5;
    const oscFreq = baseFreq + throttle * (isOverclocked ? 48 : 30) + shimmer;

    const oscCutoff =
      (isOverclocked ? 560 : 380) + throttle * (isOverclocked ? 1150 : 680) + heat * 350;
    const noiseCutoff =
      (isOverclocked ? 620 : 420) + throttle * (isOverclocked ? 1400 : 850) + heat * 400;

    const oscGain = throttle > 0.01 ? throttle * 0.16 * tierGainScale : 0;
    const noiseGain = throttle > 0.01 ? throttle * 0.22 * tierGainScale : 0;

    this.boosterOsc.frequency.setTargetAtTime(oscFreq, now, 0.035);
    this.boosterOscFilter.frequency.setTargetAtTime(oscCutoff, now, 0.04);
    this.boosterOscGain.gain.setTargetAtTime(oscGain, now, 0.035);

    this.boosterNoiseFilter.frequency.setTargetAtTime(noiseCutoff, now, 0.04);
    this.boosterNoiseGain.gain.setTargetAtTime(noiseGain, now, 0.035);
  }

  private triggerOverheatDropoff(now: number): void {
    if (!this.ctx || !this.preMasterGain || !this.noiseBuffer) return;

    // Turbine spool-down whine
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(340, now);
    osc.frequency.exponentialRampToValueAtTime(75, now + 0.45);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 950;

    gain.gain.setValueAtTime(0.11, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.46);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.preMasterGain);
    osc.start(now);
    osc.stop(now + 0.48);

    // Thermal pressure vent hiss
    const hiss = this.ctx.createBufferSource();
    hiss.buffer = this.noiseBuffer;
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
    stallStage: StallStage,
    dt: number,
    now: number,
  ): void {
    // GPWS PULL UP check (matches HUD logic)
    const sinkFps = -t.verticalSpeedFpm / 60;
    const timeToGroundS = sinkFps > 1 ? t.aglFt / sinkFps : 999;
    const gpwsPullUp =
      !t.grounded &&
      t.verticalSpeedFpm < -650 &&
      (timeToGroundS < 3.2 || (t.aglFt < 120 && t.verticalSpeedFpm < -950));

    if (gpwsPullUp) {
      this.gpwsTimer -= dt;
      if (this.gpwsTimer <= 0) {
        this.triggerGpwsBeep(now);
        this.gpwsTimer = 0.34;
      }
    } else {
      this.gpwsTimer = 0;
    }

    if (stallStage === 2) {
      this.stallTimer -= dt;
      if (this.stallTimer <= 0) {
        this.triggerStallStage2Alarm(now);
        this.stallTimer = 0.24;
      }
    } else if (stallStage === 1) {
      this.stallTimer -= dt;
      if (this.stallTimer <= 0) {
        this.triggerStallStage1Chime(now);
        this.stallTimer = 0.48;
      }
    } else {
      this.stallTimer = 0;
    }
  }

  private triggerStallStage1Chime(now: number): void {
    if (!this.ctx || !this.preMasterGain) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(680, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.09, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.095);

    osc.connect(gain);
    gain.connect(this.preMasterGain);
    osc.start(now);
    osc.stop(now + 0.11);
  }

  private triggerStallStage2Alarm(now: number): void {
    if (!this.ctx || !this.preMasterGain) return;
    const freqs = [880, 1174.66];
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 2800;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.11, now + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);

    filter.connect(gain);
    gain.connect(this.preMasterGain);

    for (const f of freqs) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(f, now);
      osc.connect(filter);
      osc.start(now);
      osc.stop(now + 0.13);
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
