// Sound engine. Everything except the cat's meow is synthesized with Web Audio,
// with small random pitch/timing variation so nothing sounds robotic, and a
// soft room reverb on bells so the app feels cozy rather than beepy.

import { getPrefs } from './api';

let ctx: AudioContext | null = null;
let master: GainNode;
let sfxBus: GainNode;
let verbSend: GainNode;
const buffers = new Map<string, AudioBuffer>();

export function audio(): AudioContext {
  if (!ctx) {
    ctx = new AudioContext({ latencyHint: 'interactive' });
    master = ctx.createGain();
    master.connect(ctx.destination);
    sfxBus = ctx.createGain();
    sfxBus.connect(master);
    const verb = ctx.createConvolver();
    verb.buffer = impulse(ctx, 1.6, 2.6);
    verbSend = ctx.createGain();
    verbSend.gain.value = 0.28;
    verbSend.connect(verb);
    verb.connect(sfxBus);
    applyVolumes();
    const unlock = () => ctx!.state === 'suspended' && ctx!.resume();
    window.addEventListener('pointerdown', unlock, { capture: true });
    window.addEventListener('keydown', unlock, { capture: true });
  }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
}

export function applyVolumes() {
  if (!ctx) return;
  const p = getPrefs();
  master.gain.setTargetAtTime(p.volume * p.volume, ctx.currentTime, 0.05);
  sfxBus.gain.setTargetAtTime(p.sfx * p.sfx * 1.3, ctx.currentTime, 0.05);
}

export function sfxOut(): AudioNode {
  audio();
  return sfxBus;
}
export function masterOut(): AudioNode {
  audio();
  return master;
}

function impulse(c: BaseAudioContext, seconds: number, decay: number) {
  const n = Math.floor(c.sampleRate * seconds);
  const b = c.createBuffer(2, n, c.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = b.getChannelData(ch);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, decay);
  }
  return b;
}

const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const vary = (f: number, amt = 0.03) => f * (1 + rnd(-amt, amt));

interface ToneOpts {
  type?: OscillatorType;
  gain?: number;
  attack?: number;
  release?: number;
  to?: number; // glide target frequency
  delay?: number;
  verb?: number;
  pan?: number;
}

function tone(freq: number, dur: number, o: ToneOpts = {}) {
  const c = audio();
  const t = c.currentTime + (o.delay ?? 0);
  const osc = c.createOscillator();
  osc.type = o.type ?? 'sine';
  osc.frequency.setValueAtTime(freq, t);
  if (o.to) osc.frequency.exponentialRampToValueAtTime(o.to, t + dur);
  const g = c.createGain();
  const peak = o.gain ?? 0.2;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + (o.attack ?? 0.008));
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur + (o.release ?? 0.05));
  const p = c.createStereoPanner();
  p.pan.value = o.pan ?? 0;
  osc.connect(g).connect(p).connect(sfxBus);
  if (o.verb) {
    const s = c.createGain();
    s.gain.value = o.verb;
    p.connect(s).connect(verbSend);
  }
  osc.start(t);
  osc.stop(t + dur + (o.release ?? 0.05) + 0.05);
}

let noiseBuf: AudioBuffer | null = null;
function noiseBuffer(c: AudioContext) {
  if (!noiseBuf) {
    const n = c.sampleRate * 2;
    noiseBuf = c.createBuffer(1, n, c.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
  }
  return noiseBuf;
}

interface NoiseOpts {
  filter?: BiquadFilterType;
  freq?: number;
  to?: number;
  q?: number;
  gain?: number;
  attack?: number;
  delay?: number;
  verb?: number;
}

function noise(dur: number, o: NoiseOpts = {}) {
  const c = audio();
  const t = c.currentTime + (o.delay ?? 0);
  const src = c.createBufferSource();
  src.buffer = noiseBuffer(c);
  src.loop = true;
  const f = c.createBiquadFilter();
  f.type = o.filter ?? 'bandpass';
  f.frequency.setValueAtTime(o.freq ?? 1200, t);
  if (o.to) f.frequency.exponentialRampToValueAtTime(o.to, t + dur);
  f.Q.value = o.q ?? 0.8;
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(o.gain ?? 0.2, t + (o.attack ?? 0.01));
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f).connect(g).connect(sfxBus);
  if (o.verb) {
    const s = c.createGain();
    s.gain.value = o.verb;
    g.connect(s).connect(verbSend);
  }
  src.start(t, Math.random());
  src.stop(t + dur + 0.05);
}

