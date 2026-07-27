import { ipcMain, BrowserWindow, app } from 'electron';
import fs from 'fs';
import path from 'path';
import { getOrCreateToastWindow } from '../windows/toastWindow';
import { togglePopup, hideAllPopups, reloadAllPopups, petDockClick } from '../windows/popupWindows';
import { reloadPetOverlay, getPetOverlayWindow } from '../windows/petOverlayWindow';
import type { PopupName } from '../windows/popupWindows';

// Photobooth gallery lives on disk under the app's userData folder.
function galleryDir(): string {
  const dir = path.join(app.getPath('userData'), 'gallery');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

const IPC = {
  SHOW_TOAST: 'toast:show',
  HIDE_TOAST: 'toast:hide',
  RELAY_TO_TOAST: 'relay:to-toast',
  TOGGLE_WINDOW: 'window:toggle',
  HIDE_ALL_POPUPS: 'window:hide-all-popups',
  AUTH_CHANGED: 'auth:changed',
  PET_SETTINGS_CHANGED: 'pet:settings-changed',
  GET_PET_SETTINGS: 'pet:get-settings',
  SET_PET_INTERACTIVE: 'pet:set-interactive',
  SPAWN_STICKER: 'pet:spawn-sticker',
} as const;

let petSettings = { catSize: 64, bottomOffset: -15 };

export function registerIpcHandlers(): void {
  ipcMain.on(IPC.SHOW_TOAST, (_e, payload) => {
    const win = getOrCreateToastWindow();
    win.showInactive();
    win.webContents.send(IPC.RELAY_TO_TOAST, payload);
  });

  ipcMain.on(IPC.HIDE_TOAST, () => getOrCreateToastWindow().hide());

  ipcMain.on(IPC.TOGGLE_WINDOW, (_e, name: PopupName) => togglePopup(name));

  ipcMain.on('pet:dock-click', () => petDockClick());

  ipcMain.on('overlay:reload', () => reloadPetOverlay());

  // --- Photobooth gallery (local disk) ---
  ipcMain.handle('gallery:save', (_e, dataUrl: string) => {
    const base64 = dataUrl.replace(/^data:image\/\w+;base64,/, '');
    const name = `${Date.now()}.jpg`;
    fs.writeFileSync(path.join(galleryDir(), name), Buffer.from(base64, 'base64'));
    return name;
  });

  ipcMain.handle('gallery:list', () => {
    const dir = galleryDir();
    return fs
      .readdirSync(dir)
      .filter((f) => f.endsWith('.jpg'))
      .sort()
      .reverse()
      .map((name) => ({
        name,
        dataUrl: `data:image/jpeg;base64,${fs.readFileSync(path.join(dir, name)).toString('base64')}`,
      }));
  });

  ipcMain.handle('gallery:delete', (_e, name: string) => {
    const file = path.join(galleryDir(), path.basename(name));
    if (fs.existsSync(file)) fs.unlinkSync(file);
    return true;
  });

  ipcMain.on(IPC.HIDE_ALL_POPUPS, () => hideAllPopups());

  ipcMain.on(IPC.AUTH_CHANGED, () => {
    hideAllPopups();
    reloadAllPopups();
    reloadPetOverlay();
  });

  ipcMain.on(IPC.PET_SETTINGS_CHANGED, (_e, settings) => {
    petSettings = settings;
    BrowserWindow.getAllWindows().forEach((win) => {
      win.webContents.send(IPC.PET_SETTINGS_CHANGED, petSettings);
    });
  });

  ipcMain.handle(IPC.GET_PET_SETTINGS, () => petSettings);

  ipcMain.handle('app:get-version', () => app.getVersion());

  ipcMain.on(IPC.SET_PET_INTERACTIVE, (_e, interactive: boolean) => {
    const overlay = getPetOverlayWindow();
    if (!overlay) return;
    overlay.setIgnoreMouseEvents(!interactive, { forward: true });
  });

  // Notes popup asks THIS user's overlay to spawn a draggable sticker so the
  // user can place it exactly where they want on the desktop.
  ipcMain.on(IPC.SPAWN_STICKER, (_e, payload) => {
    getPetOverlayWindow()?.webContents.send(IPC.SPAWN_STICKER, payload);
  });

  // Walkie audio devices are chosen in the Walkie popup but the mic + WebRTC
  // live on the dock (a separate window). Relay the change so the dock re-points
  // its mic/output live instead of only after an app restart.
  ipcMain.on('walkie:devices-changed', (_e, devices) => {
    BrowserWindow.getAllWindows().forEach((win) => win.webContents.send('walkie:devices-changed', devices));
  });
}