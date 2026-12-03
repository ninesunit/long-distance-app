import { BrowserWindow, screen, app } from 'electron';
import path from 'path';
import type { HubPage } from '../shared/types';

let baseUrl = 'http://localhost:5173';
export function setRendererBase(url: string) {
  baseUrl = url;
}
/**
 * Chromium keeps page zoom per host, so the hub (which is zoomed out a little)
 * is served from "localhost" and the overlay and dock from "127.0.0.1". Same
 * local server, but the hub's zoom can no longer shrink the overlay, which
 * threw off clicking the cat and the laser position.
 */
export function rendererUrl(page: string) {
  try {
    const u = new URL(baseUrl);
    u.hostname = page.startsWith('hub') ? 'localhost' : '127.0.0.1';
    return `${u.origin}/${page}`;
  } catch {
    return `${baseUrl}/${page}`;
  }
}

const preload = path.join(__dirname, '..', 'preload', 'index.js');

let overlay: BrowserWindow | null = null;
let dock: BrowserWindow | null = null;
let hub: BrowserWindow | null = null;
let pendingPage: { page: HubPage; arg?: any } | null = null;

export const DOCK_W = 1180; // wide enough for the paired bar; it is see-through and click-through
const DOCK_W_OLD = 860; // saved x positions are for a window this wide, so the bar centre stays put
export const DOCK_H = 150; // the bar's frame as positions were saved before 1.5
const DOCK_TALL = 360; // the real window: taller, so menus above the bar fit
const VDOCK_W = 380;
const VDOCK_H = 620;
let dockVertical = false;
export const MINI = 84;
let dockMini = false;
// where the fold button sits inside the full dock window: the icon goes there
let miniAnchor: { x: number; y: number } | null = null;
let hideTimer: NodeJS.Timeout | null = null;

/** Window/taskbar icon (the exe icon is set by the installer; this covers dev and the taskbar). */
export function appIcon() {
  const dir = app.isPackaged ? path.join(__dirname, '..', '..', 'renderer') : path.join(app.getAppPath(), 'assets');
  return path.join(dir, 'icons', 'app.png');
}

function baseWebPrefs() {
  return {
    preload,
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
    backgroundThrottling: false,
    spellcheck: false,
    // Audio from the partner (walkie-talkie, music) must start without a click here.
    autoplayPolicy: 'no-user-gesture-required' as const,
  };
}

export function allWindows(): BrowserWindow[] {
  return [overlay, dock, hub].filter((w): w is BrowserWindow => !!w && !w.isDestroyed());
}

export function broadcast(channel: string, ...args: any[]) {
  for (const w of allWindows()) w.webContents.send(channel, ...args);
}

// ---------------------------------------------------------------------------
// Overlay: transparent, click-through, covers the primary display. The cat,
// toys, laser, polaroids and arrival animations live here.
// ---------------------------------------------------------------------------

export function createOverlay(): BrowserWindow {
  const d = screen.getPrimaryDisplay();
  const { x, y, width, height } = d.bounds;
  const win = new BrowserWindow({
    x,
    y,
    width,
    height,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    focusable: false,
    hasShadow: false,
    show: false,
    type: 'toolbar',
    backgroundColor: '#00000000',
    webPreferences: baseWebPrefs(),
  });
  win.setIgnoreMouseEvents(true, { forward: true });
  win.setAlwaysOnTop(true, 'screen-saver', 1);
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  // always 100%: its coordinates must match the screen exactly
  win.webContents.on('did-finish-load', () => win.webContents.setZoomFactor(1));
  win.loadURL(rendererUrl('overlay.html'));
  win.once('ready-to-show', () => win.showInactive());
  win.webContents.on('render-process-gone', () => !win.isDestroyed() && win.webContents.reload());
  win.on('closed', () => (overlay = null));
  overlay = win;

  // Keep the overlay on top of other always-on-top windows (e.g. the taskbar).
  const keepTop = setInterval(() => {
    if (!overlay || overlay.isDestroyed()) return clearInterval(keepTop);
    overlay.setAlwaysOnTop(true, 'screen-saver', 1);
    // the dock stays above the overlay, so it can be clicked even while the
    // overlay takes the mouse (laser mode)
    if (dock && !dock.isDestroyed()) dock.setAlwaysOnTop(true, 'screen-saver', 2);
  }, 1500);

  const refit = () => {
    if (!overlay || overlay.isDestroyed()) return;
    const b = screen.getPrimaryDisplay().bounds;
    overlay.setBounds(b);
    overlay.webContents.send('screen', screenInfo());
  };
  screen.on('display-metrics-changed', refit);
  screen.on('display-added', refit);
  screen.on('display-removed', refit);
  return win;
}

