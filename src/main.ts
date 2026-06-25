/* ═══════════════════════════════════════════════════════════════
   SOUNDSCAPE — Ambient Sound Mixer
   Core application: Sound engine, visualizer, FPS system, UI
   ═══════════════════════════════════════════════════════════════ */

// ─── Types ───────────────────────────────────────────────────

interface PresetSoundState {
  id: string;
  volume: number;
  active: boolean;
}

interface Preset {
  name: string;
  timestamp: number;
  sounds: PresetSoundState[];
}

interface SoundInstance {
  id: string;
  /** The gain node that connects to the master bus.
   *  start() connects it to master; stop() disconnects it. */
  outputGain: GainNode;
  isPlaying: boolean;
  /** All AudioNode refs — kept alive to prevent GC */
  nodes: AudioNode[];
  start(masterIn: AudioNode): void;
  stop(): void;
  setVolume(v: number): void;
  /** Cancel any scheduled timeouts/intervals */
  cleanup?(): void;
}

// ─── Noise Buffer Generators ────────────────────────────────

function createPinkNoiseBuffer(ctx: AudioContext, duration = 2): AudioBuffer {
  const sr = ctx.sampleRate;
  const len = Math.floor(sr * duration);
  const buf = ctx.createBuffer(1, len, sr);
  const data = buf.getChannelData(0);
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  for (let i = 0; i < len; i++) {
    const w = Math.random() * 2 - 1;
    b0 = 0.99886 * b0 + w * 0.0555179;
    b1 = 0.99332 * b1 + w * 0.0750759;
    b2 = 0.96900 * b2 + w * 0.1538520;
    b3 = 0.86650 * b3 + w * 0.3104856;
    b4 = 0.55000 * b4 + w * 0.5329522;
    b5 = -0.7616 * b5 - w * 0.0168980;
    data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
    b6 = w * 0.115926;
  }
  return buf;
}

function createWhiteNoiseBuffer(ctx: AudioContext, duration = 2): AudioBuffer {
  const sr = ctx.sampleRate;
  const len = Math.floor(sr * duration);
  const buf = ctx.createBuffer(1, len, sr);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  return buf;
}

/** Cached noise buffers per AudioContext. */
const noiseCache = new WeakMap<AudioContext, { pink: AudioBuffer; white: AudioBuffer }>();

function getNoise(ctx: AudioContext): { pink: AudioBuffer; white: AudioBuffer } {
  let cached = noiseCache.get(ctx);
  if (!cached) {
    cached = { pink: createPinkNoiseBuffer(ctx), white: createWhiteNoiseBuffer(ctx) };
    noiseCache.set(ctx, cached);
  }
  return cached;
}

// ─── Sound Factory Functions ────────────────────────────────

interface SoundFactory {
  id: string;
  /** Build the full AudioNode chain and return a SoundInstance.
   *  All oscillator / buffer sources are started immediately here
   *  and kept alive — start/stop only toggle the output connection. */
  create(ctx: AudioContext): SoundInstance;
}

// ── 1. Rain ─────────────────────────────────────────────────

function createRainSound(ctx: AudioContext): SoundInstance {
  const noise = getNoise(ctx);

  const outputGain = ctx.createGain();
  outputGain.gain.value = 0;

  const bandpass = ctx.createBiquadFilter();
  bandpass.type = 'bandpass';
  bandpass.frequency.value = 200;
  bandpass.Q.value = 0.8;

  const lowpass = ctx.createBiquadFilter();
  lowpass.type = 'lowpass';
  lowpass.frequency.value = 3000;

  const src = ctx.createBufferSource();
  src.buffer = noise.pink;
  src.loop = true;

  src.connect(bandpass);
  bandpass.connect(lowpass);
  lowpass.connect(outputGain);
  src.start();

  // LFO on gain for subtle volume variation
  const lfoGain = ctx.createGain();
  lfoGain.gain.value = 0.15;
  const lfo = ctx.createOscillator();
  lfo.type = 'sine';
  lfo.frequency.value = 0.4;
  lfo.connect(lfoGain);
  lfoGain.connect(outputGain.gain);
  lfo.start();

  return {
    id: 'rain',
    outputGain,
    isPlaying: false,
    nodes: [outputGain, bandpass, lowpass, src, lfo, lfoGain],
    start(m) { outputGain.connect(m); outputGain.gain.setValueAtTime(0.5, ctx.currentTime); this.isPlaying = true; },
    stop()  { try { outputGain.disconnect(); } catch (_) {} outputGain.gain.value = 0; this.isPlaying = false; },
    setVolume(v) { outputGain.gain.value = v * 0.7; },
  };
}