/** A soft FM bell. */
function bell(freq: number, o: { gain?: number; delay?: number; dur?: number; verb?: number } = {}) {
  const c = audio();
  const t = c.currentTime + (o.delay ?? 0);
  const dur = o.dur ?? 1.4;
  const car = c.createOscillator();
  const mod = c.createOscillator();
  const modG = c.createGain();
  car.frequency.value = freq;
  mod.frequency.value = freq * 3.5;
  modG.gain.setValueAtTime(freq * 1.2, t);
  modG.gain.exponentialRampToValueAtTime(1, t + dur);
  mod.connect(modG).connect(car.frequency);
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(o.gain ?? 0.12, t + 0.005);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  car.connect(g).connect(sfxBus);
  const s = c.createGain();
  s.gain.value = o.verb ?? 0.6;
  g.connect(s).connect(verbSend);
  car.start(t);
  mod.start(t);
  car.stop(t + dur + 0.1);
  mod.stop(t + dur + 0.1);
}

async function sample(url: string, rate = 1, gain = 0.8) {
  const c = audio();
  let b = buffers.get(url);
  if (!b) {
    const res = await fetch(url);
    b = await c.decodeAudioData(await res.arrayBuffer());
    buffers.set(url, b);
  }
  const src = c.createBufferSource();
  src.buffer = b;
  src.playbackRate.value = rate;
  const g = c.createGain();
  g.gain.value = gain;
  src.connect(g).connect(sfxBus);
  const s = c.createGain();
  s.gain.value = 0.15;
  g.connect(s).connect(verbSend);
  src.start();
}

const NOTE = (n: number) => 440 * Math.pow(2, (n - 69) / 12);

// ---------------------------------------------------------------------------
// The sound palette
// ---------------------------------------------------------------------------

const lastPlayed = new Map<string, number>();

