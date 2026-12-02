import { BrowserWindow, screen, app } from 'electron';
import path from 'path';
import type { HubPage } from '../shared/types';

let baseUrl = 'http://localhost:5173';
export function setRendererBase(url: string) {
  baseUrl = url;
}
export function rendererUrl(page: string) {
  return `${baseUrl}/${page}`;
}

const preload = path.join(__dirname, '..', 'preload', 'index.js');

let overlay: BrowserWindow | null = null;
let dock: BrowserWindow | null = null;
let hub: BrowserWindow | null = null;
let pendingPage: { page: HubPage; arg?: any } | null = null;

export const DOCK_W = 860;
export const DOCK_H = 150;

function baseWebPrefs() {
  return {
    preload,
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
    backgroundThrottling: false,
    spellcheck: false,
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
  win.loadURL(rendererUrl('overlay.html'));
  win.once('ready-to-show', () => win.showInactive());
  win.on('closed', () => (overlay = null));
  overlay = win;

  // Keep the overlay on top of other always-on-top windows (e.g. the taskbar).
  const keepTop = setInterval(() => {
    if (!overlay || overlay.isDestroyed()) return clearInterval(keepTop);
    overlay.setAlwaysOnTop(true, 'screen-saver', 1);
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

export function createDock(pos: { x: number | null; y: number | null }): BrowserWindow {
  const wa = screen.getPrimaryDisplay().workArea;
  const x = pos.x ?? Math.round(wa.x + wa.width / 2 - DOCK_W / 2);
  const y = pos.y ?? Math.round(wa.y + wa.height - DOCK_H - 6);
  const win = new BrowserWindow({
    x,
    y,
    width: DOCK_W,
    height: DOCK_H,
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
  win.setAlwaysOnTop(true, 'floating');
  win.setIgnoreMouseEvents(true, { forward: true });
  win.loadURL(rendererUrl('dock.html'));
  win.once('ready-to-show', () => win.showInactive());
  win.on('closed', () => (dock = null));
  dock = win;
  return win;
}

export function getDock() {
  return dock;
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
  const w = Math.min(1040, wa.width - 40);
  const h = Math.min(700, wa.height - 40);
  const win = new BrowserWindow({
    width: w,
    height: h,
    x: Math.round(wa.x + (wa.width - w) / 2),
    y: Math.round(wa.y + (wa.height - h) / 2 - 20),
    minWidth: 820,
    minHeight: 560,
    frame: false,
    transparent: true,
    show: false,
    skipTaskbar: false,
    title: 'Long Distance',
    backgroundColor: '#00000000',
    icon: app.isPackaged ? undefined : path.join(app.getAppPath(), 'build', 'icon.ico'),
    webPreferences: baseWebPrefs(),
  });
  win.loadURL(rendererUrl('hub.html'));
  win.on('close', (e) => {
    if (!(app as any).isQuitting) {
      e.preventDefault();
      win.webContents.send('hub:closing');
      setTimeout(() => !win.isDestroyed() && win.hide(), 180);
    }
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
  if (!h.webContents.isLoading()) h.webContents.send('hub:open', pendingPage);
  if (h.isMinimized()) h.restore();
  if (!h.isVisible()) {
    h.show();
    h.webContents.send('hub:shown');
  }
  h.focus();
}

export function getHub() {
  return hub;
}
