// Generative ambience loops: rain, fireplace, ocean waves and night crickets.
// Synthesized live, so they never loop audibly and cost no files.

import { audio, masterOut } from './sfx';

export type AmbienceId = 'rain' | 'fire' | 'ocean' | 'night';

export const AMBIENCES: { id: AmbienceId; label: string }[] = [
  { id: 'rain', label: 'Rain on the window' },
  { id: 'fire', label: 'Crackling fireplace' },
  { id: 'ocean', label: 'Ocean waves' },
  { id: 'night', label: 'Summer night' },
];

interface Running {
  id: AmbienceId;
  out: GainNode;
  stop: () => void;
}

let cur: Running | null = null;

function noiseSrc(c: AudioContext, kind: 'white' | 'pink' | 'brown') {
  const n = c.sampleRate * 4;
  const b = c.createBuffer(2, n, c.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = b.getChannelData(ch);
    let b0 = 0,
      b1 = 0,
      b2 = 0,
      last = 0;
    for (let i = 0; i < n; i++) {
      const w = Math.random() * 2 - 1;
      if (kind === 'white') d[i] = w;
      else if (kind === 'pink') {
        b0 = 0.99765 * b0 + w * 0.099046;
        b1 = 0.963 * b1 + w * 0.2965164;
        b2 = 0.57 * b2 + w * 1.0526913;
        d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.18;
      } else {
        last = (last + 0.02 * w) / 1.02;
        d[i] = last * 3.5;
      }
    }
  }
  const s = c.createBufferSource();
  s.buffer = b;
  s.loop = true;
  return s;
}

function build(id: AmbienceId): Running {
  const c = audio();
  const out = c.createGain();
  out.gain.value = 0;
  out.connect(masterOut());
  const timers: number[] = [];
  const nodes: AudioScheduledSourceNode[] = [];

  if (id === 'rain') {
    const s = noiseSrc(c, 'pink');
    const hp = c.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 400;
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 6000;
    const g = c.createGain();
    g.gain.value = 0.55;
    s.connect(hp).connect(lp).connect(g).connect(out);
    s.start();
    nodes.push(s);
    // droplets on the glass
    const drip = () => {
      const t = c.currentTime;
      const o = c.createOscillator();
      o.frequency.setValueAtTime(1800 + Math.random() * 2600, t);
      o.frequency.exponentialRampToValueAtTime(600, t + 0.04);
      const dg = c.createGain();
      dg.gain.setValueAtTime(0.03 + Math.random() * 0.04, t);
      dg.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
      const p = c.createStereoPanner();
      p.pan.value = Math.random() * 2 - 1;
      o.connect(dg).connect(p).connect(out);
      o.start(t);
      o.stop(t + 0.06);
      timers.push(window.setTimeout(drip, 40 + Math.random() * 260));
    };
    drip();
  }

  if (id === 'fire') {
    const s = noiseSrc(c, 'brown');
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 500;
    const g = c.createGain();
    g.gain.value = 0.7;
    s.connect(lp).connect(g).connect(out);
    s.start();
    nodes.push(s);
    const crackle = () => {
      const t = c.currentTime;
      const n = 1 + Math.floor(Math.random() * 3);
      for (let i = 0; i < n; i++) {
        const src = noiseSrc(c, 'white');
        const bp = c.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = 1500 + Math.random() * 3500;
        bp.Q.value = 3;
        const cg = c.createGain();
        const at = t + i * 0.015 * Math.random();
        cg.gain.setValueAtTime(0.25 + Math.random() * 0.4, at);
        cg.gain.exponentialRampToValueAtTime(0.0001, at + 0.02 + Math.random() * 0.03);
        const p = c.createStereoPanner();
        p.pan.value = Math.random() * 1.2 - 0.6;
        src.connect(bp).connect(cg).connect(p).connect(out);
        src.start(at, Math.random() * 3);
        src.stop(at + 0.08);
      }
      timers.push(window.setTimeout(crackle, 60 + Math.random() * 700));
    };
    crackle();
  }

  if (id === 'ocean') {
    const s = noiseSrc(c, 'pink');
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 900;
    const g = c.createGain();
    g.gain.value = 0.2;
    const lfo = c.createOscillator();
    lfo.frequency.value = 0.09;
    const lg = c.createGain();
    lg.gain.value = 0.55;
    lfo.connect(lg).connect(g.gain);
    const lfo2 = c.createOscillator();
    lfo2.frequency.value = 0.09;
    const lg2 = c.createGain();
    lg2.gain.value = 700;
    lfo2.connect(lg2).connect(lp.frequency);
    s.connect(lp).connect(g).connect(out);
    s.start();
    lfo.start();
    lfo2.start();
    nodes.push(s, lfo, lfo2);
  }

  if (id === 'night') {
    const s = noiseSrc(c, 'pink');
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 350;
    const g = c.createGain();
    g.gain.value = 0.18;
    s.connect(lp).connect(g).connect(out);
    s.start();
    nodes.push(s);
    const chirp = () => {
      const t = c.currentTime;
      const f = 4200 + Math.random() * 900;
      const pan = Math.random() * 2 - 1;
      const reps = 2 + Math.floor(Math.random() * 3);
      for (let i = 0; i < reps; i++) {
        const o = c.createOscillator();
        o.frequency.value = f;
        const cg = c.createGain();
        const at = t + i * 0.07;
        cg.gain.setValueAtTime(0.0001, at);
        cg.gain.exponentialRampToValueAtTime(0.025, at + 0.01);
        cg.gain.exponentialRampToValueAtTime(0.0001, at + 0.05);
        const p = c.createStereoPanner();
        p.pan.value = pan;
        o.connect(cg).connect(p).connect(out);
        o.start(at);
        o.stop(at + 0.06);
      }
      timers.push(window.setTimeout(chirp, 300 + Math.random() * 1600));
    };
    chirp();
  }

  return {
    id,
    out,
    stop: () => {
      timers.forEach((t) => clearTimeout(t));
      const t = c.currentTime;
      out.gain.setTargetAtTime(0, t, 0.4);
      setTimeout(() => {
        nodes.forEach((n) => {
          try {
            n.stop();
          } catch {}
        });
        out.disconnect();
      }, 2500);
    },
  };
}

export function setAmbience(id: AmbienceId | null, volume: number) {
  const c = audio();
  if (cur && cur.id !== id) {
    cur.stop();
    cur = null;
  }
  if (!id) return;
  if (!cur) cur = build(id);
  cur.out.gain.setTargetAtTime(Math.max(0, Math.min(1, volume)) * 0.9, c.currentTime, 0.6);
}

export function currentAmbience() {
  return cur?.id ?? null;
}