// ── 2. Forest ───────────────────────────────────────────────

function createForestSound(ctx: AudioContext): SoundInstance {
  const outputGain = ctx.createGain();
  outputGain.gain.value = 0;

  const freqs = [390, 780, 1180];
  const allNodes: AudioNode[] = [outputGain];

  freqs.forEach((freq) => {
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = freq;

    const oGain = ctx.createGain();
    oGain.gain.value = 0.12 / freqs.length;

    // Slow LFO on frequency
    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = 0.08 + Math.random() * 0.25;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = freq * 0.05;

    lfo.connect(lfoGain);
    lfoGain.connect(osc.frequency);
    lfo.start();

    osc.connect(oGain);
    oGain.connect(outputGain);
    osc.start();

    allNodes.push(osc, oGain, lfo, lfoGain);
  });

  return {
    id: 'forest',
    outputGain,
    isPlaying: false,
    nodes: allNodes,
    start(m) { outputGain.connect(m); outputGain.gain.setValueAtTime(0.4, ctx.currentTime); this.isPlaying = true; },
    stop()  { try { outputGain.disconnect(); } catch (_) {} outputGain.gain.value = 0; this.isPlaying = false; },
    setVolume(v) { outputGain.gain.value = v * 0.4; },
  };
}

// ── 3. Ocean ────────────────────────────────────────────────

function createOceanSound(ctx: AudioContext): SoundInstance {
  const noise = getNoise(ctx);

  const outputGain = ctx.createGain();
  outputGain.gain.value = 0;

  const lowpass = ctx.createBiquadFilter();
  lowpass.type = 'lowpass';
  lowpass.frequency.value = 500;

  const src = ctx.createBufferSource();
  src.buffer = noise.white;
  src.loop = true;
  src.connect(lowpass);
  lowpass.connect(outputGain);
  src.start();

  // Wave LFO at 0.08 Hz
  const lfoGain = ctx.createGain();
  lfoGain.gain.value = 0.35;
  const lfo = ctx.createOscillator();
  lfo.type = 'sine';
  lfo.frequency.value = 0.08;
  const offset = ctx.createConstantSource();
  offset.offset.value = 0.4;
  lfo.connect(lfoGain);
  lfoGain.connect(outputGain.gain);
  offset.connect(outputGain.gain);
  lfo.start();
  offset.start();

  return {
    id: 'ocean',
    outputGain,
    isPlaying: false,
    nodes: [outputGain, lowpass, src, lfo, lfoGain, offset],
    start(m) {
      outputGain.connect(m);
      offset.offset.value = 0.4;
      lfoGain.gain.value = 0.35;
      outputGain.gain.value = 0.5;
      this.isPlaying = true;
    },
    stop() {
      try { outputGain.disconnect(); } catch (_) {}
      outputGain.gain.value = 0;
      this.isPlaying = false;
    },
    setVolume(v) {
      offset.offset.value = v * 0.3 + 0.1;
      lfoGain.gain.value = v * 0.35;
    },
  };
}

// ── 4. Wind ─────────────────────────────────────────────────

