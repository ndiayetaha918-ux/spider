/** Sons entièrement synthétisés : vent, câble, lâcher, réception. Aucun fichier. */
import { cfg } from '../config.ts';
import { clamp, clamp01 } from '../core/math.ts';

/** Niveau général : les sources sont écrites avec de la marge, le limiteur protège les pics. */
const LEVEL = 2.4;

export class Sound {
  muted = false;
  private ctx: BaseAudioContext | null = null;
  private out!: GainNode;
  private noise!: AudioBuffer;
  private windGain!: GainNode;
  private windBand!: BiquadFilterNode;
  private rushGain!: GainNode;
  private pan!: StereoPannerNode;

  /** À appeler depuis un geste du joueur : les navigateurs refusent le son avant. */
  start(): void {
    if (this.ctx) {
      if (this.ctx instanceof AudioContext && this.ctx.state === 'suspended') void this.ctx.resume().catch(() => {});
      return;
    }
    try {
      this.build(new AudioContext({ latencyHint: 'interactive' }));
    } catch {
      this.ctx = null;
    }
  }

  /** Accepte aussi un contexte hors ligne, pour les tests. */
  build(ctx: BaseAudioContext): void {
    this.ctx = ctx;
    const len = ctx.sampleRate * 2;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    let brown = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      brown = (brown + 0.04 * w) / 1.04;
      d[i] = w * 0.35 + brown * 2.2;
    }
    // Raccord sans clic de la boucle.
    for (let i = 0; i < 2000; i++) d[i] = d[i] * (i / 2000) + d[len - 2000 + i] * (1 - i / 2000);

    this.out = ctx.createGain();
    this.out.gain.value = cfg.comfort.volume * LEVEL;
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -10;
    limiter.ratio.value = 8;
    this.out.connect(limiter).connect(ctx.destination);

    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    src.loopEnd = 2 - 2000 / ctx.sampleRate;
    this.windBand = ctx.createBiquadFilter();
    this.windBand.type = 'bandpass';
    this.windBand.Q.value = 0.7;
    this.windBand.frequency.value = 220;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    const high = ctx.createBiquadFilter();
    high.type = 'highpass';
    high.frequency.value = 1900;
    this.rushGain = ctx.createGain();
    this.rushGain.gain.value = 0;
    this.pan = ctx.createStereoPanner();
    src.connect(this.windBand).connect(this.windGain).connect(this.pan);
    src.connect(high).connect(this.rushGain).connect(this.pan);
    this.pan.connect(this.out);
    src.start();
  }

  update(speed: number, turn: number, active: boolean): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const k = clamp01((speed - 5) / 50);
    this.out.gain.setTargetAtTime(this.muted || !active ? 0 : cfg.comfort.volume * LEVEL, t, 0.08);
    this.windGain.gain.setTargetAtTime(0.75 * k * k + 0.02, t, 0.09);
    this.windBand.frequency.setTargetAtTime(170 + 900 * k, t, 0.12);
    this.rushGain.gain.setTargetAtTime(0.1 * k * k * k, t, 0.12);
    this.pan.pan.setTargetAtTime(clamp(-turn * 0.25, -0.6, 0.6), t, 0.15);
  }

  private burst(type: BiquadFilterType, f0: number, f1: number, dur: number, gain: number, q = 1): void {
    const c = this.ctx;
    if (!c) return;
    const t = c.currentTime;
    const s = c.createBufferSource();
    s.buffer = this.noise;
    const f = c.createBiquadFilter();
    f.type = type;
    f.Q.value = q;
    f.frequency.setValueAtTime(f0, t);
    f.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f).connect(g).connect(this.out);
    s.start(t, Math.random() * 1.2, dur + 0.05);
  }

  private tone(type: OscillatorType, f0: number, f1: number, dur: number, gain: number, delay = 0): void {
    const c = this.ctx;
    if (!c) return;
    const t = c.currentTime + delay;
    const o = c.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.out);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  attach(): void {
    this.burst('bandpass', 5200, 900, 0.13, 0.5, 2.2);
    this.tone('triangle', 190, 96, 0.22, 0.22, 0.05);
  }
  release(quality: number): void {
    this.burst('bandpass', 500, 2600, 0.24, 0.16 + 0.3 * quality, 1.2);
    if (quality > 0.7) {
      this.tone('sine', 392, 398, 0.2, 0.1);
      this.tone('sine', 587, 594, 0.3, 0.09, 0.06);
    }
  }
  jump(): void {
    this.burst('bandpass', 420, 1300, 0.14, 0.2);
  }
  land(impact: number): void {
    const k = clamp01(impact / 40);
    this.tone('sine', 120, 42, 0.16 + 0.12 * k, 0.16 + 0.5 * k);
    this.burst('lowpass', 900, 160, 0.14 + 0.1 * k, 0.12 + 0.35 * k);
  }
  miss(): void {
    this.burst('highpass', 3000, 5200, 0.09, 0.1);
  }
}
