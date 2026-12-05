// IPC bridge between renderer windows and the Core.

import { ipcMain, BrowserWindow, shell, app, screen, clipboard, dialog } from 'electron';
import fs from 'fs';
import path from 'path';
import type { Core } from './core/core';
import {
  broadcast,
  openHub,
  screenInfo,
  setOverlayInteractive,
  setDockInteractive,
  getDock,
  getHub,
  toggleDock,
  rescueDock,
  dockDragStart,
  dockDragEnd,
  dockSavePos,
  isDockVertical,
  setDockVertical,
  setDockMini,
  isDockMini,
  appDisplay,
  listDisplays,
  setAppDisplay,
  setDockScale,
  getOverlay,
} from './windows';
import { COLLECTIONS, type BusMsg, type Collection, type Prefs } from '../shared/types';
import { ACL_SNIPPET } from './core/pairing';
import { runImport } from './core/importer';
import { applyHotkeys, setLaser } from './hotkeys';

const isCol = (c: any): c is Collection => COLLECTIONS.includes(c);

let lastDesk: any = { ledges: [], idle: 0, t: 0 };
export function setDesk(d: any) {
  lastDesk = d;
}

let senseRef: { state: any } | null = null;
export function setSense(s: { state: any }) {
  senseRef = s;
}
let deskRef: { nudgeCursor: (dx: number, dy: number) => void } | null = null;
export function setDeskRef(d: { nudgeCursor: (dx: number, dy: number) => void }) {
  deskRef = d;
}
/** Only files the download watcher itself reported can be shown. */
export const shownDownloads = new Set<string>();

/** Renderer errors go to a small rolling log so problems can be diagnosed later. */
export function logError(where: string, msg: string) {
  try {
    const f = path.join(app.getPath('userData'), 'logs', 'errors.log');
    fs.mkdirSync(path.dirname(f), { recursive: true });
    if (fs.existsSync(f) && fs.statSync(f).size > 512 * 1024) fs.renameSync(f, f + '.old');
    fs.appendFileSync(f, `${new Date().toISOString()} [${where}] ${msg.slice(0, 4000)}
`);
  } catch {}
}
const ALLOWED_LINKS = [
  'https://login.tailscale.com/',
  'https://tailscale.com/',
  'https://www.youtube.com/',
  'https://github.com/ninesunit/',
];

