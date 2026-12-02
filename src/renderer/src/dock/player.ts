// Shared music player. Both computers follow the same couple/player record:
// whichever of you presses play, pause, skip or seek writes it, and each side
// keeps its own audio within a second of the shared position.

import { ld, getIdentity, getPrefs, getCached, listNow, bus } from '../lib/api';
import type { PlayerState, Rec, Song } from '@shared/types';

declare global {
  interface Window {
    YT?: any;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let ytReady: Promise<void> | null = null;
function loadYouTube(): Promise<void> {
  if (ytReady) return ytReady;
  ytReady = new Promise((resolve) => {
    if (window.YT?.Player) return resolve();
    window.onYouTubeIframeAPIReady = () => resolve();
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    document.head.appendChild(s);
  });
  return ytReady;
}

/** Perceptual volume: sliders feel even across their whole range. */
export function musicGain() {
  const p = getPrefs();
  const v = Math.max(0, Math.min(1, p.volume * p.music));
  return v * v;
}

export function targetPos(st: PlayerState, now = Date.now()) {
  return st.playing ? st.pos + Math.max(0, now - st.at) / 1000 : st.pos;
}

export class Player {
  private audio = new Audio();
  private yt: any = null;
  private ytHost: HTMLDivElement;
  private objUrl: string | null = null;
  private loadedId: string | null = null;
  private loadedKind: 'file' | 'yt' | null = null;
  private state: PlayerState | null = null;
  private timer: number;
  private analyser: AnalyserNode | null = null;
  private level = 0;

  constructor() {
    this.audio.preload = 'auto';
    this.audio.crossOrigin = 'anonymous';
    this.audio.addEventListener('ended', () => this.onEnded());
    this.ytHost = document.createElement('div');
    this.ytHost.style.cssText = 'position:fixed;left:-10000px;top:0;width:320px;height:180px;pointer-events:none;';
    document.body.appendChild(this.ytHost);
    this.timer = window.setInterval(() => this.tick(), 250);
  }

  private me() {
    return getIdentity()?.deviceId ?? '';
  }

  setState(st: PlayerState | null) {
    this.state = st;
    this.sync();
  }

  private async songList(): Promise<Rec<Song>[]> {
    const l = await listNow<Song>('songs');
    return l.sort((a, b) => a.data.at - b.data.at);
  }

  /** Apply a command (from either computer's UI) by writing the shared state. */
  async command(cmd: string, arg?: any) {
    const cur: PlayerState = this.state ?? { songId: null, playing: false, pos: 0, at: Date.now(), by: this.me() };
    const now = Date.now();
    const pos = targetPos(cur, now);
    const write = (p: Partial<PlayerState>) => ld.put('couple', 'player', { ...cur, pos, at: now, by: this.me(), ...p } satisfies PlayerState);
    const songs = await this.songList();
    const idx = songs.findIndex((s) => s.id === cur.songId);
    switch (cmd) {
      case 'play':
        if (!cur.songId && songs.length) return write({ songId: songs[0].id, playing: true, pos: 0 });
        return write({ playing: true });
      case 'pause':
        return write({ playing: false });
      case 'toggle':
        if (!cur.songId && songs.length) return write({ songId: songs[0].id, playing: true, pos: 0 });
        return write({ playing: !cur.playing });
      case 'seek':
        return write({ pos: Math.max(0, Number(arg) || 0) });
      case 'song':
        return write({ songId: String(arg), playing: true, pos: 0 });
      case 'next':
      case 'prev': {
        if (!songs.length) return;
        let n: number;
        if (cmd === 'next' && cur.shuffle && songs.length > 1) {
          do n = Math.floor(Math.random() * songs.length);
          while (n === idx);
        } else n = (idx + (cmd === 'next' ? 1 : -1) + songs.length) % songs.length;
        if (cmd === 'prev' && pos > 4) return write({ pos: 0 });
        return write({ songId: songs[n].id, playing: true, pos: 0 });
      }
      case 'shuffle':
        return write({ shuffle: !cur.shuffle });
    }
  }

  private onEnded() {
    // Only one computer advances the queue: whoever last touched the player.
    const st = this.state;
    if (st && st.playing && st.by === this.me()) this.command('next');
    else if (st && st.playing && !st.by) this.command('next');
  }

  private async sync() {
    const st = this.state;
    const vol = musicGain();
    if (!st || !st.songId) {
      this.audio.pause();
      this.yt?.pauseVideo?.();
      return;
    }
    const song = getCached<Song>('songs', st.songId)?.data ?? (await ld.get('songs', st.songId))?.data;
    if (!song) return;
    const want = targetPos(st);
    if (song.youtube) {
      if (this.loadedKind === 'file') this.audio.pause();
      await loadYouTube();
      if (!this.yt) {
        await new Promise<void>((resolve) => {
          this.yt = new window.YT.Player(this.ytHost.appendChild(document.createElement('div')), {
            width: 320,
            height: 180,
            videoId: song.youtube,
            playerVars: { autoplay: 0, controls: 0, disablekb: 1, playsinline: 1, origin: location.origin },
            events: {
              onReady: () => resolve(),
              onStateChange: (e: any) => e.data === 0 && this.onEnded(),
            },
          });
        });
        this.loadedId = null;
      }
      if (this.loadedId !== st.songId) {
        this.loadedId = st.songId;
        this.loadedKind = 'yt';
        if (st.playing) this.yt.loadVideoById({ videoId: song.youtube, startSeconds: want });
        else this.yt.cueVideoById({ videoId: song.youtube, startSeconds: want });
      } else {
        const cur = this.yt.getCurrentTime?.() ?? 0;
        if (Math.abs(cur - want) > 1.5) this.yt.seekTo(want, true);
        if (st.playing) this.yt.playVideo();
        else this.yt.pauseVideo();
      }
      this.yt.setVolume?.(Math.round(vol * 100));
      return;
    }
    if (song.blob) {
      if (this.loadedKind === 'yt') this.yt?.pauseVideo?.();
      if (this.loadedId !== st.songId) {
        this.loadedId = st.songId;
        this.loadedKind = 'file';
        try {
          const res = await fetch(`ldblob://b/${encodeURIComponent(song.blob)}`);
          if (!res.ok) throw new Error('missing');
          const blob = await res.blob();
          if (this.objUrl) URL.revokeObjectURL(this.objUrl);
          this.objUrl = URL.createObjectURL(blob);
          this.audio.src = this.objUrl;
          await new Promise((r) => this.audio.addEventListener('loadedmetadata', r, { once: true }));
        } catch {
          // file still syncing; retry on next tick
          this.loadedId = null;
          return;
        }
      }
      this.audio.volume = Math.max(0, Math.min(1, vol));
      const w = targetPos(st);
      if (Math.abs(this.audio.currentTime - w) > 1.2 && isFinite(w)) this.audio.currentTime = Math.min(w, (this.audio.duration || w + 1) - 0.25);
      if (st.playing && this.audio.paused) this.audio.play().catch(() => {});
      if (!st.playing && !this.audio.paused) this.audio.pause();
    }
  }

  private tick() {
    const st = this.state;
    let time = 0;
    let duration = 0;
    if (this.loadedKind === 'file') {
      time = this.audio.currentTime;
      duration = this.audio.duration || 0;
    } else if (this.loadedKind === 'yt' && this.yt?.getCurrentTime) {
      time = this.yt.getCurrentTime() || 0;
      duration = this.yt.getDuration?.() || 0;
    }
    if (st?.playing) {
      // gentle drift correction
      const want = targetPos(st);
      if (this.loadedKind === 'file' && Math.abs(time - want) > 1.5 && this.audio.readyState > 1) this.sync();
      if (this.loadedKind === 'file' && this.audio.paused && this.audio.readyState > 1) this.audio.play().catch(() => {});
      if (!this.loadedId) this.sync();
    }
    this.level = st?.playing ? 0.4 + 0.6 * Math.abs(Math.sin(Date.now() / 180)) : 0;
    bus({ t: 'player-state', time, duration, songId: st?.songId ?? null, playing: !!st?.playing, level: this.level });
  }

  applyVolume() {
    const vol = musicGain();
    this.audio.volume = Math.max(0, Math.min(1, vol));
    this.yt?.setVolume?.(Math.round(vol * 100));
  }
}