function createWindSound(ctx: AudioContext): SoundInstance {
  const noise = getNoise(ctx);

  const outputGain = ctx.createGain();
  outputGain.gain.value = 0;

  const bandpass = ctx.createBiquadFilter();
  bandpass.type = 'bandpass';
  bandpass.frequency.value = 1000;
  bandpass.Q.value = 1.5;

  const src = ctx.createBufferSource();
  src.buffer = noise.white;
  src.loop = true;
  src.connect(bandpass);
  bandpass.connect(outputGain);
  src.start();

  // LFO sweeping filter frequency
  const lfoGain = ctx.createGain();
  lfoGain.gain.value = 400;
  const lfo = ctx.createOscillator();
  lfo.type = 'sine';
  lfo.frequency.value = 0.2;
  const offset = ctx.createConstantSource();
  offset.offset.value = 800;
  lfo.connect(lfoGain);
  lfoGain.connect(bandpass.frequency);
  offset.connect(bandpass.frequency);
  lfo.start();
  offset.start();

  return {
    id: 'wind',
    outputGain,
    isPlaying: false,
    nodes: [outputGain, bandpass, src, lfo, lfoGain, offset],
    start(m) { outputGain.connect(m); outputGain.gain.setValueAtTime(0.35, ctx.currentTime); this.isPlaying = true; },
    stop()  { try { outputGain.disconnect(); } catch (_) {} outputGain.gain.value = 0; this.isPlaying = false; },
    setVolume(v) { outputGain.gain.value = v * 0.35; },
  };
}

// ── 5. Fire ─────────────────────────────────────────────────

function createFireSound(ctx: AudioContext): SoundInstance {
  const noise = getNoise(ctx);

  const outputGain = ctx.createGain();
  outputGain.gain.value = 0;

  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = 2000;

  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = 3500;
  bp.Q.value = 2;

  const src = ctx.createBufferSource();
  src.buffer = noise.white;
  src.loop = true;
  src.connect(hp);
  hp.connect(bp);
  bp.connect(outputGain);
  src.start();

  // Fast LFO for "crackling" texture
  const crackleLfoGain = ctx.createGain();
  crackleLfoGain.gain.value = 0.3;
  const crackleLfo = ctx.createOscillator();
  crackleLfo.type = 'sawtooth';
  crackleLfo.frequency.value = 14;
  const crackleOffset = ctx.createConstantSource();
  crackleOffset.offset.value = 0.3;
  crackleLfo.connect(crackleLfoGain);
  crackleLfoGain.connect(outputGain.gain);
  crackleOffset.connect(outputGain.gain);
  crackleLfo.start();
  crackleOffset.start();

  return {
    id: 'fire',
    outputGain,
    isPlaying: false,
    nodes: [outputGain, hp, bp, src, crackleLfo, crackleLfoGain, crackleOffset],
    start(m) {
      outputGain.connect(m);
      crackleOffset.offset.value = 0.2;
      outputGain.gain.value = 0.4;
      this.isPlaying = true;
    },
    stop() {
      try { outputGain.disconnect(); } catch (_) {}
      outputGain.gain.value = 0;
      this.isPlaying = false;
    },
    setVolume(v) {
      crackleOffset.offset.value = v * 0.2;
      outputGain.gain.value = v * 0.5;
    },
  };
}

// ── 6. Cafe ─────────────────────────────────────────────────

function createCafeSound(ctx: AudioContext): SoundInstance {
  const outputGain = ctx.createGain();
  outputGain.gain.value = 0;

  const cafeFreqs = [240, 380, 520, 780, 1100, 1600, 2400];
  const allNodes: AudioNode[] = [outputGain];

  cafeFreqs.forEach((freq) => {
    const types: OscillatorType[] = ['sine', 'triangle', 'sawtooth'];
    const osc = ctx.createOscillator();
    osc.type = types[Math.floor(Math.random() * types.length)];
    osc.frequency.value = freq;

    const oGain = ctx.createGain();
    oGain.gain.value = 0.05;

    // Random amplitude modulation per oscillator
    const amLfo = ctx.createOscillator();
    amLfo.type = 'sine';
    amLfo.frequency.value = 0.3 + Math.random() * 0.8;
    const amGain = ctx.createGain();
    amGain.gain.value = 0.03;
    const amOffset = ctx.createConstantSource();
    amOffset.offset.value = 0.05;
    amLfo.connect(amGain);
    amGain.connect(oGain.gain);
    amOffset.connect(oGain.gain);
    amLfo.start();
    amOffset.start();

    osc.connect(oGain);
    oGain.connect(outputGain);
    osc.start();

    allNodes.push(osc, oGain, amLfo, amGain, amOffset);
  });

  return {
    id: 'cafe',
    outputGain,
    isPlaying: false,
    nodes: allNodes,
    start(m) { outputGain.connect(m); outputGain.gain.setValueAtTime(0.3, ctx.currentTime); this.isPlaying = true; },
    stop()  { try { outputGain.disconnect(); } catch (_) {} outputGain.gain.value = 0; this.isPlaying = false; },
    setVolume(v) { outputGain.gain.value = v * 0.3; },
  };
}

