import { app, protocol, net, session, powerMonitor } from 'electron';
import path from 'path';
import { pathToFileURL } from 'url';
import { SettingsStore } from './settings';
import { Core } from './core/core';
import { sidecarBinary } from './core/net';
import { registerIpc } from './ipc';
import { createDock, createOverlay, openHub, setRendererBase, broadcast } from './windows';
import { createTray } from './tray';
import { applyHotkeys, unregisterHotkeys } from './hotkeys';
import { initAutoUpdater } from './updater';
import { startRendererServer } from './staticServer';
import { BlobStore } from './core/blobs';

// A second profile for testing two partners on one machine: --profile=b
const profileArg = process.argv.find((a) => a.startsWith('--profile='));
const profile = profileArg ? profileArg.split('=')[1].replace(/[^a-z0-9]/gi, '') : '';
if (profile) app.setPath('userData', path.join(app.getPath('appData'), `Long Distance (${profile})`));

protocol.registerSchemesAsPrivileged([
  { scheme: 'ldblob', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } },
]);

let core: Core | null = null;

/** The portable build unpacks to a temp folder each run; start the real exe instead. */
export function launchPath() {
  return process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => openHub('home'));

  app.whenReady().then(async () => {
    const rendererDir = app.isPackaged ? path.join(__dirname, '..', '..', 'renderer') : path.join(app.getAppPath(), 'assets');
    if (app.isPackaged) {
      const base = await startRendererServer(path.join(__dirname, '..', '..', 'renderer'), profile ? 41858 : 41857);
      setRendererBase(base);
    }

    const settings = new SettingsStore(app.getPath('userData'));
    const bin = sidecarBinary(process.resourcesPath, app.getAppPath());
    core = new Core(app.getPath('userData'), settings, bin);

    // Serve stored photos/songs to the renderer: ldblob://b/<id>
    protocol.handle('ldblob', (req) => {
      const id = decodeURIComponent(new URL(req.url).pathname.replace(/^\/+/, ''));
      if (!BlobStore.isId(id) || !core!.blobs.has(id)) return new Response('missing', { status: 404 });
      return net.fetch(pathToFileURL(core!.blobs.pathOf(id)).toString());
    });

    session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => {
      cb(permission === 'media' || permission === 'clipboard-sanitized-write' || permission === 'clipboard-read');
    });

    if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: settings.data.prefs.launchAtLogin, path: launchPath() });

    registerIpc(core);
    await core.start();

    createOverlay();
    createDock(settings.data.prefs.dock);
    createTray(app.isPackaged ? path.join(__dirname, '..', '..', 'renderer') : rendererDir);
    applyHotkeys(settings.data.prefs);
    initAutoUpdater();

    // First run, or not paired yet: open the welcome flow.
    if (!settings.data.onboarded || !settings.data.couple) openHub('home');

    powerMonitor.on('resume', () => {
      core?.link?.kick();
      broadcast('bus', { t: 'sfx', id: 'wake' });
    });
  });

  app.on('window-all-closed', () => {
    /* keep running in the tray */
  });
  app.on('before-quit', () => {
    (app as any).isQuitting = true;
  });
  app.on('will-quit', () => {
    unregisterHotkeys();
    core?.stop();
  });
}