export const SFX = {
  click: () => tone(vary(620), 0.05, { type: 'triangle', gain: 0.09, to: vary(880) }),
  hover: () => tone(vary(1500, 0.05), 0.02, { type: 'sine', gain: 0.025 }),
  toggleOn: () => {
    tone(vary(520), 0.06, { type: 'triangle', gain: 0.08, to: 780 });
    tone(vary(780), 0.06, { type: 'triangle', gain: 0.06, delay: 0.05, to: 1040 });
  },
  toggleOff: () => {
    tone(vary(780), 0.06, { type: 'triangle', gain: 0.07, to: 520 });
  },
  open: () => {
    noise(0.22, { filter: 'bandpass', freq: 500, to: 2400, gain: 0.05, q: 1.2 });
    bell(NOTE(84), { gain: 0.05, delay: 0.08, dur: 0.8 });
  },
  close: () => noise(0.18, { filter: 'bandpass', freq: 2000, to: 400, gain: 0.05, q: 1.2 }),
  page: () => {
    noise(0.12, { filter: 'highpass', freq: 3000, gain: 0.035 });
    tone(vary(900), 0.04, { type: 'sine', gain: 0.04, to: 1300 });
  },
  success: () => [72, 76, 79, 84].forEach((n, i) => bell(NOTE(n), { gain: 0.07, delay: i * 0.07, dur: 1.1 })),
  error: () => {
    tone(220, 0.1, { type: 'square', gain: 0.05, to: 180 });
    tone(180, 0.14, { type: 'square', gain: 0.05, delay: 0.12, to: 140 });
  },
  send: () => {
    noise(0.3, { filter: 'bandpass', freq: 700, to: 4000, gain: 0.06 });
    [88, 91, 96].forEach((n, i) => bell(NOTE(n), { gain: 0.035, delay: 0.12 + i * 0.05, dur: 0.7 }));
  },
  notify: () => {
    bell(NOTE(81), { gain: 0.09 });
    bell(NOTE(88), { gain: 0.08, delay: 0.14 });
  },
  letter: () => {
    noise(0.25, { filter: 'highpass', freq: 2500, gain: 0.05, attack: 0.04 });
    noise(0.2, { filter: 'highpass', freq: 3500, gain: 0.04, delay: 0.18, attack: 0.03 });
    bell(NOTE(84), { gain: 0.06, delay: 0.3 });
    bell(NOTE(91), { gain: 0.05, delay: 0.42 });
  },
  pop: () => {
    tone(vary(300), 0.08, { type: 'sine', gain: 0.18, to: vary(900) });
    noise(0.05, { filter: 'highpass', freq: 4000, gain: 0.04 });
  },
  sparkle: () => {
    for (let i = 0; i < 5; i++) bell(NOTE(96 + Math.floor(rnd(0, 8))), { gain: 0.025, delay: i * 0.045 + rnd(0, 0.02), dur: 0.5 });
  },
  heart: () => {
    bell(NOTE(76), { gain: 0.07 });
    bell(NOTE(83), { gain: 0.06, delay: 0.1 });
    bell(NOTE(88), { gain: 0.05, delay: 0.2 });
  },
  think: () => [79, 84, 88, 91].forEach((n, i) => bell(NOTE(n), { gain: 0.06, delay: i * 0.11, dur: 1.6 })),
  kiss: () => {
    tone(vary(900), 0.05, { type: 'sine', gain: 0.12, to: 1800 });
    noise(0.04, { filter: 'bandpass', freq: 2500, gain: 0.08, delay: 0.04 });
    bell(NOTE(88), { gain: 0.05, delay: 0.1 });
  },
  hug: () => {
    [60, 64, 67, 72].forEach((n) => tone(NOTE(n), 0.9, { type: 'triangle', gain: 0.04, attack: 0.25, release: 0.6, verb: 0.5 }));
  },
  boop: () => tone(vary(500), 0.07, { type: 'sine', gain: 0.16, to: 1100 }),
  goodnight: () => [79, 76, 72, 67, 72].forEach((n, i) => bell(NOTE(n), { gain: 0.06, delay: i * 0.26, dur: 1.8 })),
  wake: () => [67, 72, 76].forEach((n, i) => bell(NOTE(n), { gain: 0.04, delay: i * 0.09 })),
  levelUp: () => {
    [72, 76, 79, 84, 88].forEach((n, i) => tone(NOTE(n), 0.12, { type: 'square', gain: 0.035, delay: i * 0.08 }));
    bell(NOTE(96), { gain: 0.06, delay: 0.45, dur: 1.5 });
  },
  shutter: () => {
    noise(0.05, { filter: 'highpass', freq: 2000, gain: 0.2 });
    tone(140, 0.05, { type: 'square', gain: 0.06, delay: 0.02 });
    noise(0.08, { filter: 'bandpass', freq: 3000, gain: 0.08, delay: 0.09 });
  },
  beep: () => tone(880, 0.08, { type: 'sine', gain: 0.08 }),
  beepHigh: () => tone(1320, 0.18, { type: 'sine', gain: 0.1 }),
  walkieOn: () => {
    noise(0.12, { filter: 'bandpass', freq: 1800, q: 2, gain: 0.08 });
    tone(1200, 0.05, { type: 'square', gain: 0.03, delay: 0.1 });
  },
  walkieOff: () => {
    tone(900, 0.05, { type: 'square', gain: 0.03 });
    noise(0.18, { filter: 'bandpass', freq: 1500, q: 2, gain: 0.07, delay: 0.05 });
  },
  laser: () => tone(vary(1800), 0.12, { type: 'sawtooth', gain: 0.025, to: 400 }),
  whoosh: () => noise(0.3, { filter: 'bandpass', freq: 400, to: 2600, gain: 0.1, q: 1 }),
  jump: () => tone(vary(260), 0.16, { type: 'triangle', gain: 0.1, to: vary(640) }),
  land: () => {
    tone(vary(120), 0.09, { type: 'sine', gain: 0.18, to: 60 });
    noise(0.06, { filter: 'lowpass', freq: 800, gain: 0.06 });
  },
  crunch: () => {
    for (let i = 0; i < 3; i++) noise(0.04, { filter: 'bandpass', freq: vary(2200, 0.3), q: 1.5, gain: 0.07, delay: i * 0.07 + rnd(0, 0.02) });
  },
  lap: () => {
    for (let i = 0; i < 3; i++) tone(vary(700, 0.1), 0.04, { type: 'sine', gain: 0.06, to: vary(1300), delay: i * 0.16 });
  },
  sneeze: () => {
    noise(0.12, { filter: 'bandpass', freq: 900, to: 1800, gain: 0.06 });
    noise(0.16, { filter: 'highpass', freq: 2000, gain: 0.14, delay: 0.3 });
    tone(700, 0.08, { type: 'sine', gain: 0.06, delay: 0.3, to: 400 });
  },
  hiss: () => noise(0.45, { filter: 'highpass', freq: 3500, gain: 0.08, attack: 0.03 }),
  splash: () => {
    noise(0.4, { filter: 'lowpass', freq: 2500, to: 500, gain: 0.12 });
    for (let i = 0; i < 4; i++) tone(vary(800, 0.3), 0.05, { type: 'sine', gain: 0.04, to: vary(1800), delay: 0.1 + i * 0.07 });
  },
  thud: () => {
    tone(90, 0.12, { type: 'sine', gain: 0.2, to: 50 });
    noise(0.08, { filter: 'lowpass', freq: 600, gain: 0.08 });
  },
  purr: (seconds = 1.6) => {
    const c = audio();
    const t = c.currentTime;
    const src = c.createBufferSource();
    src.buffer = noiseBuffer(c);
    src.loop = true;
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 220;
    const am = c.createGain();
    am.gain.value = 0;
    const lfo = c.createOscillator();
    lfo.frequency.value = 24;
    const lfoG = c.createGain();
    lfoG.gain.value = 0.5;
    lfo.connect(lfoG).connect(am.gain);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.5, t + 0.25);
    g.gain.setValueAtTime(0.5, t + seconds - 0.3);
    g.gain.exponentialRampToValueAtTime(0.0001, t + seconds);
    src.connect(lp).connect(am).connect(g).connect(sfxBus);
    src.start(t);
    lfo.start(t);
    src.stop(t + seconds + 0.1);
    lfo.stop(t + seconds + 0.1);
  },
  meow: (mood: 'normal' | 'happy' | 'sad' | 'small' = 'normal') => {
    const rate = mood === 'happy' ? rnd(1.08, 1.2) : mood === 'sad' ? rnd(0.82, 0.9) : mood === 'small' ? rnd(1.25, 1.4) : rnd(0.94, 1.08);
    sample('./sounds/meow.mp3', rate, 0.6).catch(() => {});
  },
  type: () => tone(vary(1800, 0.15), 0.012, { type: 'square', gain: 0.012 }),
  // a little rising cat trill ("brrp?")
  chirp: () => {
    const f = vary(520, 0.08);
    tone(f, 0.09, { type: 'triangle', gain: 0.07, to: f * 1.5 });
    tone(f * 1.35, 0.11, { type: 'sine', gain: 0.05, to: f * 1.9, delay: 0.08 } as any);
  },
  // paper picked up in a mouth
  paper: () => {
    noise(0.12, { filter: 'highpass', freq: 3000, gain: 0.05, attack: 0.01 });
    noise(0.1, { filter: 'bandpass', freq: 5200, gain: 0.03, delay: 0.1, attack: 0.01 } as any);
  },
  // something set down at your feet, with a tiny bell
  deliver: () => {
    tone(vary(220), 0.07, { type: 'sine', gain: 0.12, to: 140 });
    bell(NOTE(88), { gain: 0.05, delay: 0.08, dur: 0.8 });
    bell(NOTE(93), { gain: 0.04, delay: 0.18, dur: 0.9 });
  },
  paw: () => tone(vary(180, 0.1), 0.04, { type: 'sine', gain: 0.05, to: 120 }),
  // ---- care ----
  kibble: () => {
    // a few dry pieces clinking into a bowl
    const n = 1 + Math.floor(rnd(0, 2));
    for (let i = 0; i < n; i++) tone(vary(2600, 0.25), 0.025, { type: 'triangle', gain: 0.035, to: vary(1800), delay: i * rnd(0.02, 0.05) });
  },
  pour: () => noise(0.42, { filter: 'bandpass', freq: vary(1300, 0.15), to: vary(900), q: 2.2, gain: 0.045, attack: 0.05 }),
  squish: () => {
    noise(0.09, { filter: 'bandpass', freq: vary(700, 0.2), to: vary(1400), q: 3, gain: 0.05 });
    tone(vary(1500, 0.2), 0.04, { type: 'sine', gain: 0.02, to: vary(2400), delay: 0.05 });
  },
  brush: () => noise(0.16, { filter: 'highpass', freq: vary(3000, 0.15), to: vary(5200), gain: 0.03, attack: 0.03 }),
  bubble: () => tone(vary(900, 0.3), 0.05, { type: 'sine', gain: 0.03, to: vary(1800) }),
};