// ── 7. Birds ────────────────────────────────────────────────

function createBirdsSound(ctx: AudioContext): SoundInstance {
  const outputGain = ctx.createGain();
  outputGain.gain.value = 0;

  // FM synthesis: modulator -> carrier frequency
  const carrier = ctx.createOscillator();
  carrier.type = 'sine';
  carrier.frequency.value = 2000;

  const modulator = ctx.createOscillator();
  modulator.type = 'sine';
  modulator.frequency.value = 500;

  const modGain = ctx.createGain();
  modGain.gain.value = 300; // modulation index (frequency deviation)

  const carrierGain = ctx.createGain();
  carrierGain.gain.value = 0.15;

  modulator.connect(modGain);
  modGain.connect(carrier.frequency);
  carrier.connect(carrierGain);
  carrierGain.connect(outputGain);

  carrier.start();
  modulator.start();

  // Random chirping
  let chirpTimeout: ReturnType<typeof setTimeout> | null = null;

  function scheduleChirp() {
    if (ctx.state === 'closed') return;
    const now = ctx.currentTime;
    const modFreq = 200 + Math.random() * 600;
    const deviation = 200 + Math.random() * 500;
    const carrierFreq = 1500 + Math.random() * 1200;

    modulator.frequency.setValueAtTime(modFreq, now);
    modGain.gain.setValueAtTime(deviation, now);
    carrier.frequency.setValueAtTime(carrierFreq, now);
    carrierGain.gain.setValueAtTime(0.08 + Math.random() * 0.1, now);
    carrierGain.gain.exponentialRampToValueAtTime(0.001, now + 0.05 + Math.random() * 0.2);

    chirpTimeout = setTimeout(scheduleChirp, 400 + Math.random() * 2500);
  }

  return {
    id: 'birds',
    outputGain,
    isPlaying: false,
    nodes: [outputGain, carrier, modulator, modGain, carrierGain],
    start(m) {
      outputGain.connect(m);
      outputGain.gain.setValueAtTime(0.3, ctx.currentTime);
      this.isPlaying = true;
      scheduleChirp();
    },
    stop() {
      try { outputGain.disconnect(); } catch (_) {}
      if (chirpTimeout !== null) { clearTimeout(chirpTimeout); chirpTimeout = null; }
      outputGain.gain.value = 0;
      this.isPlaying = false;
    },
    setVolume(v) { outputGain.gain.value = v * 0.3; },
    cleanup() { if (chirpTimeout !== null) { clearTimeout(chirpTimeout); chirpTimeout = null; } },
  };
}

// ── 8. Thunder ──────────────────────────────────────────────

