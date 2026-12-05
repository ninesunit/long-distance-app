import { Tray, Menu, app, nativeImage } from 'electron';
import path from 'path';
import { openHub, rescueDock, toggleDock } from './windows';

let tray: Tray | null = null;

export function createTray(rendererDir: string) {
  const icon = nativeImage.createFromPath(path.join(rendererDir, 'icons', 'tray-icon.png')).resize({ width: 16, height: 16 });
  tray = new Tray(icon);
  tray.setToolTip('Long Distance');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Open Long Distance', click: () => openHub('home') },
      { label: 'Show or hide the dock', click: () => toggleDock() },
      { label: 'Find the dock (move it back on screen)', click: () => rescueDock(true) },
      { type: 'separator' },
      {
        label: 'Quit',
        click: () => {
          (app as any).isQuitting = true;
          app.quit();
        },
      },
    ])
  );
  tray.on('click', () => openHub('home'));
  return tray;
}
