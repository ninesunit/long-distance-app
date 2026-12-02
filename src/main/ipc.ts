// IPC bridge between renderer windows and the Core.

import { ipcMain, BrowserWindow, shell, app, screen, clipboard } from 'electron';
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
} from './windows';
import { COLLECTIONS, type BusMsg, type Collection, type Prefs } from '../shared/types';
import { ACL_SNIPPET } from './core/pairing';
import { runImport } from './core/importer';
import { applyHotkeys, setLaser } from './hotkeys';

const isCol = (c: any): c is Collection => COLLECTIONS.includes(c);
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
  ipcMain.on('win:dock-move', (_e, dx: number, dy: number) => {
    const d = getDock();
    if (!d) return;
    const [x, y] = d.getPosition();
    d.setPosition(Math.round(x + dx), Math.round(y + dy));
  });
  ipcMain.on('win:dock-moved', () => {
    const d = getDock();
    if (!d) return;
    const [x, y] = d.getPosition();
    core.settings.data.prefs.dock = { ...core.settings.data.prefs.dock, x, y };
    core.settings.save();
  });
  ipcMain.on('win:toggle-dock', () => toggleDock());
  ipcMain.on('laser:set', (_e, on: boolean) => setLaser(!!on));
  ipcMain.on('win:hub', (_e, action: 'hide' | 'minimize' | 'maximize') => {
    const h = getHub();
    if (!h) return;
    if (action === 'hide') h.hide();
    else if (action === 'minimize') h.minimize();
    else if (action === 'maximize') (h.isMaximized() ? h.unmaximize() : h.maximize());
  });
  ipcMain.handle('screen:info', () => screenInfo());
  ipcMain.handle('screen:cursor', () => {
    const p = screen.getCursorScreenPoint();
    const b = screen.getPrimaryDisplay().bounds;
    return { x: p.x - b.x, y: p.y - b.y };
  });

  // ---- prefs ------------------------------------------------------------------
  ipcMain.handle('prefs:get', () => core.settings.data.prefs);
  ipcMain.handle('prefs:set', (_e, patch: Partial<Prefs>) => {
    const prefs = { ...core.settings.data.prefs, ...patch };
    core.settings.data.prefs = prefs;
    core.settings.save();
    if ('launchAtLogin' in patch && app.isPackaged)
      app.setLoginItemSettings({ openAtLogin: !!prefs.launchAtLogin, path: process.env.PORTABLE_EXECUTABLE_FILE || process.execPath });
    if ('laserHotkey' in patch || 'walkieHotkey' in patch) applyHotkeys(prefs);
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
  ipcMain.handle('shell:open', (_e, url: string) => {
    if (typeof url === 'string' && ALLOWED_LINKS.some((p) => url.startsWith(p))) shell.openExternal(url);
  });
  ipcMain.handle('clipboard:write', (_e, text: string) => clipboard.writeText(String(text ?? '')));
  ipcMain.handle('clipboard:read', () => clipboard.readText());
  ipcMain.handle('app:version', () => app.getVersion());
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
