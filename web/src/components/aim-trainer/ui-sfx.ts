/**
 * Placeholder UI sounds for menus and the results screen, synthesised with WebAudio
 * (no audio files). Swap these for real samples later; the call sites stay the same.
 */
export class UiSfx {
  private ctx: AudioContext | null = null;
  private out: GainNode | null = null;
  private lastTick = 0;
  private noiseBuf: AudioBuffer | null = null;

  /** `level()` returns 0 when muted, otherwise the master volume (0..1). */
  constructor(private level: () => number) {}

  private ready(): AudioContext | null {
    const vol = this.level();
    if (vol <= 0 || typeof window === "undefined") return null;
    if (!this.ctx) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      try {
        this.ctx = new AC();
      } catch {
        return null;
      }
      this.out = this.ctx.createGain();
      this.out.connect(this.ctx.destination);
    }
    if (this.ctx.state === "suspended") this.ctx.resume().catch(() => {});
    this.out!.gain.value = 0.5 * vol;
    return this.ctx;
  }

  private tone(freq: number, dur: number, opts: { type?: OscillatorType; gain?: number; at?: number; slide?: number } = {}) {
    const ctx = this.ready();
    if (!ctx || !this.out) return;
    const t = ctx.currentTime + (opts.at ?? 0);
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = opts.type ?? "triangle";
    o.frequency.setValueAtTime(freq, t);
    if (opts.slide) o.frequency.exponentialRampToValueAtTime(freq * opts.slide, t + dur);
    const peak = opts.gain ?? 0.2;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.out);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  /** Filtered white noise (whooshes, impacts). */
  private noise(dur: number, o: { freq: number; to?: number; q?: number; gain: number; at?: number; type?: BiquadFilterType }) {
    const ctx = this.ready();
    if (!ctx || !this.out) return;
    if (!this.noiseBuf) {
      this.noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const d = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    const t = ctx.currentTime + (o.at ?? 0);
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = o.type ?? "bandpass";
    f.Q.value = o.q ?? 1.2;
    f.frequency.setValueAtTime(o.freq, t);
    if (o.to) f.frequency.exponentialRampToValueAtTime(o.to, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(o.gain, t + Math.min(0.03, dur / 3));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(this.out);
    src.start(t);
    src.stop(t + dur + 0.02);
  }

  /** Count-up tick; `p` (0..1) raises the pitch as the number climbs. Rate-limited. */
  tick(p: number) {
    const now = performance.now();
    if (now - this.lastTick < 38) return;
    this.lastTick = now;
    const f = 600 + p * p * 1400;
    this.tone(f, 0.03, { type: "square", gain: 0.035 });
    this.tone(f * 2, 0.02, { type: "triangle", gain: 0.03 });
  }

  /** The results card flies in. */
  whoosh() {
    this.noise(0.32, { freq: 300, to: 2600, q: 0.9, gain: 0.09 });
  }

  /** The score lands: low thump, a crack of noise and a bright ring. */
  slam() {
    this.tone(140, 0.28, { type: "sine", gain: 0.42, slide: 0.32 });
    this.noise(0.09, { freq: 1800, q: 0.7, gain: 0.12, type: "lowpass" });
    this.tone(1320, 0.45, { type: "sine", gain: 0.13, at: 0.01 });
    this.tone(1980, 0.3, { type: "sine", gain: 0.05, at: 0.02 });
  }

  /**
   * The grade letter slams in. `level` 0 (F) … 6 (SS): low grades get a dull thud, high grades
   * a brighter hit, S a chord, SS a big chord with a shimmer on top.
   */
  grade(level: number) {
    this.tone(160 - level * 6, 0.3, { type: "sine", gain: 0.4, slide: 0.35 });
    this.noise(0.12, { freq: 900 + level * 400, q: 0.8, gain: 0.08 + level * 0.01 });
    if (level <= 1) {
      this.tone(196, 0.3, { type: "triangle", gain: 0.1, at: 0.02, slide: 0.8 });
      return;
    }
    const base = [392, 440, 523.25, 587.33, 659.25][Math.min(4, level - 2)];
    this.tone(base * 2, 0.35, { type: "triangle", gain: 0.12, at: 0.02 });
    if (level >= 4) this.tone(base * 2.5, 0.4, { type: "triangle", gain: 0.1, at: 0.06 });
    if (level >= 5) {
      this.tone(base * 3, 0.6, { type: "triangle", gain: 0.1, at: 0.1 });
      this.tone(base * 4, 0.7, { type: "sine", gain: 0.06, at: 0.16 });
    }
    if (level >= 6) {
      [1, 1.25, 1.5, 2, 2.5, 3].forEach((k, i) => this.tone(base * 4 * k, 0.5, { type: "sine", gain: 0.035, at: 0.25 + i * 0.06 }));
      this.noise(1.1, { freq: 6000, to: 9000, q: 2, gain: 0.03, at: 0.2 });
    }
  }

  /** A badge / chip stamps down. */
  stamp() {
    this.tone(220, 0.12, { type: "sine", gain: 0.22, slide: 0.5 });
    this.tone(1760, 0.12, { type: "triangle", gain: 0.06, at: 0.01 });
  }

  /** Progress bar filling; `p` 0..1 raises the pitch. Rate-limited with the ticks. */
  fill(p: number) {
    const now = performance.now();
    if (now - this.lastTick < 55) return;
    this.lastTick = now;
    this.tone(500 + p * 1100, 0.05, { type: "triangle", gain: 0.05 });
  }

  /** A stat tile landing. */
  reveal(i = 0) {
    this.tone(420 + i * 40, 0.07, { type: "triangle", gain: 0.09, slide: 1.4 });
  }

  /** The final score settles. */
  ding() {
    this.tone(1320, 0.35, { type: "sine", gain: 0.16 });
    this.tone(1980, 0.25, { type: "sine", gain: 0.05, at: 0.01 });
  }

  /** New personal best. */
  fanfare() {
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => this.tone(f, i === 3 ? 0.6 : 0.16, { type: "triangle", gain: 0.14, at: i * 0.09 }));
    this.tone(2093, 0.5, { type: "sine", gain: 0.04, at: 0.27 });
  }

  /** Percentile bar / rank lands. */
  rank() {
    this.tone(880, 0.12, { type: "triangle", gain: 0.08 });
    this.tone(1175, 0.18, { type: "triangle", gain: 0.08, at: 0.07 });
  }

  /** Moved up a rank tier: brighter, longer than the best-score fanfare. */
  rankUp() {
    [659.25, 783.99, 987.77, 1318.5, 1567.98].forEach((f, i) => this.tone(f, i === 4 ? 0.7 : 0.14, { type: "triangle", gain: 0.13, at: i * 0.08 }));
    [2637, 3136].forEach((f, i) => this.tone(f, 0.4, { type: "sine", gain: 0.035, at: 0.36 + i * 0.06 }));
  }

  /** Passed your best mid-run. */
  beaten() {
    this.tone(1046.5, 0.12, { type: "triangle", gain: 0.1 });
    this.tone(1568, 0.22, { type: "triangle", gain: 0.1, at: 0.08 });
  }

  /** Small UI click (buttons, tabs). */
  click() {
    this.tone(1100, 0.03, { type: "square", gain: 0.035 });
  }

  dispose() {
    this.ctx?.close().catch(() => {});
    this.ctx = null;
    this.out = null;
  }
}
