// What the computer is up to, so the cat can fit in around it: is something
// fullscreen (a game, a film, a slideshow), is the microphone in use (a call),
// how busy the CPU is, which app is in front, and new files in Downloads.
//
// Everything here is cheap: one foreground-window probe every 2 s, a CPU delta
// from os.cpus(), a registry read for the microphone every 10 s, and one
// fs.watch on the Downloads folder. Nothing leaves this computer from here;
// the renderer decides what (if anything) to share, and only if asked to.

import { app, screen } from 'electron';
import os from 'os';
import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import type { Desk } from './desk';

export type AppKind = 'code' | 'read' | 'video' | 'game' | 'call' | 'music' | 'browser' | 'office' | 'other';

export interface SenseState {
  /** The front window covers its whole monitor (not the desktop, not us). */
  full: boolean;
  /** Front window is fullscreen on the monitor the cat lives on. */
  fullHere: boolean;
  /** A rough category of the app in front. */
  kind: AppKind;
  /** Some app is using the microphone right now. */
  mic: boolean;
  /** CPU load 0..1, smoothed. */
  cpu: number;
  t: number;
}

export interface DownloadEvent {
  name: string;
  path: string;
  size: number;
}

const KINDS: [AppKind, RegExp][] = [
  ['call', /^(zoom|teams|ms-teams|discord|slack|skype|webex|ciscowebexstart|facetime|whatsapp|telegram|signal)$/],
  ['code', /^(code|code - insiders|cursor|devenv|idea64|pycharm64|webstorm64|rider64|clion64|goland64|studio64|sublime_text|notepad\+\+|windowsterminal|wt|powershell|pwsh|cmd|godot.*|unity|blender|windsurf)$/],
  ['read', /^(acrord32|acrobat|sumatrapdf|foxitpdfreader|foxitreader|kindle|calibre|obsidian|notion|onenote|xodo)$/],
  ['office', /^(winword|excel|powerpnt|outlook|onenote|libreoffice.*|soffice.*)$/],
  ['video', /^(vlc|mpc-hc64|mpc-hc|mpc-be64|potplayermini64|potplayer.*|mpv|netflix|primevideo|disney.*|wmplayer|video\.ui|microsoft\.media\.player|plex.*|stremio)$/],
  ['music', /^(spotify|itunes|musicbee|foobar2000|aimp|tidal|deezer|applemusic)$/],
  ['game', /^(steam|steamwebhelper|epicgameslauncher|riotclientservices|leagueclient|league of legends|valorant.*|minecraft.*|javaw|robloxplayerbeta|genshinimpact|osu!|overwatch|cs2|dota2|fortniteclient.*|r5apex|eldenring|gta5|hollow_knight|stardew valley|terraria|rocketleague)$/],
  ['browser', /^(chrome|msedge|firefox|brave|opera|vivaldi|arc|zen|librewolf)$/],
];

export function kindOf(exe: string, title = ''): AppKind {
  const e = exe.toLowerCase();
  for (const [k, re] of KINDS) {
    if (re.test(e)) {
      // a browser in front of a video site counts as watching
      if (k === 'browser' && /youtube|netflix|twitch|prime video|disney\+|crunchyroll|hulu|max\b/i.test(title)) return 'video';
      if (k === 'browser' && /google meet|zoom|teams|discord/i.test(title)) return 'call';
      return k;
    }
  }
  return 'other';
}

const SKIP_FULL = new Set(['Progman', 'WorkerW', 'Shell_TrayWnd', 'Shell_SecondaryTrayWnd', 'Windows.UI.Core.CoreWindow', 'XamlExplorerHostIslandWindow', 'LockScreenControllerProxyWindow']);
const PARTIAL = /\.(crdownload|part|partial|download|tmp|opdownload|!ut)$/i;

export class Sense {
  private timer: NodeJS.Timeout | null = null;
  private micTimer: NodeJS.Timeout | null = null;
  private prevCpu: { idle: number; total: number } | null = null;
  private cpu = 0;
  private mic = false;
  private last = '';
  private lastSent = 0;
  private watcher: fs.FSWatcher | null = null;
  private seen = new Map<string, number>();
  private pending = new Map<string, NodeJS.Timeout>();

  constructor(
    private desk: Desk,
    private appDisplay: () => Electron.Display,
    private send: (s: SenseState) => void,
    private onDownload: (d: DownloadEvent) => void
  ) {}

  state: SenseState = { full: false, fullHere: false, kind: 'other', mic: false, cpu: 0, t: 0 };

  start() {
    this.stop();
    const tick = () => {
      try {
        this.poll();
      } catch {}
      this.timer = setTimeout(tick, 2000);
    };
    tick();
    const micTick = () => {
      this.readMic().finally(() => (this.micTimer = setTimeout(micTick, 10_000)));
    };
    if (process.platform === 'win32') micTick();
    this.watchDownloads();
  }