export function registerIpc(core: Core) {
  // ---- core events -> all windows -------------------------------------------
  core.on('change', (rec) => broadcast('store:change', rec));
  core.on('status', (st) => broadcast('core:status', st));
  core.on('identity', () => broadcast('core:identity', core.identity()));
  core.on('partner', (on) => {
    broadcast('core:identity', core.identity());
    broadcast('partner', on);
  });
  core.on('live', (m) => broadcast('live', m));
  core.on('live-bin', (kind, bytes: Buffer, meta) => broadcast('live:bin', kind, new Uint8Array(bytes), meta));
  core.on('blob', (id) => broadcast('blob', id));
  core.on('synced', () => broadcast('synced'));

  // ---- identity / status ---------------------------------------------------
  ipcMain.handle('core:identity', () => core.identity());
  ipcMain.handle('core:status', () => core.status());
  ipcMain.handle('core:setName', (_e, name: string) => core.setName(String(name ?? '')));

  // ---- store -------------------------------------------------------------
  ipcMain.handle('store:list', (_e, col) => (isCol(col) ? core.store.list(col) : []));
  ipcMain.handle('store:get', (_e, col, id) => (isCol(col) ? core.store.get(col, String(id)) ?? null : null));
  ipcMain.handle('store:put', (_e, col, id, data) => (isCol(col) ? core.store.put(col, String(id), data) : null));
  ipcMain.handle('store:patch', (_e, col, id, patch, fallback) =>
    isCol(col) ? core.store.patch(col, String(id), patch ?? {}, fallback) : null
  );
  ipcMain.handle('store:del', (_e, col, id) => {
    if (isCol(col)) core.store.del(col, String(id));
  });

  // ---- blobs ---------------------------------------------------------------
  ipcMain.handle('blob:put', (_e, bytes: Uint8Array, ext: string) => core.blobs.put(Buffer.from(bytes), String(ext)));
  ipcMain.handle('blob:has', (_e, id: string) => core.blobs.has(String(id)));

  // ---- live ----------------------------------------------------------------
  ipcMain.on('live:send', (_e, m) => core.sendLive(m));
  ipcMain.on('live:bin', (_e, kind: string, bytes: Uint8Array, meta) => core.sendLiveBin(String(kind), Buffer.from(bytes), meta));

  // ---- local bus between windows ---------------------------------------------
  ipcMain.on('bus', (e, msg: BusMsg) => {
    if (msg?.t === 'overlay-interactive') return setOverlayInteractive(!!msg.on);
    if (msg?.t === 'open') return openHub(msg.page, msg.arg);
    for (const w of BrowserWindow.getAllWindows()) {
      if (!w.isDestroyed() && w.webContents.id !== e.sender.id) w.webContents.send('bus', msg);
    }
  });

  // ---- windows ---------------------------------------------------------------
  ipcMain.on('win:dock-interactive', (_e, on: boolean) => setDockInteractive(!!on));
  const saveDock = () => {
    const d = getDock();
    if (!d) return;
    const [x, y] = d.getPosition();
    const cur = core.settings.data.prefs.dock;
    core.settings.data.prefs.dock = isDockMini() ? { ...cur, mini: true, mx: x, my: y } : { ...cur, mini: false, ...dockSavePos({ x, y }) };
    core.settings.save();
  };
  ipcMain.on('win:dock-drag-start', () => dockDragStart());
  ipcMain.handle('win:dock-drag-end', () => {
    const r = dockDragEnd();
    if (r.moved > 3) saveDock();
    return r;
  });
  ipcMain.handle('win:dock-mini', (_e, on: boolean, anchor?: { x: number; y: number }) => {
    const a = anchor && Number.isFinite(anchor.x) && Number.isFinite(anchor.y) ? { x: Number(anchor.x), y: Number(anchor.y) } : null;
    const r = setDockMini(!!on, a);
    saveDock();
    return r;
  });
  ipcMain.handle('win:dock-state', () => ({ mini: isDockMini(), vertical: isDockVertical() }));
  ipcMain.on('win:toggle-dock', () => toggleDock());
  ipcMain.on('win:find-dock', () => rescueDock(true));
  ipcMain.on('laser:set', (_e, on: boolean) => setLaser(!!on));
  ipcMain.on('win:hub', (_e, action: 'hide' | 'minimize' | 'maximize') => {
    const h = getHub();
    if (!h) return;
    if (action === 'hide') h.hide();
    else if (action === 'minimize') h.minimize();
    else if (action === 'maximize') (h.isMaximized() ? h.unmaximize() : h.maximize());
  });
  ipcMain.handle('screen:info', () => screenInfo());
  ipcMain.handle('screen:list', () => listDisplays());
  ipcMain.handle('screen:cursor', () => {
    const p = screen.getCursorScreenPoint();
    const b = appDisplay().bounds;
    return { x: p.x - b.x, y: p.y - b.y };
  });

  // ---- prefs ------------------------------------------------------------------
  ipcMain.handle('prefs:get', () => core.settings.data.prefs);
  ipcMain.handle('prefs:set', (_e, patch: Partial<Prefs>) => {
    const cur = core.settings.data.prefs;
    // the dock entry is merged: the renderer's copy may not have the latest position
    const prefs = { ...cur, ...patch, ...(patch.dock ? { dock: { ...cur.dock, ...patch.dock } } : {}) };
    core.settings.data.prefs = prefs;
    core.settings.save();
    if ('launchAtLogin' in patch && app.isPackaged)
      app.setLoginItemSettings({ openAtLogin: !!prefs.launchAtLogin, path: process.env.PORTABLE_EXECUTABLE_FILE || process.execPath });
    if ('laserHotkey' in patch || 'walkieHotkey' in patch) applyHotkeys(prefs);
    if (patch.dock) setDockVertical(prefs.dock.edge === 'right', prefs.dock);
    if ('dockScale' in patch) setDockScale(prefs.dockScale ?? 1, prefs.dock);
    if ('displayId' in patch) {
      prefs.dock = setAppDisplay(prefs.displayId ?? null, prefs.dock) as Prefs['dock'];
      core.settings.data.prefs = prefs;
      core.settings.save();
    }
    broadcast('bus', { t: 'prefs', prefs } satisfies BusMsg);
    return prefs;
  });

  // ---- onboarding / pairing ------------------------------------------------------
  ipcMain.handle('app:onboarded', () => core.settings.data.onboarded);
  ipcMain.handle('app:setOnboarded', () => {
    core.settings.update({ onboarded: true });
    broadcast('core:identity', core.identity());
  });
  ipcMain.handle('pair:hostKey', (_e, key: string) => core.setHostKey(String(key ?? '')));
  ipcMain.handle('pair:hasHostKey', () => !!core.settings.data.net.hostKey);
  ipcMain.handle('pair:invite', () => core.createInvite());
  ipcMain.handle('pair:accept', (_e, code: string) => core.acceptInvite(String(code ?? '')));
  ipcMain.handle('pair:unpair', () => core.unpair());
  ipcMain.handle('pair:mode', (_e, mode: 'tailnet' | 'direct') => core.setMode(mode === 'direct' ? 'direct' : 'tailnet'));
  ipcMain.handle('pair:aclSnippet', () => ACL_SNIPPET);
  ipcMain.handle('net:reconnect', () => {
    core.link?.kick();
    if (core.sidecar.st.state === 'error') core.sidecar.restart();
  });

  // ---- misc -----------------------------------------------------------------------
  ipcMain.handle('sense:get', () => senseRef?.state ?? null);
  // only the overlay may push the pointer, and only a little (see Desk.nudgeCursor)
  ipcMain.on('cursor:nudge', (e, dx: number, dy: number) => {
    const o = getOverlay();
    if (o && !o.isDestroyed() && e.sender.id === o.webContents.id) deskRef?.nudgeCursor(dx, dy);
  });
  ipcMain.handle('download:show', (_e, p: string) => {
    if (typeof p === 'string' && shownDownloads.has(p) && fs.existsSync(p)) shell.showItemInFolder(p);
  });
  ipcMain.handle('shell:open', (_e, url: string) => {
    if (typeof url === 'string' && ALLOWED_LINKS.some((p) => url.startsWith(p))) shell.openExternal(url);
  });
  ipcMain.handle('clipboard:write', (_e, text: string) => clipboard.writeText(String(text ?? '')));
  ipcMain.handle('clipboard:read', () => clipboard.readText());
  // links the partner sent in a parcel: any web page, nothing else
  ipcMain.handle('shell:openWeb', (_e, url: string) => {
    try {
      const u = new URL(String(url));
      if (u.protocol === 'https:' || u.protocol === 'http:') shell.openExternal(u.toString());
    } catch {}
  });
  // Open-Meteo: free, no key. Only the city name typed in Settings and the
  // saved coordinates are sent.
  ipcMain.handle('geo:search', async (_e, name: string) => {
    try {
      const r = await fetch(`https://geocoding-api.open-meteo.com/v1/search?count=5&language=en&format=json&name=${encodeURIComponent(String(name).slice(0, 80))}`);
      const j: any = await r.json();
      return (j.results ?? []).map((x: any) => ({
        name: [x.name, x.admin1 && x.admin1 !== x.name ? x.admin1 : null, x.country].filter(Boolean).join(', '),
        lat: x.latitude,
        lon: x.longitude,
        tz: x.timezone,
      }));
    } catch {
      return null;
    }
  });
  ipcMain.handle('wx:get', async (_e, lat: number, lon: number) => {
    try {
      const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${Number(lat).toFixed(3)}&longitude=${Number(lon).toFixed(3)}&current=temperature_2m,weather_code,is_day`);
      const j: any = await r.json();
      const c = j.current;
      return c ? { temp: c.temperature_2m, code: c.weather_code, day: !!c.is_day, at: Date.now() } : null;
    } catch {
      return null;
    }
  });
  // ---- files the cat carries over -------------------------------------------------------
  const MAX_FILE = 200 * 1024 * 1024;
  ipcMain.handle('file:pick', async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender) ?? undefined;
    const r = win ? await dialog.showOpenDialog(win, { properties: ['openFile'], title: 'Send a file' }) : await dialog.showOpenDialog({ properties: ['openFile'], title: 'Send a file' });
    if (r.canceled || !r.filePaths[0]) return null;
    const f = r.filePaths[0];
    try {
      const size = fs.statSync(f).size;
      if (size > MAX_FILE) return { error: 'too-big', size };
      const ext = path.extname(f).slice(1);
      const blob = core.blobs.put(fs.readFileSync(f), ext || 'bin');
      return { blob, name: path.basename(f), size };
    } catch {
      return { error: 'failed' };
    }
  });
  ipcMain.handle('file:save', async (e, blob: string, name: string) => {
    if (!core.blobs.has(String(blob))) return 'missing';
    const safe = String(name || 'file').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').slice(0, 180) || 'file';
    const win = BrowserWindow.fromWebContents(e.sender) ?? undefined;
    const opts = { title: 'Save the file', defaultPath: path.join(app.getPath('downloads'), safe) };
    const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
    if (r.canceled || !r.filePath) return 'cancelled';
    try {
      fs.copyFileSync(core.blobs.pathOf(String(blob)), r.filePath);
      shell.showItemInFolder(r.filePath);
      return 'saved';
    } catch {
      return 'failed';
    }
  });
  ipcMain.handle('app:version', () => app.getVersion());
  ipcMain.handle('desk:get', () => lastDesk);
  ipcMain.on('log:error', (_e, where: string, msg: string) => logError(String(where), String(msg)));
  ipcMain.on('app:quit', () => {
    (app as any).isQuitting = true;
    app.quit();
  });

  // ---- one-time import from the old Supabase version ------------------------------------
  ipcMain.handle('import:run', async (e, creds: { url?: string; key?: string; email: string; password: string }) => {
    const send = (p: any) => !e.sender.isDestroyed() && e.sender.send('import:progress', p);
    return runImport(core, creds, send);
  });
  ipcMain.handle('import:defaults', () => ({
    url: process.env.VITE_SUPABASE_URL ?? IMPORT_DEFAULTS.url,
    key: process.env.VITE_SUPABASE_ANON_KEY ?? IMPORT_DEFAULTS.key,
    done: core.settings.data.importedFrom ?? null,
  }));
}

/** Filled in at build time from .env if present (see scripts/embed-env.cjs). */
export const IMPORT_DEFAULTS: { url: string; key: string } = (() => {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    return require('./import-defaults.json');
  } catch {
    return { url: '', key: '' };
  }
})();
