// Desk awareness for the cat: which app windows are on screen, where their top
// edges are (the parts not covered by other windows), which one is in front,
// and whether the person is at the computer. The overlay turns the visible top
// edges into ledges the cat can jump onto, walk along and nap on.
//
// Windows only. Uses koffi to call user32/dwmapi directly: no native build.

import { screen, powerMonitor, type BrowserWindow } from 'electron';
import { appDisplay } from './windows';

export interface Ledge {
  id: string; // window handle
  x0: number; // DIP, relative to the primary display
  x1: number;
  y: number; // top edge, DIP from the top of the primary display
  front: boolean; // the focused window
}

export interface DeskState {
  ledges: Ledge[];
  idle: number; // seconds since the last keyboard or mouse input
  t: number;
}

type Api = {
  list: () => { id: string; l: number; t: number; r: number; b: number; front: boolean }[];
};

function loadApi(): Api | null {
  if (process.platform !== 'win32') return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const koffi = require('koffi');
    const user32 = koffi.load('user32.dll');
    const dwm = koffi.load('dwmapi.dll');
    const EnumProc = koffi.proto('bool __stdcall LdEnumProc(void *hwnd, intptr_t lp)');
    const EnumWindows = user32.func('bool __stdcall EnumWindows(LdEnumProc *cb, intptr_t lp)');
    const IsWindowVisible = user32.func('bool __stdcall IsWindowVisible(void *hwnd)');
    const IsIconic = user32.func('bool __stdcall IsIconic(void *hwnd)');
    const IsZoomed = user32.func('bool __stdcall IsZoomed(void *hwnd)');
    const GetWindowTextLengthW = user32.func('int __stdcall GetWindowTextLengthW(void *hwnd)');
    const GetWindowLongW = user32.func('long __stdcall GetWindowLongW(void *hwnd, int idx)');
    const GetForegroundWindow = user32.func('void * __stdcall GetForegroundWindow()');
    const GetClassNameW = user32.func('int __stdcall GetClassNameW(void *hwnd, _Out_ uint16_t *buf, int max)');
    const DwmGetWindowAttribute = dwm.func('long __stdcall DwmGetWindowAttribute(void *hwnd, uint32_t attr, _Out_ void *pv, uint32_t cb)');
    const WS_EX_TOOLWINDOW = 0x80;
    const WS_EX_TRANSPARENT = 0x20;
    const WS_EX_NOACTIVATE = 0x08000000;
    const SKIP_CLASS = new Set(['Progman', 'WorkerW', 'Shell_TrayWnd', 'Shell_SecondaryTrayWnd', 'Windows.UI.Core.CoreWindow', 'NotifyIconOverflowWindow', 'TopLevelWindowForOverflowXamlIsland']);
    const rect = Buffer.alloc(16);
    const cloak = Buffer.alloc(4);
    const cls = new Uint16Array(64);
    const addr = (h: any) => String(koffi.address(h));

    let cb: any = null;
    // The callback is registered once, so it must write into the *current*
    // call's list (it used to keep filling the very first one, which left
    // every later scan empty and the cat with nothing to climb).
    let out: ReturnType<Api['list']> = [];
    let fgId = '';
    return {
      list() {
        out = [];
        const fg = GetForegroundWindow();
        fgId = fg ? addr(fg) : '';
        if (!cb)
          cb = koffi.register((h: any) => {
            try {
              if (!IsWindowVisible(h) || IsIconic(h)) return true;
              if (GetWindowTextLengthW(h) === 0) return true;
              const ex = GetWindowLongW(h, -20) >>> 0;
              if (ex & (WS_EX_TOOLWINDOW | WS_EX_TRANSPARENT | WS_EX_NOACTIVATE)) return true;
              if (DwmGetWindowAttribute(h, 14, cloak, 4) === 0 && cloak.readInt32LE(0) !== 0) return true;
              const n = GetClassNameW(h, cls, 64);
              if (n > 0 && SKIP_CLASS.has(String.fromCharCode(...cls.subarray(0, n)))) return true;
              if (DwmGetWindowAttribute(h, 9, rect, 16) !== 0) return true;
              const id = addr(h);
              const r = { id, l: rect.readInt32LE(0), t: rect.readInt32LE(4), r: rect.readInt32LE(8), b: rect.readInt32LE(12), front: id === fgId };
              // Maximized windows still hide what is behind them, but they are no ledge.
              (r as any).max = IsZoomed(h);
              out.push(r);
            } catch {}
            return true;
          }, koffi.pointer(EnumProc));
        EnumWindows(cb, 0);
        return out;
      },
    };
  } catch (e) {
    console.warn('desk: window tracking unavailable', e);
    return null;
  }
}