export type SfxId = keyof typeof SFX;

/** Play a named sound, at most once per `minGap` ms. */
export function play(id: SfxId, minGap = 40, ...args: any[]) {
  const now = performance.now();
  if (now - (lastPlayed.get(id) ?? 0) < minGap) return;
  lastPlayed.set(id, now);
  try {
    (SFX[id] as any)(...args);
  } catch {
    /* audio unavailable */
  }
}

/** Global click + hover sounds for buttons. Call once per window. */
export function installUiSounds() {
  document.addEventListener(
    'pointerdown',
    (e) => {
      const el = (e.target as HTMLElement | null)?.closest?.('button,[role="button"],a,[data-sfx]') as HTMLElement | null;
      if (!el || (el as HTMLButtonElement).disabled || el.dataset.sfx === 'none') return;
      play('click');
    },
    true
  );
  let lastHover: Element | null = null;
  document.addEventListener(
    'pointerover',
    (e) => {
      const el = (e.target as HTMLElement | null)?.closest?.('button,[role="button"],a') ?? null;
      if (el && el !== lastHover && !(el as HTMLButtonElement).disabled && (el as HTMLElement).dataset.sfx !== 'none') play('hover', 60);
      lastHover = el;
    },
    true
  );
}

/**
 * The jumpscare: a huge, distorted meow with a boom and a static burst. It goes
 * straight to the speakers at full app volume (the system volume still applies).
 */