export function screenInfo() {
  const d = screen.getPrimaryDisplay();
  return {
    bounds: d.bounds,
    workArea: d.workArea,
    scale: d.scaleFactor,
  };
}

export function setOverlayInteractive(on: boolean) {
  if (!overlay || overlay.isDestroyed()) return;
  overlay.setIgnoreMouseEvents(!on, { forward: true });
}

export function getOverlay() {
  return overlay;
}

// ---------------------------------------------------------------------------
// Dock: the little floating bar of buttons.
// ---------------------------------------------------------------------------

function onScreen(b: { x: number; y: number; width: number; height: number }) {
  const d = screen.getDisplayMatching(b).workArea;
  const x = Math.min(Math.max(b.x, d.x - b.width + 60), d.x + d.width - 60);
  const y = Math.min(Math.max(b.y, d.y), d.y + d.height - Math.min(b.height, 60));
  return { ...b, x: Math.round(x), y: Math.round(y) };
}

type DockPos = { x: number | null; y: number | null; edge?: 'bottom' | 'right'; mini?: boolean; mx?: number | null; my?: number | null; vx?: number | null; vy?: number | null };

/** The full dock window for the current layout, from the saved position. */
function fullBounds(pos: DockPos) {
  const wa = screen.getPrimaryDisplay().workArea;
  if (dockVertical)
    return onScreen({
      x: pos.vx ?? wa.x + wa.width - VDOCK_W - 6,
      y: pos.vy ?? Math.round(wa.y + wa.height / 2 - VDOCK_H / 2),
      width: VDOCK_W,
      height: Math.min(VDOCK_H, wa.height),
    });
  // saved y is the top of the old 150 px frame; keep the bar's bottom edge there
  const y = pos.y ?? Math.round(wa.y + wa.height - DOCK_H - 6);
  const x = pos.x != null ? pos.x - (DOCK_W - DOCK_W_OLD) / 2 : Math.round(wa.x + wa.width / 2 - DOCK_W / 2);
  return onScreen({ x, y: y + DOCK_H - DOCK_TALL, width: DOCK_W, height: DOCK_TALL });
}

/** Where the centre of the bar sits inside the full window. */
function barCentre(w: number, h: number) {
  return dockVertical ? { x: w - 40, y: h / 2 } : { x: w / 2, y: h - 40 };
}

/** Position to save for the full dock (in the same terms fullBounds reads). */
export function dockSavePos(b: { x: number; y: number }): Partial<DockPos> {
  return dockVertical ? { vx: b.x, vy: b.y } : { x: b.x + (DOCK_W - DOCK_W_OLD) / 2, y: b.y - DOCK_H + DOCK_TALL };
}

export function isDockVertical() {
  return dockVertical;
}

/** Switch between the horizontal bar and the vertical one. */
export function setDockVertical(on: boolean, pos: DockPos) {
  if (on === dockVertical) return;
  dockVertical = on;
  miniAnchor = null;
  if (dock && !dock.isDestroyed()) {
    if (!dockMini) dock.setBounds(fullBounds(pos));
    dock.webContents.send('dock:layout', on);
  }
}