function createThunderSound(ctx: AudioContext): SoundInstance {
  const noise = getNoise(ctx);

  const outputGain = ctx.createGain();
  outputGain.gain.value = 0;

  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 150;

  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = 40;

  const src = ctx.createBufferSource();
  src.buffer = noise.white;
  src.loop = true;
  src.connect(hp);
  hp.connect(lp);
  lp.connect(outputGain);
  src.start();

  let thunderTimeout: ReturnType<typeof setTimeout> | null = null;

  function triggerBoom() {
    if (ctx.state === 'closed') return;
    const now = ctx.currentTime;
    lp.frequency.setValueAtTime(80 + Math.random() * 120, now);
    outputGain.gain.setValueAtTime(0, now);
    // Sharp attack
    outputGain.gain.linearRampToValueAtTime(0.6 + Math.random() * 0.3, now + 0.03);
    // Slow decay
    outputGain.gain.exponentialRampToValueAtTime(0.001, now + 2 + Math.random() * 2);
    // Filter sweep
    lp.frequency.exponentialRampToValueAtTime(40 + Math.random() * 30, now + 1.5);

    thunderTimeout = setTimeout(triggerBoom, 4000 + Math.random() * 10000);
  }

  return {
    id: 'thunder',
    outputGain,
    isPlaying: false,
    nodes: [outputGain, lp, hp, src],
    start(m) {
      outputGain.connect(m);
      this.isPlaying = true;
      triggerBoom();
    },
    stop() {
      try { outputGain.disconnect(); } catch (_) {}
      if (thunderTimeout !== null) { clearTimeout(thunderTimeout); thunderTimeout = null; }
      outputGain.gain.value = 0;
      this.isPlaying = false;
    },
    setVolume(_v: number) {
      // Thunder volume is controlled by the boom envelope
    },
    cleanup() { if (thunderTimeout !== null) { clearTimeout(thunderTimeout); thunderTimeout = null; } },
  };
}

// ─── Sound Factory Registry ─────────────────────────────────

const FACTORIES: SoundFactory[] = [
  { id: 'rain',    create: createRainSound },
  { id: 'forest',  create: createForestSound },
  { id: 'ocean',   create: createOceanSound },
  { id: 'wind',    create: createWindSound },
  { id: 'fire',    create: createFireSound },
  { id: 'cafe',    create: createCafeSound },
  { id: 'birds',   create: createBirdsSound },
  { id: 'thunder', create: createThunderSound },
];

// ─── Soundscape Engine ──────────────────────────────────────

class SoundscapeEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private masterFilter: BiquadFilterNode | null = null;
  private analyser: AnalyserNode | null = null;
  private sounds = new Map<string, SoundInstance>();
  private _initialized = false;

  get analyserNode(): AnalyserNode | null { return this.analyser; }
  get masterGainNode(): GainNode | null { return this.masterGain; }
  get isInitialized(): boolean { return this._initialized; }
  get audioContext(): AudioContext | null { return this.ctx; }

  async init(): Promise<void> {
    if (this._initialized) return;

    this.ctx = new AudioContext();
    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = 0.8;

    this.masterFilter = this.ctx.createBiquadFilter();
    this.masterFilter.type = 'lowpass';
    this.masterFilter.frequency.value = 20000;

    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.analyser.smoothingTimeConstant = 0.8;

    this.masterGain.connect(this.masterFilter);
    this.masterFilter.connect(this.analyser);
    this.analyser.connect(this.ctx.destination);

    for (const factory of FACTORIES) {
      const sound = factory.create(this.ctx);
      this.sounds.set(sound.id, sound);
    }

    this._initialized = true;
  }

  private ensureResumed(): void {
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
  }

  startSound(id: string): void {
    const sound = this.sounds.get(id);
    if (!sound || sound.isPlaying) return;
    this.ensureResumed();
    sound.start(this.masterGain!);
  }

  stopSound(id: string): void {
    const sound = this.sounds.get(id);
    if (!sound || !sound.isPlaying) return;
    sound.stop();
  }

  toggleSound(id: string): boolean {
    const sound = this.sounds.get(id);
    if (!sound) return false;
    if (sound.isPlaying) { this.stopSound(id); return false; }
    else { this.startSound(id); return true; }
  }

  setVolume(id: string, vol: number): void {
    const sound = this.sounds.get(id);
    if (sound) sound.setVolume(vol);
  }

  setMousePosition(x: number, y: number): void {
    x = Math.max(0, Math.min(1, x));
    y = Math.max(0, Math.min(1, y));
    if (this.masterFilter && this.ctx) {
      const freq = 500 + y * 19500;
      this.masterFilter.frequency.setTargetAtTime(freq, this.ctx.currentTime, 0.1);
    }
    if (this.masterGain && this.ctx) {
      const vol = 0.5 + x * 0.4;
      this.masterGain.gain.setTargetAtTime(vol, this.ctx.currentTime, 0.1);
    }
  }

  getFrequencyBinCount(): number {
    return this.analyser ? this.analyser.frequencyBinCount : 512;
  }

  setFFTSize(size: 512 | 1024 | 2048): void {
    if (this.analyser) this.analyser.fftSize = size;
  }

  savePreset(): Preset {
    const sounds: PresetSoundState[] = [];
    this.sounds.forEach((s, id) => {
      sounds.push({ id, volume: s.outputGain.gain.value, active: s.isPlaying });
    });
    return {
      name: `Preset ${new Date().toLocaleString()}`,
      timestamp: Date.now(),
      sounds,
    };
  }

  loadPreset(preset: Preset): void {
    for (const ps of preset.sounds) {
      const sound = this.sounds.get(ps.id);
      if (!sound) continue;
      this.setVolume(ps.id, ps.volume);
      if (ps.active && !sound.isPlaying) this.startSound(ps.id);
      else if (!ps.active && sound.isPlaying) this.stopSound(ps.id);
    }
  }

  getSoundStates(): Array<{ id: string; isPlaying: boolean; volume: number }> {
    const result: Array<{ id: string; isPlaying: boolean; volume: number }> = [];
    this.sounds.forEach((s, id) => {
      result.push({ id, isPlaying: s.isPlaying, volume: s.outputGain.gain.value });
    });
    return result;
  }

  destroy(): void {
    this.sounds.forEach(s => { s.stop(); if (s.cleanup) s.cleanup(); });
    this.sounds.clear();
    if (this.ctx) this.ctx.close();
    this._initialized = false;
  }
}

