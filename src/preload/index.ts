import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';

type Fn = (...args: any[]) => void;

function on(channel: string, fn: Fn): () => void {
  const h = (_e: IpcRendererEvent, ...args: any[]) => fn(...args);
  ipcRenderer.on(channel, h);
  return () => ipcRenderer.removeListener(channel, h);
}

const api = {
  // identity / status
  identity: () => ipcRenderer.invoke('core:identity'),
  status: () => ipcRenderer.invoke('core:status'),
  setName: (name: string) => ipcRenderer.invoke('core:setName', name),
  onStatus: (fn: Fn) => on('core:status', fn),
  onIdentity: (fn: Fn) => on('core:identity', fn),
  onPartner: (fn: Fn) => on('partner', fn),
  onSynced: (fn: Fn) => on('synced', fn),

  // store
  list: (col: string) => ipcRenderer.invoke('store:list', col),
  get: (col: string, id: string) => ipcRenderer.invoke('store:get', col, id),
  put: (col: string, id: string, data: any) => ipcRenderer.invoke('store:put', col, id, data),
  patch: (col: string, id: string, patch: any, fallback?: any) => ipcRenderer.invoke('store:patch', col, id, patch, fallback),
  del: (col: string, id: string) => ipcRenderer.invoke('store:del', col, id),
  onChange: (fn: Fn) => on('store:change', fn),

  // blobs
  putBlob: (bytes: Uint8Array, ext: string) => ipcRenderer.invoke('blob:put', bytes, ext),
  hasBlob: (id: string) => ipcRenderer.invoke('blob:has', id),
  onBlob: (fn: Fn) => on('blob', fn),

  // live
  live: (m: any) => ipcRenderer.send('live:send', m),
  liveBin: (kind: string, bytes: Uint8Array, meta?: any) => ipcRenderer.send('live:bin', kind, bytes, meta),
  onLive: (fn: Fn) => on('live', fn),
  onLiveBin: (fn: Fn) => on('live:bin', fn),

  // local bus
  bus: (m: any) => ipcRenderer.send('bus', m),
  onBus: (fn: Fn) => on('bus', fn),

  // windows
  dockInteractive: (on: boolean) => ipcRenderer.send('win:dock-interactive', on),
  dockDragStart: () => ipcRenderer.send('win:dock-drag-start'),
  dockDragEnd: (): Promise<{ moved: number; x: number; y: number }> => ipcRenderer.invoke('win:dock-drag-end'),
  dockMini: (on: boolean, anchor?: { x: number; y: number }): Promise<{ mini: boolean; ix: number; iy: number }> => ipcRenderer.invoke('win:dock-mini', on, anchor),
  dockState: (): Promise<{ mini: boolean; vertical: boolean }> => ipcRenderer.invoke('win:dock-state'),
  onDockLayout: (fn: Fn) => on('dock:layout', fn),
  desk: () => ipcRenderer.invoke('desk:get'),
  onDesk: (fn: Fn) => on('desk', fn),
  sense: () => ipcRenderer.invoke('sense:get'),
  onSense: (fn: Fn) => on('sense', fn),
  onDownload: (fn: Fn) => on('download', fn),
  showDownload: (p: string) => ipcRenderer.invoke('download:show', p),
  nudgeCursor: (dx: number, dy: number) => ipcRenderer.send('cursor:nudge', dx, dy),
  onPower: (fn: Fn) => on('power', fn),
  logError: (where: string, msg: string) => ipcRenderer.send('log:error', where, msg),
  toggleDock: () => ipcRenderer.send('win:toggle-dock'),
  findDock: () => ipcRenderer.send('win:find-dock'),
  hub: (action: 'hide' | 'minimize' | 'maximize') => ipcRenderer.send('win:hub', action),
  onHubOpen: (fn: Fn) => on('hub:open', fn),
  onHubShown: (fn: Fn) => on('hub:shown', fn),
  onHubClosing: (fn: Fn) => on('hub:closing', fn),
  screen: () => ipcRenderer.invoke('screen:info'),
  displays: () => ipcRenderer.invoke('screen:list'),
  cursor: () => ipcRenderer.invoke('screen:cursor'),
  onScreen: (fn: Fn) => on('screen', fn),
  onLaserCursor: (fn: Fn) => on('laser:cursor', fn),
  setLaser: (on: boolean) => ipcRenderer.send('laser:set', on),

  // files the cat carries over
  pickFile: (): Promise<{ blob: string; name: string; size: number } | { error: 'too-big' | 'failed'; size?: number } | null> => ipcRenderer.invoke('file:pick'),
  saveFile: (blob: string, name: string): Promise<'saved' | 'missing' | 'cancelled' | 'failed'> => ipcRenderer.invoke('file:save', blob, name),

  // prefs
  prefs: () => ipcRenderer.invoke('prefs:get'),
  setPrefs: (p: any) => ipcRenderer.invoke('prefs:set', p),

  // pairing
  onboarded: () => ipcRenderer.invoke('app:onboarded'),
  setOnboarded: () => ipcRenderer.invoke('app:setOnboarded'),
  setHostKey: (k: string) => ipcRenderer.invoke('pair:hostKey', k),
  hasHostKey: () => ipcRenderer.invoke('pair:hasHostKey'),
  createInvite: () => ipcRenderer.invoke('pair:invite'),
  acceptInvite: (code: string) => ipcRenderer.invoke('pair:accept', code),
  unpair: () => ipcRenderer.invoke('pair:unpair'),
  setMode: (m: 'tailnet' | 'direct') => ipcRenderer.invoke('pair:mode', m),
  aclSnippet: () => ipcRenderer.invoke('pair:aclSnippet'),
  reconnect: () => ipcRenderer.invoke('net:reconnect'),

  // misc
  openLink: (url: string) => ipcRenderer.invoke('shell:open', url),
  copy: (text: string) => ipcRenderer.invoke('clipboard:write', text),
  paste: () => ipcRenderer.invoke('clipboard:read'),
  openWeb: (url: string) => ipcRenderer.invoke('shell:openWeb', url),
  geoSearch: (name: string) => ipcRenderer.invoke('geo:search', name),
  weather: (lat: number, lon: number) => ipcRenderer.invoke('wx:get', lat, lon),
  version: () => ipcRenderer.invoke('app:version'),
  quit: () => ipcRenderer.send('app:quit'),

  // importer
  importDefaults: () => ipcRenderer.invoke('import:defaults'),
  runImport: (c: any) => ipcRenderer.invoke('import:run', c),
  onImportProgress: (fn: Fn) => on('import:progress', fn),

  // updates
  checkUpdate: () => ipcRenderer.invoke('update:check'),
  downloadUpdate: () => ipcRenderer.send('update:download'),
  installUpdate: () => ipcRenderer.send('update:install'),
  updateState: () => ipcRenderer.invoke('update:state'),
  onUpdateState: (fn: Fn) => on('update:state', fn),
  onUpdate: (fn: Fn) => {
    const offs = ['available', 'none', 'progress', 'downloaded', 'error'].map((k) => on(`update:${k}`, (p: any) => fn(k, p)));
    return () => offs.forEach((o) => o());
  },
};

contextBridge.exposeInMainWorld('ld', api);
export type LdApi = typeof api;