export function createDock(pos: DockPos): BrowserWindow {
  const wa = screen.getPrimaryDisplay().workArea;
  dockMini = !!pos.mini;
  dockVertical = pos.edge === 'right';
  const full = fullBounds(pos);
  const mini = onScreen({ x: pos.mx ?? wa.x + wa.width - MINI - 24, y: pos.my ?? wa.y + wa.height - MINI - 24, width: MINI, height: MINI });
  const b = dockMini ? mini : full;
  const win = new BrowserWindow({
    ...b,
    frame: false,
    transparent: true,
    resizable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    maximizable: false,
    fullscreenable: false,
    show: false,
    backgroundColor: '#00000000',
    webPreferences: baseWebPrefs(),
  });
  win.setAlwaysOnTop(true, 'screen-saver', 2);
  win.setIgnoreMouseEvents(true, { forward: true });
  // always 100%: its coordinates must match the screen exactly
  win.webContents.on('did-finish-load', () => win.webContents.setZoomFactor(1));
  win.loadURL(rendererUrl('dock.html'));
  win.once('ready-to-show', () => win.showInactive());
  win.webContents.on('render-process-gone', () => !win.isDestroyed() && win.webContents.reload());
  win.on('closed', () => (dock = null));
  dock = win;
  return win;
}

export function getDock() {
  return dock;
}

export function isDockMini() {
  return dockMini;
}

/**
 * Switch the dock between the full bar and the small floating icon. The icon
 * sits where the fold button was pressed (and the bar grows back out of the
 * icon, with that button under it), so the renderer can animate between them
 * without a visible jump. Returns where the icon's centre is inside the new
 * window.
 */
export function setDockMini(on: boolean, anchor?: { x: number; y: number } | null): { mini: boolean; ix: number; iy: number } {
  const d = dock;
  if (!d || d.isDestroyed()) return { mini: on, ix: 0, iy: 0 };
  const b = d.getBounds();
  const W = dockVertical ? VDOCK_W : DOCK_W;
  const H = dockVertical ? Math.min(VDOCK_H, screen.getDisplayMatching(b).workArea.height) : DOCK_TALL;
  if (on && anchor && anchor.x >= 0 && anchor.y >= 0 && anchor.x <= W && anchor.y <= H) miniAnchor = { x: anchor.x, y: anchor.y };
  const a = miniAnchor && miniAnchor.x <= W && miniAnchor.y <= H ? miniAnchor : barCentre(W, H);
  const cx = on ? b.x + a.x : b.x + b.width / 2;
  const cy = on ? b.y + a.y : b.y + b.height / 2;
  dockMini = on;
  if (on) {
    const nb = onScreen({ x: Math.round(cx - MINI / 2), y: Math.round(cy - MINI / 2), width: MINI, height: MINI });
    d.setBounds(nb);
    return { mini: true, ix: MINI / 2, iy: MINI / 2 };
  }
  const nb = onScreen({ x: Math.round(cx - a.x), y: Math.round(cy - a.y), width: W, height: H });
  d.setBounds(nb);
  return { mini: false, ix: cx - nb.x, iy: cy - nb.y };
}

// Dragging: the main process follows the cursor itself, so the window keeps up
// with the mouse instead of trailing behind a stream of renderer messages.
let dragTimer: NodeJS.Timeout | null = null;
let dragInfo: { ox: number; oy: number; sx: number; sy: number; moved: number } | null = null;

export function dockDragStart() {
  const d = dock;
  if (!d || d.isDestroyed()) return;
  const p = screen.getCursorScreenPoint();
  const [x, y] = d.getPosition();
  dragInfo = { ox: p.x - x, oy: p.y - y, sx: p.x, sy: p.y, moved: 0 };
  if (dragTimer) clearInterval(dragTimer);
  const { width, height } = d.getBounds();
  dragTimer = setInterval(() => {
    if (!dock || dock.isDestroyed() || !dragInfo) return dockDragEnd();
    const c = screen.getCursorScreenPoint();
    dragInfo.moved = Math.max(dragInfo.moved, Math.hypot(c.x - dragInfo.sx, c.y - dragInfo.sy));
    dock.setBounds({ x: c.x - dragInfo.ox, y: c.y - dragInfo.oy, width, height });
  }, 8);
}