// ─── Visualizer ─────────────────────────────────────────────

class Visualizer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private _barCount = 64;
  private gradient: CanvasGradient | null = null;
  private _width = 0;
  private _height = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
    this._width = canvas.width;
    this._height = canvas.height;
  }

  get barCount(): number { return this._barCount; }

  setBarCount(count: number): void {
    this._barCount = Math.max(8, Math.min(256, count));
  }

  resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    this._width = rect.width * dpr;
    this._height = rect.height * dpr;
    this.canvas.width = this._width;
    this.canvas.height = this._height;
    this.buildGradient();
  }

  private buildGradient(): void {
    const h = Math.max(1, this._height);
    const grad = this.ctx.createLinearGradient(0, h, 0, 0);
    grad.addColorStop(0, '#1a1a3e');
    grad.addColorStop(0.3, '#6c5ce7');
    grad.addColorStop(0.6, '#a29bfe');
    grad.addColorStop(0.85, '#fd79a8');
    grad.addColorStop(1, '#ffeaa7');
    this.gradient = grad;
  }

  draw(analyser: AnalyserNode): void {
    const data = new Uint8Array(analyser.frequencyBinCount);
    analyser.getByteFrequencyData(data);

    const ctx = this.ctx;
    const w = this._width;
    const h = this._height;

    ctx.clearRect(0, 0, w, h);

    // Trail effect with semi-transparent background
    ctx.fillStyle = 'rgba(10, 10, 26, 0.4)';
    ctx.fillRect(0, 0, w, h);

    const bins = Math.min(this._barCount, data.length);
    const barW = w / bins;
    const barGap = Math.max(1, Math.floor(barW * 0.15));

    for (let i = 0; i < bins; i++) {
      // Logarithmic-ish mapping for musical display
      const logIdx = Math.pow(i / bins, 0.8) * bins;
      const idx = Math.min(Math.floor(logIdx), data.length - 1);
      const val = data[idx] / 255;

      const barH = val * h * 0.9;
      const x = i * barW;
      const y = h - barH;

      ctx.beginPath();
      ctx.roundRect(x, y, barW - barGap, barH, [Math.min(3, barW / 4), Math.min(3, barW / 4), 0, 0]);
      ctx.fillStyle = this.gradient!;
      ctx.globalAlpha = 0.6 + val * 0.4;
      ctx.fill();
      ctx.globalAlpha = 1;

      // Peak dot
      if (val > 0.05) {
        ctx.beginPath();
        ctx.arc(x + (barW - barGap) / 2, y, Math.max(2, val * 4), 0, Math.PI * 2);
        ctx.fillStyle = '#ffeaa7';
        ctx.fill();
      }
    }
  }
}