/**
 * Turn raw window rectangles (front to back) into visible top-edge segments.
 * Pure function so it can be unit tested.
 */
export function ledgesFrom(
  wins: { id: string; l: number; t: number; r: number; b: number; front?: boolean; max?: boolean }[],
  area: { x: number; y: number; width: number; height: number },
  minWidth = 90
): Ledge[] {
  const out: Ledge[] = [];
  const above: typeof wins = [];
  const groundY = area.y + area.height;
  for (const w of wins) {
    const width = w.r - w.l;
    const height = w.b - w.t;
    const usable = !w.max && width >= 140 && height >= 80 && w.t > area.y + 40 && w.t < groundY - 60;
    if (usable) {
      // Start with the edge clipped to the screen, then cut away covered parts.
      let segs: [number, number][] = [[Math.max(w.l, area.x), Math.min(w.r, area.x + area.width)]];
      for (const a of above) {
        // A window in front covers this edge if the edge's row lies inside it.
        if (!(a.t <= w.t + 2 && a.b > w.t - 2)) continue;
        const next: [number, number][] = [];
        for (const [s0, s1] of segs) {
          if (a.r <= s0 || a.l >= s1) next.push([s0, s1]);
          else {
            if (a.l > s0) next.push([s0, a.l]);
            if (a.r < s1) next.push([a.r, s1]);
          }
        }
        segs = next;
        if (!segs.length) break;
      }
      for (const [s0, s1] of segs) {
        if (s1 - s0 >= minWidth) out.push({ id: w.id, x0: s0 - area.x, x1: s1 - area.x, y: w.t - area.y, front: !!w.front });
      }
    }
    above.push(w);
  }
  return out;
}

export class Desk {
  private api: Api | null = null;
  private timer: NodeJS.Timeout | null = null;
  private last = '';
  private lastIdle = -1;

  constructor(private send: (s: DeskState) => void, private ownWindows: () => BrowserWindow[]) {}

  /** What the last poll saw, for tests and debugging. */
  debug: { api: boolean; raw: number; own: number; error?: string; wins?: any[] } = { api: false, raw: 0, own: 0 };

  start() {
    (globalThis as any).__ldDesk = this;
    this.api = loadApi();
    this.debug.api = !!this.api;
    this.stop();
    this.loop();
  }

  /** Poll slowly while nothing moves, and quickly while a window is being dragged, so the cat rides it smoothly. */
  private loop() {
    let changed = false;
    try {
      changed = this.poll();
    } catch {
      changed = false;
    }
    if (changed) this.fastUntil = Date.now() + 600;
    this.timer = setTimeout(() => this.loop(), Date.now() < this.fastUntil ? 33 : 140);
  }
  private fastUntil = 0;

  stop() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private ownIds(): Set<string> {
    const s = new Set<string>();
    for (const w of this.ownWindows()) {
      try {
        const buf = w.getNativeWindowHandle();
        s.add(String(buf.length >= 8 ? buf.readBigUInt64LE(0) : buf.readUInt32LE(0)));
      } catch {}
    }
    return s;
  }

  /** Returns true when the windows moved since last time. */
  private poll(): boolean {
    const idle = powerMonitor.getSystemIdleTime();
    let ledges: Ledge[] = [];
    if (this.api) {
      try {
        const own = this.ownIds();
        const d = appDisplay();
        const all = this.api.list();
        const raw = all.filter((w) => !own.has(w.id));
        this.debug = { api: true, raw: all.length, own: own.size, wins: raw.slice(0, 12) };
        // Window rects are physical pixels; the overlay works in DIPs.
        const dip = raw.map((w) => {
          const r = screen.screenToDipRect(null, { x: w.l, y: w.t, width: w.r - w.l, height: w.b - w.t });
          return { ...w, l: r.x, t: r.y, r: r.x + r.width, b: r.y + r.height };
        });
        ledges = ledgesFrom(dip, d.workArea).map((l) => ({ ...l, x0: l.x0 + d.workArea.x - d.bounds.x, x1: l.x1 + d.workArea.x - d.bounds.x, y: l.y + d.workArea.y - d.bounds.y }));
      } catch (e) {
        this.debug.error = String(e);
        ledges = [];
      }
    }
    const key = JSON.stringify(ledges.map((l) => [l.id, Math.round(l.x0), Math.round(l.x1), Math.round(l.y), l.front ? 1 : 0]));
    const idleBucket = Math.min(idle, 3600);
    const moved = key !== this.last;
    if (!moved && Math.abs(idleBucket - this.lastIdle) < 5) return false;
    this.last = key;
    this.lastIdle = idleBucket;
    this.send({ ledges, idle, t: Date.now() });
    return moved;
  }
}