  stop() {
    if (this.timer) clearTimeout(this.timer);
    if (this.micTimer) clearTimeout(this.micTimer);
    this.timer = this.micTimer = null;
    this.watcher?.close();
    this.watcher = null;
    for (const t of this.pending.values()) clearTimeout(t);
    this.pending.clear();
  }

  private sampleCpu() {
    const cs = os.cpus();
    let idle = 0;
    let total = 0;
    for (const c of cs) {
      const t = c.times;
      idle += t.idle;
      total += t.user + t.nice + t.sys + t.idle + t.irq;
    }
    if (this.prevCpu && total > this.prevCpu.total) {
      const load = 1 - (idle - this.prevCpu.idle) / (total - this.prevCpu.total);
      this.cpu = this.cpu * 0.6 + Math.max(0, Math.min(1, load)) * 0.4;
    }
    this.prevCpu = { idle, total };
  }

  private poll() {
    this.sampleCpu();
    let full = false;
    let fullHere = false;
    let kind: AppKind = 'other';
    const f = this.desk.front();
    if (f && !this.desk.ownHandles().has(f.id)) {
      kind = kindOf(f.exe, f.title);
      if (!SKIP_FULL.has(f.cls)) {
        const r = screen.screenToDipRect(null, { x: f.l, y: f.t, width: f.r - f.l, height: f.b - f.t });
        const d = screen.getDisplayMatching(r);
        const b = d.bounds;
        // covers the whole monitor, taskbar included (a maximized window leaves the taskbar)
        full = r.x <= b.x + 1 && r.y <= b.y + 1 && r.x + r.width >= b.x + b.width - 1 && r.y + r.height >= b.y + b.height - 1;
        fullHere = full && d.id === this.appDisplay().id;
      }
    }
    if (this.mic && kind !== 'call' && kind !== 'game') kind = kind === 'other' || kind === 'browser' ? 'call' : kind;
    const s: SenseState = { full, fullHere, kind, mic: this.mic, cpu: Math.round(this.cpu * 100) / 100, t: Date.now() };
    const key = `${full}|${fullHere}|${kind}|${s.mic}|${Math.round(s.cpu * 10)}`;
    this.state = s;
    // send on change, and every 10 s anyway so the overlay knows it is still true
    if (key === this.last && s.t - this.lastSent < 10_000) return;
    this.last = key;
    this.lastSent = s.t;
    this.send(s);
  }

  /**
   * Windows keeps a "last used" record for every app that asks for the
   * microphone; while one is using it right now its LastUsedTimeStop is 0.
   */
  private readMic(): Promise<void> {
    return new Promise((resolve) => {
      const key = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\microphone';
      execFile('reg', ['query', key, '/s', '/v', 'LastUsedTimeStop'], { windowsHide: true, timeout: 4000 }, (err, out) => {
        if (!err && typeof out === 'string') {
          this.mic = /LastUsedTimeStop\s+REG_QWORD\s+0x0\s*$/im.test(out);
        }
        resolve();
      });
    });
  }

  private watchDownloads() {
    let dir = '';
    try {
      dir = app.getPath('downloads');
      if (!fs.existsSync(dir)) return;
      this.watcher = fs.watch(dir, { persistent: false }, (_ev, file) => {
        if (!file) return;
        const name = String(file);
        if (name.startsWith('.') || name.startsWith('~') || PARTIAL.test(name)) return;
        this.settle(path.join(dir, name), name);
      });
      this.watcher.on('error', () => {
        this.watcher?.close();
        this.watcher = null;
      });
    } catch {
      this.watcher = null;
    }
  }

  /** Wait until the file stops growing, then tell the cat (once per file). */
  private settle(full: string, name: string) {
    const old = this.pending.get(full);
    if (old) clearTimeout(old);
    let lastSize = -1;
    const check = (tries: number) => {
      fs.stat(full, (err, st) => {
        if (err || !st.isFile()) return this.pending.delete(full);
        if (st.size !== lastSize && tries < 20) {
          lastSize = st.size;
          this.pending.set(full, setTimeout(() => check(tries + 1), 1500));
          return;
        }
        this.pending.delete(full);
        // a file that was already there (just touched or renamed in place) is not news
        if (Date.now() - st.birthtimeMs > 10 * 60_000) return;
        const prev = this.seen.get(full);
        if (prev && Date.now() - prev < 30 * 60_000) return;
        this.seen.set(full, Date.now());
        if (this.seen.size > 200) this.seen.clear();
        if (st.size > 0) this.onDownload({ name, path: full, size: st.size });
      });
    };
    this.pending.set(full, setTimeout(() => check(0), 1200));
  }
}