// ─── FPS Monitor ────────────────────────────────────────────

class FPSMonitor {
  private frameTimes: number[] = [];
  private maxSamples = 60;
  private _fps = 0;
  private lowPerfCounter = 0;
  private _lowPerf = false;
  private fpsEl: HTMLElement;

  constructor(fpsEl: HTMLElement) {
    this.fpsEl = fpsEl;
  }

  get fps(): number { return this._fps; }
  get isLowPerformance(): boolean { return this._lowPerf; }

  update(now: number): void {
    this.frameTimes.push(now);
    while (this.frameTimes.length > this.maxSamples) this.frameTimes.shift();
    if (this.frameTimes.length < 2) return;

    const elapsed = this.frameTimes[this.frameTimes.length - 1] - this.frameTimes[0];
    const avgInterval = elapsed / (this.frameTimes.length - 1);
    this._fps = avgInterval > 0 ? Math.round(1000 / avgInterval) : 0;

    if (this._fps < 20) this.lowPerfCounter++;
    else if (this._fps > 40) this.lowPerfCounter = Math.max(0, this.lowPerfCounter - 2);
    else this.lowPerfCounter = Math.max(0, this.lowPerfCounter - 1);

    this._lowPerf = this.lowPerfCounter > 30;

    this.fpsEl.textContent = `FPS: ${this._fps}`;
    this.fpsEl.className = '';
    if (this._fps < 20) this.fpsEl.classList.add('danger');
    else if (this._fps < 40) this.fpsEl.classList.add('warning');
  }
}

// ─── Quality Manager ────────────────────────────────────────

class QualityManager {
  private _barCount = 64;
  private _fftSize: 2048 | 1024 | 512 = 2048;
  private reduced = false;
  private deviceMemory: number;

  constructor() {
    this.deviceMemory = (navigator as any).deviceMemory ?? 4;
    if (this.deviceMemory <= 2) {
      this._barCount = 32;
      this._fftSize = 1024;
      this.reduced = true;
    }
  }

  get barCount(): number { return this._barCount; }
  get fftSize(): number { return this._fftSize; }
  get isReduced(): boolean { return this.reduced; }

  applyLowPerf(): boolean {
    if (!this.reduced) {
      this._barCount = 32;
      this._fftSize = 1024;
      this.reduced = true;
      return true;
    }
    return false;
  }

  restoreQuality(): boolean {
    if (this.reduced) {
      this._barCount = this.deviceMemory <= 2 ? 32 : 64;
      this._fftSize = this.deviceMemory <= 2 ? 1024 : 2048;
      this.reduced = false;
      return true;
    }
    return false;
  }
}

// ─── LocalStorage Presets ───────────────────────────────────

const STORAGE_KEY = 'soundscape_presets';

function loadPresets(): Preset[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) as Preset[] : [];
  } catch { return []; }
}

function savePresets(presets: Preset[]): void {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(presets)); } catch { /* full */ }
}

// ─── UI ─────────────────────────────────────────────────────

class SoundUI {
  private engine: SoundscapeEngine;
  private visualizer: Visualizer;
  private fpsMon: FPSMonitor;
  private quality: QualityManager;
  private canvas: HTMLCanvasElement;
  private fpsEl: HTMLElement;

  constructor() {
    this.canvas = document.getElementById('visualizer') as HTMLCanvasElement;
    this.fpsEl = document.getElementById('fps-counter')!;
    this.engine = new SoundscapeEngine();
    this.visualizer = new Visualizer(this.canvas);
    this.fpsMon = new FPSMonitor(this.fpsEl);
    this.quality = new QualityManager();
  }