export async function scream() {
  const c = audio();
  if (c.state === 'suspended') await c.resume().catch(() => {});
  const url = './sounds/meow.mp3';
  let b = buffers.get(url);
  if (!b) {
    const res = await fetch(url);
    b = await c.decodeAudioData(await res.arrayBuffer());
    buffers.set(url, b);
  }
  const out = c.createDynamicsCompressor();
  out.threshold.value = -10;
  out.knee.value = 4;
  out.ratio.value = 8;
  out.attack.value = 0.002;
  out.release.value = 0.2;
  const loud = c.createGain();
  loud.gain.value = 1.6;
  out.connect(loud).connect(c.destination);
  const shaper = c.createWaveShaper();
  const curve = new Float32Array(1024);
  for (let i = 0; i < curve.length; i++) {
    const x = (i / (curve.length - 1)) * 2 - 1;
    curve[i] = Math.tanh(x * 4);
  }
  shaper.curve = curve;
  shaper.connect(out);
  const t = c.currentTime;
  // three meows stacked: low and growly, normal, and a shrill one on top
  for (const [rate, gain, delay] of [
    [0.72, 1.0, 0],
    [0.95, 0.9, 0.01],
    [1.35, 0.5, 0.02],
  ] as const) {
    const src = c.createBufferSource();
    src.buffer = b;
    src.playbackRate.setValueAtTime(rate * 1.15, t + delay);
    src.playbackRate.linearRampToValueAtTime(rate * 0.85, t + delay + b.duration / rate);
    const g = c.createGain();
    g.gain.value = gain;
    src.connect(g).connect(shaper);
    src.start(t + delay);
  }
  // a boom under it
  const o = c.createOscillator();
  o.type = 'sine';
  o.frequency.setValueAtTime(120, t);
  o.frequency.exponentialRampToValueAtTime(38, t + 0.5);
  const og = c.createGain();
  og.gain.setValueAtTime(0.9, t);
  og.gain.exponentialRampToValueAtTime(0.001, t + 0.7);
  o.connect(og).connect(out);
  o.start(t);
  o.stop(t + 0.8);
  // a burst of static
  const n = Math.floor(c.sampleRate * 0.5);
  const nb = c.createBuffer(1, n, c.sampleRate);
  const d = nb.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
  const ns = c.createBufferSource();
  ns.buffer = nb;
  const ng = c.createGain();
  ng.gain.value = 0.35;
  ns.connect(ng).connect(out);
  ns.start(t);
}
