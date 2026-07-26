import { globalShortcut } from 'electron';
import { getPetOverlayWindow } from './windows/petOverlayWindow';

// Global (system-wide) hotkeys. The walkie-talkie is driven only by its dock
// button (hold-to-talk), so the only global hotkey is the hidden laser prank.
export function registerHotkeys(): void {
  // 🔴 Laser prank — toggle your cursor into a laser the partner's cat chases.
  globalShortcut.register('CommandOrControl+Shift+L', () => {
    getPetOverlayWindow()?.webContents.send('laser:toggle');
  });
}

export function unregisterHotkeys(): void {
  globalShortcut.unregisterAll();
}