  async init(): Promise<void> {
    this.visualizer.setBarCount(this.quality.barCount);
    this.visualizer.resize();
    window.addEventListener('resize', () => this.visualizer.resize());

    // Bind sound cards
    const cards = document.querySelectorAll('.sound-card');
    cards.forEach((card) => {
      const id = (card as HTMLElement).dataset.sound;
      if (!id) return;

      const btn = card.querySelector('.toggle-btn') as HTMLButtonElement;
      const slider = card.querySelector('.volume-slider') as HTMLInputElement;

      btn.addEventListener('click', async () => {
        if (!this.engine.isInitialized) await this.engine.init();
        const playing = this.engine.toggleSound(id);
        btn.textContent = playing ? 'Stop' : 'Play';
        btn.classList.toggle('playing', playing);
        card.classList.toggle('active', playing);
      });

      slider.addEventListener('input', () => {
        this.engine.setVolume(id, parseFloat(slider.value));
      });
    });

    // Canvas mouse interaction
    this.canvas.addEventListener('mousemove', (e) => {
      if (!this.engine.isInitialized) return;
      const rect = this.canvas.getBoundingClientRect();
      this.engine.setMousePosition(
        (e.clientX - rect.left) / rect.width,
        1 - (e.clientY - rect.top) / rect.height
      );
    });

    // Preset buttons
    document.getElementById('save-preset')!.addEventListener('click', () => {
      if (!this.engine.isInitialized) return;
      const preset = this.engine.savePreset();
      const name = prompt('Preset name:', preset.name);
      if (!name) return;
      preset.name = name;
      const presets = loadPresets();
      const idx = presets.findIndex(p => p.name === name);
      if (idx >= 0) presets[idx] = preset;
      else presets.push(preset);
      savePresets(presets);
      alert(`Preset "${name}" saved!`);
    });

    document.getElementById('load-preset')!.addEventListener('click', () => {
      if (!this.engine.isInitialized) return;
      const presets = loadPresets();
      if (presets.length === 0) { alert('No saved presets found.'); return; }
      const names = presets.map((p, i) => `${i + 1}. ${p.name}`);
      const choice = prompt(`Select preset to load:\n${names.join('\n')}\n\nEnter number (1-${presets.length}):`);
      if (!choice) return;
      const idx = parseInt(choice, 10) - 1;
      if (isNaN(idx) || idx < 0 || idx >= presets.length) { alert('Invalid selection.'); return; }
      this.engine.loadPreset(presets[idx]);
      this.syncUI();
    });

    this.syncUI();
    requestAnimationFrame(this.loop);
  }

  private syncUI(): void {
    this.engine.getSoundStates().forEach((st) => {
      const card = document.querySelector(`.sound-card[data-sound="${st.id}"]`);
      if (!card) return;
      const btn = card.querySelector('.toggle-btn') as HTMLButtonElement;
      const slider = card.querySelector('.volume-slider') as HTMLInputElement;
      btn.textContent = st.isPlaying ? 'Stop' : 'Play';
      btn.classList.toggle('playing', st.isPlaying);
      card.classList.toggle('active', st.isPlaying);
      slider.value = String(st.volume);
    });
  }

  private loop = (now: number): void => {
    this.fpsMon.update(performance.now());

    if (this.fpsMon.isLowPerformance) {
      if (this.quality.applyLowPerf()) {
        this.visualizer.setBarCount(this.quality.barCount);
        if (this.engine.isInitialized) this.engine.setFFTSize(this.quality.fftSize as 512 | 1024 | 2048);
      }
    } else {
      if (this.quality.restoreQuality()) {
        this.visualizer.setBarCount(this.quality.barCount);
        if (this.engine.isInitialized) this.engine.setFFTSize(this.quality.fftSize as 512 | 1024 | 2048);
      }
    }

    if (this.engine.analyserNode && this.engine.isInitialized) {
      this.visualizer.draw(this.engine.analyserNode);
    }

    requestAnimationFrame(this.loop);
  };
}

// ─── Bootstrap ──────────────────────────────────────────────

new SoundUI().init();
