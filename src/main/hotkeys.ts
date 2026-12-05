import { app, globalShortcut, screen } from 'electron';
import { existsSync } from 'fs';
import { join } from 'path';
import type { Prefs } from '../shared/types';
import { broadcast, getOverlay, appDisplay } from './windows';

let laserOn = false;
let laserTimer: NodeJS.Timeout | null = null;

/** While the laser is on, stream the cursor position to the overlay at ~60 Hz. */
export function setLaser(on: boolean) {
  laserOn = on;
  broadcast('bus', { t: 'laser-local', on });
  if (laserTimer) clearInterval(laserTimer);
  laserTimer = null;
  if (!on) return;
  let last = '';
  laserTimer = setInterval(() => {
    const o = getOverlay();
    if (!o || o.isDestroyed()) return;
    const p = screen.getCursorScreenPoint();
    const b = appDisplay().bounds;
    const key = `${p.x},${p.y}`;
    if (key === last) return;
    last = key;
    o.webContents.send('laser:cursor', { x: p.x - b.x, y: p.y - b.y });
  }, 16);
}

export function applyHotkeys(prefs: Prefs) {
  globalShortcut.unregisterAll();
  try {
    globalShortcut.register(prefs.laserHotkey, () => setLaser(!laserOn));
  } catch {}
  try {
    globalShortcut.register(prefs.walkieHotkey, () => broadcast('bus', { t: 'walkie-local', on: true }));
  } catch {}
  // A secret, only on a computer that has the marker file in its app data folder.
  if (existsSync(join(app.getPath('userData'), '.mischief'))) {
    try {
      globalShortcut.register('CommandOrControl+Alt+Shift+J', () => broadcast('bus', { t: 'scare-local' }));
    } catch {}
  }
}

export function unregisterHotkeys() {
  globalShortcut.unregisterAll();
}
