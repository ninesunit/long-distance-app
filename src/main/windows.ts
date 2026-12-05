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
let dockScale = 1;
/** The display the overlay and dock live on (null: the primary one). */
let displayId: number | null = null;

/** The display the app lives on: the one picked in settings, else the primary. */
export function appDisplay(): Electron.Display {
  const all = screen.getAllDisplays();
  return (displayId != null && all.find((d) => d.id === displayId)) || screen.getPrimaryDisplay();
}

export function listDisplays() {
  const prim = screen.getPrimaryDisplay().id;
  const cur = appDisplay().id;
  return screen.getAllDisplays().map((d, i) => ({ id: d.id, label: d.label || `Display ${i + 1}`, width: d.size.width, height: d.size.height, primary: d.id === prim, current: d.id === cur, x: d.bounds.x }));
}

// the dock window's size at the current scale
const dW = () => Math.round(DOCK_W * Math.max(1, dockScale));
const dTall = () => Math.round(DOCK_TALL * Math.max(1, dockScale));
const vW = () => Math.round(VDOCK_W * Math.max(1, dockScale));
const vH = () => Math.round(VDOCK_H * Math.max(1, dockScale));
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
  const d = appDisplay();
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
    const b = appDisplay().bounds;
    overlay.setBounds(b);
    overlay.webContents.send('screen', screenInfo());
    // the dock may have been on the screen that went away
    setTimeout(() => rescueDock(), 300);
  };
  screen.on('display-metrics-changed', refit);
  screen.on('display-added', refit);
  screen.on('display-removed', refit);
  return win;
}

export function screenInfo() {
  const d = appDisplay();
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

/**
 * Keep a dock window fully on a screen that exists. Saved positions can belong
 * to a monitor that has since been unplugged: then it comes to the app's screen.
 */
function onScreen(b: { x: number; y: number; width: number; height: number }) {
  const cx = b.x + b.width / 2, cy = b.y + b.height / 2;
  const all = screen.getAllDisplays();
  const home = all.find((d) => cx >= d.workArea.x && cx < d.workArea.x + d.workArea.width && cy >= d.workArea.y && cy < d.workArea.y + d.workArea.height);
  const d = (home ?? appDisplay()).workArea;
  const x = Math.min(Math.max(b.x, d.x), d.x + Math.max(0, d.width - b.width));
  const y = Math.min(Math.max(b.y, d.y), d.y + Math.max(0, d.height - b.height));
  return { ...b, x: Math.round(x), y: Math.round(y) };
}

/** Bring the dock back onto a screen (after a monitor was unplugged, or on request). */
export function rescueDock(reset = false) {
  if (!dock || dock.isDestroyed()) return;
  if (reset) {
    miniAnchor = null;
    const wa = appDisplay().workArea;
    dock.setBounds(dockMini ? { x: wa.x + wa.width - MINI - 24, y: wa.y + wa.height - MINI - 24, width: MINI, height: MINI } : fullBounds({ x: null, y: null, vx: null, vy: null }));
  } else dock.setBounds(onScreen(dock.getBounds()));
  if (!dock.isVisible()) dock.showInactive();
}

type DockPos = { x: number | null; y: number | null; edge?: 'bottom' | 'right'; mini?: boolean; mx?: number | null; my?: number | null; vx?: number | null; vy?: number | null };

/** The full dock window for the current layout, from the saved position. */
function fullBounds(pos: DockPos) {
  const wa = appDisplay().workArea;
  if (dockVertical) {
    // saved vx/vy are for the 380x620 window: keep its right edge and middle
    const w = vW();
    const h = Math.min(vH(), wa.height);
    return onScreen({
      x: pos.vx != null ? pos.vx + VDOCK_W - w : wa.x + wa.width - w - 6,
      y: pos.vy != null ? Math.round(pos.vy - (h - Math.min(VDOCK_H, wa.height)) / 2) : Math.round(wa.y + wa.height / 2 - h / 2),
      width: w,
      height: h,
    });
  }
  // saved y is the top of the old 150 px frame; keep the bar's bottom edge there
  const W = dW();
  const T = dTall();
  const y = pos.y ?? Math.round(wa.y + wa.height - DOCK_H - 6);
  const x = pos.x != null ? Math.round(pos.x + DOCK_W_OLD / 2 - W / 2) : Math.round(wa.x + wa.width / 2 - W / 2);
  return onScreen({ x, y: y + DOCK_H - T, width: W, height: T });
}

/** Where the centre of the bar sits inside the full window. */
function barCentre(w: number, h: number) {
  return dockVertical ? { x: w - 40, y: h / 2 } : { x: w / 2, y: h - 40 };
}

/** Position to save for the full dock (in the same terms fullBounds reads). */
export function dockSavePos(b: { x: number; y: number }): Partial<DockPos> {
  if (dockVertical) {
    const wa = screen.getDisplayMatching({ ...b, width: 10, height: 10 }).workArea;
    const h = Math.min(vH(), wa.height);
    return { vx: b.x + vW() - VDOCK_W, vy: Math.round(b.y + (h - Math.min(VDOCK_H, wa.height)) / 2) };
  }
  return { x: Math.round(b.x + dW() / 2 - DOCK_W_OLD / 2), y: b.y - DOCK_H + dTall() };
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
  const wa = appDisplay().workArea;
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

/** A bigger or smaller dock: the window grows with it so menus still fit. */
export function setDockScale(k: number, pos: DockPos) {
  const v = Math.max(0.7, Math.min(1.5, k || 1));
  if (v === dockScale) return;
  dockScale = v;
  miniAnchor = null;
  if (dock && !dock.isDestroyed() && !dockMini) dock.setBounds(fullBounds(pos));
}

/**
 * Move the app to another display. The dock goes to its default spot there
 * (saved positions belong to the old screen); returns the dock position to save.
 */
export function setAppDisplay(id: number | null, pos: DockPos): DockPos {
  displayId = id;
  const next: DockPos = { ...pos, x: null, y: null, vx: null, vy: null, mx: null, my: null };
  if (overlay && !overlay.isDestroyed()) {
    overlay.setBounds(appDisplay().bounds);
    overlay.webContents.send('screen', screenInfo());
  }
  if (dock && !dock.isDestroyed()) {
    miniAnchor = null;
    if (dockMini) {
      const wa = appDisplay().workArea;
      dock.setBounds({ x: wa.x + wa.width - MINI - 24, y: wa.y + wa.height - MINI - 24, width: MINI, height: MINI });
    } else dock.setBounds(fullBounds(next));
  }
  if (hub && !hub.isDestroyed()) {
    const wa = appDisplay().workArea;
    const hb = hub.getBounds();
    hub.setBounds({ x: Math.round(wa.x + (wa.width - hb.width) / 2), y: Math.round(wa.y + (wa.height - hb.height) / 2), width: hb.width, height: hb.height });
  }
  return next;
}

/** Read once at start-up, before the windows are made. */
export function initDisplayPrefs(id: number | null | undefined, scale: number | undefined) {
  displayId = id ?? null;
  dockScale = Math.max(0.7, Math.min(1.5, scale || 1));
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
  const W = dockVertical ? vW() : dW();
  const H = dockVertical ? Math.min(vH(), screen.getDisplayMatching(b).workArea.height) : dTall();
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
  const wa = appDisplay().workArea;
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