export function dockDragEnd(): { moved: number; x: number; y: number } {
  if (dragTimer) clearInterval(dragTimer);
  dragTimer = null;
  const moved = dragInfo?.moved ?? 0;
  dragInfo = null;
  const d = dock;
  if (!d || d.isDestroyed()) return { moved, x: 0, y: 0 };
  const b = onScreen(d.getBounds());
  d.setBounds(b);
  return { moved, x: b.x, y: b.y };
}

export function setDockInteractive(on: boolean) {
  if (!dock || dock.isDestroyed()) return;
  dock.setIgnoreMouseEvents(!on, { forward: true });
}

export function toggleDock() {
  if (!dock || dock.isDestroyed()) return;
  if (dock.isVisible()) dock.hide();
  else dock.showInactive();
}

// ---------------------------------------------------------------------------
// Hub: the main app window with every feature page.
// ---------------------------------------------------------------------------

export function createHub(): BrowserWindow {
  const wa = screen.getPrimaryDisplay().workArea;
  const w = Math.min(920, wa.width - 40);
  const h = Math.min(610, wa.height - 40);
  const win = new BrowserWindow({
    width: w,
    height: h,
    x: Math.round(wa.x + (wa.width - w) / 2),
    y: Math.round(wa.y + (wa.height - h) / 2 - 20),
    minWidth: 740,
    minHeight: 500,
    frame: false,
    transparent: true,
    show: false,
    skipTaskbar: false,
    title: 'Long Distance',
    backgroundColor: '#00000000',
    icon: appIcon(),
    webPreferences: baseWebPrefs(),
  });
  // Everything inside is laid out for a roomier window; shrink it to match.
  win.webContents.on('did-finish-load', () => win.webContents.setZoomFactor(0.88));
  win.loadURL(rendererUrl('hub.html'));
  win.on('close', (e) => {
    if (!(app as any).isQuitting) {
      e.preventDefault();
      win.webContents.send('hub:closing');
      if (hideTimer) clearTimeout(hideTimer);
      hideTimer = setTimeout(() => {
        hideTimer = null;
        if (!win.isDestroyed()) win.hide();
      }, 180);
    }
  });
  // If the page ever crashes or hangs, bring it back instead of leaving a blank window.
  win.webContents.on('render-process-gone', () => {
    if (!win.isDestroyed()) win.webContents.reload();
  });
  win.on('unresponsive', () => {
    setTimeout(() => !win.isDestroyed() && win.webContents.reload(), 4000);
  });
  win.webContents.on('did-fail-load', (_e, code) => {
    if (code !== -3) setTimeout(() => !win.isDestroyed() && win.loadURL(rendererUrl('hub.html')), 800);
  });
  win.on('closed', () => (hub = null));
  win.webContents.on('did-finish-load', () => {
    if (pendingPage) win.webContents.send('hub:open', pendingPage);
  });
  hub = win;
  return win;
}

export function openHub(page: HubPage = 'home', arg?: any) {
  if (!hub || hub.isDestroyed()) createHub();
  pendingPage = { page, arg };
  const h = hub!;
  if (hideTimer) {
    clearTimeout(hideTimer);
    hideTimer = null;
  }
  if (!h.webContents.isLoading()) h.webContents.send('hub:open', pendingPage);
  if (h.isMinimized()) h.restore();
  if (!h.isVisible()) h.show();
  h.webContents.send('hub:shown');
  h.focus();
}

export function getHub() {
  return hub;
}
