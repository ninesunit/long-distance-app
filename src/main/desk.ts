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

export interface Front {
  id: string;
  l: number;
  t: number;
  r: number;
  b: number;
  /** Lower-case exe name without ".exe", e.g. "code", "chrome". */
  exe: string;
  cls: string;
  title: string;
}

type Api = {
  list: () => { id: string; l: number; t: number; r: number; b: number; front: boolean }[];
  front: () => Front | null;
  moveCursor: (x: number, y: number) => void;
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
    const kernel32 = koffi.load('kernel32.dll');
    const SetCursorPos = user32.func('bool __stdcall SetCursorPos(int x, int y)');
    const GetWindowThreadProcessId = user32.func('uint32_t __stdcall GetWindowThreadProcessId(void *hwnd, _Out_ uint32_t *pid)');
    const GetWindowTextW = user32.func('int __stdcall GetWindowTextW(void *hwnd, _Out_ uint16_t *buf, int max)');
    const OpenProcess = kernel32.func('void * __stdcall OpenProcess(uint32_t access, bool inherit, uint32_t pid)');
    const CloseHandle = kernel32.func('bool __stdcall CloseHandle(void *h)');
    const QueryFullProcessImageNameW = kernel32.func('bool __stdcall QueryFullProcessImageNameW(void *h, uint32_t flags, _Out_ uint16_t *buf, _Inout_ uint32_t *size)');
    const DwmGetWindowAttribute = dwm.func('long __stdcall DwmGetWindowAttribute(void *hwnd, uint32_t attr, _Out_ void *pv, uint32_t cb)');
    const WS_EX_TOOLWINDOW = 0x80;
    const WS_EX_TRANSPARENT = 0x20;
    const WS_EX_NOACTIVATE = 0x08000000;
    const SKIP_CLASS = new Set(['Progman', 'WorkerW', 'Shell_TrayWnd', 'Shell_SecondaryTrayWnd', 'Windows.UI.Core.CoreWindow', 'NotifyIconOverflowWindow', 'TopLevelWindowForOverflowXamlIsland']);
    const rect = Buffer.alloc(16);
    const cloak = Buffer.alloc(4);
    const cls = new Uint16Array(64);
    const addr = (h: any) => String(koffi.address(h));

    const pidBuf = [0];
    const pathBuf = new Uint16Array(520);
    const titleBuf = new Uint16Array(160);
    const exeOf = new Map<number, string>();
    const frect = Buffer.alloc(16);
    const exeName = (pid: number): string => {
      const hit = exeOf.get(pid);
      if (hit !== undefined) return hit;
      let name = '';
      const h = OpenProcess(0x1000 /* QUERY_LIMITED_INFORMATION */, false, pid);
      if (h) {
        try {
          const size = [pathBuf.length];
          if (QueryFullProcessImageNameW(h, 0, pathBuf, size)) {
            const full = String.fromCharCode(...pathBuf.subarray(0, size[0]));
            name = (full.split(/[\\/]/).pop() ?? '').replace(/\.exe$/i, '').toLowerCase();
          }
        } finally {
          CloseHandle(h);
        }
      }
      if (exeOf.size > 200) exeOf.clear();
      exeOf.set(pid, name);
      return name;
    };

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
      moveCursor(x: number, y: number) {
        SetCursorPos(Math.round(x), Math.round(y));
      },
      front() {
        const h = GetForegroundWindow();
        if (!h) return null;
        if (DwmGetWindowAttribute(h, 9, frect, 16) !== 0) return null;
        const n = GetClassNameW(h, cls, 64);
        const c = n > 0 ? String.fromCharCode(...cls.subarray(0, n)) : '';
        GetWindowThreadProcessId(h, pidBuf);
        const tl = GetWindowTextW(h, titleBuf, titleBuf.length);
        return {
          id: addr(h),
          l: frect.readInt32LE(0),
          t: frect.readInt32LE(4),
          r: frect.readInt32LE(8),
          b: frect.readInt32LE(12),
          exe: pidBuf[0] ? exeName(pidBuf[0]) : '',
          cls: c,
          title: tl > 0 ? String.fromCharCode(...titleBuf.subarray(0, tl)) : '',
        };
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

  /** The window in front right now (null off Windows or when unknown). */
  front(): Front | null {
    try {
      return this.api?.front() ?? null;
    } catch {
      return null;
    }
  }
  /**
   * The cat bats your mouse pointer: a small push (DIP), eased over ~130 ms.
   * Gives up the moment you move the mouse yourself, or press a button.
   */
  nudgeCursor(dx: number, dy: number) {
    if (!this.api || this.nudging) return;
    const max = 60;
    dx = Math.max(-max, Math.min(max, Number(dx) || 0));
    dy = Math.max(-max, Math.min(max, Number(dy) || 0));
    if (Math.abs(dx) + Math.abs(dy) < 2) return;
    const start = screen.getCursorScreenPoint();
    this.nudging = true;
    let last = start;
    let i = 0;
    const steps = 8;
    const step = () => {
      const now = screen.getCursorScreenPoint();
      // the person moved it: hands off
      if (Math.abs(now.x - last.x) > 3 || Math.abs(now.y - last.y) > 3 || i >= steps) {
        this.nudging = false;
        return;
      }
      i++;
      const k = 1 - Math.pow(1 - i / steps, 3);
      const p = { x: Math.round(start.x + dx * k), y: Math.round(start.y + dy * k) };
      try {
        const phys = screen.dipToScreenPoint(p);
        this.api!.moveCursor(phys.x, phys.y);
      } catch {
        this.nudging = false;
        return;
      }
      last = p;
      setTimeout(step, 16);
    };
    step();
  }
  private nudging = false;

  ownHandles(): Set<string> {
    return this.ownIds();
  }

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
