// Automatic updates from GitHub releases.
//
// New versions download in the background. Once one is ready it installs by
// itself the next time nobody is using the computer for a few minutes (or when
// the app quits), then reopens. Pairing, the cat and every letter live in the
// user-data folder, which updates never touch, so nothing needs setting up again.

import { autoUpdater } from 'electron-updater';
import { app, ipcMain, powerMonitor } from 'electron';
import { broadcast } from './windows';

type UpdState = { state: 'idle' | 'checking' | 'downloading' | 'ready' | 'none' | 'error' | 'dev'; version?: string; percent?: number; message?: string };

export function initAutoUpdater(prefs: () => { autoUpdate: boolean }): void {
  const portable = !!process.env.PORTABLE_EXECUTABLE_FILE;
  let st: UpdState = { state: !app.isPackaged || portable ? 'dev' : 'idle' };
  const set = (s: UpdState) => {
    st = s;
    broadcast('update:state', st);
  };

  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on('checking-for-update', () => st.state !== 'ready' && set({ state: 'checking' }));
  autoUpdater.on('update-available', (info) => {
    broadcast('update:available', { version: info.version });
    set({ state: 'downloading', version: info.version, percent: 0 });
  });
  autoUpdater.on('update-not-available', () => {
    broadcast('update:none');
    set({ state: 'none' });
  });
  autoUpdater.on('download-progress', (p) => {
    broadcast('update:progress', { percent: Math.round(p.percent) });
    set({ ...st, state: 'downloading', percent: Math.round(p.percent) });
  });
  autoUpdater.on('update-downloaded', (info) => {
    broadcast('update:downloaded', { version: info.version });
    set({ state: 'ready', version: info.version });
    broadcast('bus', { t: 'update-ready', version: info.version });
  });
  autoUpdater.on('error', (err) => {
    const message = String(err?.message ?? err);
    broadcast('update:error', { message });
    if (st.state !== 'ready') set({ state: 'error', message });
  });

  const install = () => {
    (app as any).isQuitting = true;
    setImmediate(() => autoUpdater.quitAndInstall(true, true));
  };

  ipcMain.handle('update:state', () => st);
  ipcMain.handle('update:check', async () => {
    if (!app.isPackaged || portable) return { state: 'dev' as const };
    try {
      await autoUpdater.checkForUpdates();
      return { state: 'checked' as const };
    } catch (e) {
      broadcast('update:error', { message: String(e) });
      return { state: 'error' as const };
    }
  });
  ipcMain.on('update:download', () => {
    if (app.isPackaged) autoUpdater.downloadUpdate().catch((e) => broadcast('update:error', { message: String(e) }));
  });
  ipcMain.on('update:install', install);

  if (!app.isPackaged || portable) return;
  const check = () => autoUpdater.checkForUpdates().catch(() => {});
  setTimeout(check, 8000);
  setInterval(check, 30 * 60 * 1000);

  // Install a ready update quietly once the computer has been left alone for a bit.
  setInterval(() => {
    if (st.state === 'ready' && prefs().autoUpdate && powerMonitor.getSystemIdleTime() > 240) install();
  }, 30 * 1000);
}
