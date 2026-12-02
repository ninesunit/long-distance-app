import { autoUpdater } from 'electron-updater';
import { app, ipcMain } from 'electron';
import { broadcast } from './windows';

export function initAutoUpdater(): void {
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on('update-available', (info) => broadcast('update:available', { version: info.version }));
  autoUpdater.on('update-not-available', () => broadcast('update:none'));
  autoUpdater.on('download-progress', (p) => broadcast('update:progress', { percent: Math.round(p.percent) }));
  autoUpdater.on('update-downloaded', (info) => broadcast('update:downloaded', { version: info.version }));
  autoUpdater.on('error', (err) => broadcast('update:error', { message: String(err?.message ?? err) }));

  const portable = !!process.env.PORTABLE_EXECUTABLE_FILE;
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
  ipcMain.on('update:install', () => {
    (app as any).isQuitting = true;
    setImmediate(() => autoUpdater.quitAndInstall(false, true));
  });

  if (!app.isPackaged || portable) return;
  autoUpdater.checkForUpdates().catch(() => {});
  setInterval(() => autoUpdater.checkForUpdates().catch(() => {}), 60 * 60 * 1000);
}
