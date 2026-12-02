// Push-to-talk walkie-talkie. Microphone audio is captured with an
// AudioWorklet, downsampled to 16 kHz 16-bit PCM and streamed straight to the
// partner over the peer link (no WebRTC, no servers). The receiver plays it
// through a small jitter buffer and a cozy lo-fi radio filter.

import { ld, getPrefs } from '../lib/api';
import { play } from '../lib/sfx';

const RATE = 16000;

const CAPTURE = `
class Cap extends AudioWorkletProcessor {
  constructor(){ super(); this.buf=[]; this.n=0; }
  process(inputs){
    const ch = inputs[0] && inputs[0][0];
    if (ch) { this.buf.push(new Float32Array(ch)); this.n += ch.length; }
    if (this.n >= 2048) {
      const out = new Float32Array(this.n); let o = 0;
      for (const b of this.buf) { out.set(b, o); o += b.length; }
      this.port.postMessage(out, [out.buffer]); this.buf = []; this.n = 0;
    }
    return true;
  }
}
registerProcessor('ld-cap', Cap);`;

const PLAYER = `
class Play extends AudioWorkletProcessor {
  constructor(){
    super(); this.q=[]; this.cur=null; this.pos=0; this.primed=false; this.level=0;
    this.port.onmessage = (e) => { this.q.push(e.data); };
  }
  process(_i, outputs){
    const out = outputs[0][0];
    let queued = this.q.reduce((s,b)=>s+b.length,0) + (this.cur ? this.cur.length - this.pos : 0);
    if (!this.primed && queued < sampleRate * 0.12) { out.fill(0); return true; }
    this.primed = true;
    let peak = 0;
    for (let i=0;i<out.length;i++){
      if (!this.cur || this.pos >= this.cur.length){ this.cur = this.q.shift() || null; this.pos = 0; }
      if (!this.cur){ out[i]=0; this.primed=false; continue; }
      const v = this.cur[this.pos++]; out[i]=v; const a = v<0?-v:v; if (a>peak) peak=a;
    }
    this.level = Math.max(peak, this.level*0.9);
    if (currentFrame % 2048 < 128) this.port.postMessage(this.level);
    return true;
  }
}
registerProcessor('ld-play', Play);`;

function curve(amount: number) {
  const n = 2048;
  const c = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1;
    c[i] = ((3 + amount) * x * 20 * (Math.PI / 180)) / (Math.PI + amount * Math.abs(x));
  }
  return c;
}

export class Walkie {
  private capCtx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private capNode: AudioWorkletNode | null = null;
  private playCtx: AudioContext | null = null;
  private playNode: AudioWorkletNode | null = null;
  private playReady: Promise<void> | null = null;
  private outGain: GainNode | null = null;
  private rxTimer: number | null = null;
  tx = false;
  rx = false;
  level = 0;
  onChange: () => void = () => {};

  async start() {
    if (this.tx) return;
    this.tx = true;
    this.onChange();
    play('walkieOn');
    try {
      const prefs = getPrefs();
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          deviceId: prefs.micId ? { exact: prefs.micId } : undefined,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
      });
      if (!this.tx) return this.cleanupCapture();
      const ctx = new AudioContext();
      this.capCtx = ctx;
      if (ctx.state === 'suspended') await ctx.resume().catch(() => {});
      await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([CAPTURE], { type: 'text/javascript' })));
      if (!this.tx) return this.cleanupCapture();
      const src = ctx.createMediaStreamSource(this.stream);
      const node = new AudioWorkletNode(ctx, 'ld-cap');
      this.capNode = node;
      // Chromium only runs nodes that lead to the speakers, so route the
      // capture node into a silent gain. Without this nothing is ever sent.
      const mute = ctx.createGain();
      mute.gain.value = 0;
      node.connect(mute).connect(ctx.destination);
      const ratio = ctx.sampleRate / RATE;
      node.port.onmessage = (e) => {
        const f = e.data as Float32Array;
        const n = Math.floor(f.length / ratio);
        const pcm = new Int16Array(n);
        let peak = 0;
        for (let i = 0; i < n; i++) {
          // average the samples in each window (cheap anti-alias)
          const a = Math.floor(i * ratio);
          const b = Math.min(f.length, Math.floor((i + 1) * ratio));
          let s = 0;
          for (let j = a; j < b; j++) s += f[j];
          const v = Math.max(-1, Math.min(1, s / Math.max(1, b - a)));
          pcm[i] = v * 32767;
          peak = Math.max(peak, Math.abs(v));
        }
        this.level = peak;
        ld.liveBin('walkie-pcm', new Uint8Array(pcm.buffer));
      };
      src.connect(node);
      ld.live({ t: 'walkie', on: true, by: '' });
    } catch (err) {
      console.warn('walkie mic failed', err);
      this.tx = false;
      this.onChange();
      play('error');
    }
  }

  stop() {
    if (!this.tx) return;
    this.tx = false;
    this.level = 0;
    this.onChange();
    play('walkieOff');
    ld.live({ t: 'walkie', on: false, by: '' });
    this.cleanupCapture();
  }

  private cleanupCapture() {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.capNode?.disconnect();
    this.capNode = null;
    this.capCtx?.close().catch(() => {});
    this.capCtx = null;
  }

  private ensurePlayer(): Promise<void> {
    // One player for the whole session: chunks that arrive while it is still
    // loading wait for it instead of each building their own.
    if (!this.playReady) this.playReady = this.buildPlayer().catch((e) => {
      this.playReady = null;
      throw e;
    });
    return this.playReady;
  }

  setVolume(v: number) {
    if (this.outGain) this.outGain.gain.value = 1.6 * v;
  }

  private async buildPlayer() {
    const ctx = new AudioContext({ sampleRate: RATE });
    this.playCtx = ctx;
    const prefs = getPrefs();
    if (prefs.speakerId && (ctx as any).setSinkId) (ctx as any).setSinkId(prefs.speakerId).catch(() => {});
    await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([PLAYER], { type: 'text/javascript' })));
    const node = new AudioWorkletNode(ctx, 'ld-play');
    node.port.onmessage = (e) => (this.level = e.data);
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 320;
    const bp = ctx.createBiquadFilter();
    bp.type = 'peaking';
    bp.frequency.value = 1700;
    bp.gain.value = 5;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 3600;
    const shaper = ctx.createWaveShaper();
    shaper.curve = curve(5);
    const g = ctx.createGain();
    g.gain.value = 1.6 * prefs.volume;
    this.outGain = g;
    node.connect(hp).connect(bp).connect(shaper).connect(lp).connect(g).connect(ctx.destination);
    this.playNode = node;
  }

  async receive(bytes: Uint8Array) {
    // Copy out of the IPC buffer right away (it may be reused while we wait).
    const n = Math.floor(bytes.byteLength / 2);
    const view = new DataView(bytes.buffer, bytes.byteOffset, n * 2);
    const f = new Float32Array(n);
    for (let i = 0; i < n; i++) f[i] = view.getInt16(i * 2, true) / 32768;
    try {
      await this.ensurePlayer();
    } catch (e) {
      console.warn('walkie player failed', e);
      return;
    }
    if (this.playCtx?.state === 'suspended') this.playCtx.resume().catch(() => {});
    this.playNode!.port.postMessage(f, [f.buffer]);
    if (!this.rx) {
      this.rx = true;
      this.onChange();
    }
    if (this.rxTimer) clearTimeout(this.rxTimer);
    this.rxTimer = window.setTimeout(() => {
      this.rx = false;
      this.level = 0;
      this.onChange();
    }, 500);
  }
}
