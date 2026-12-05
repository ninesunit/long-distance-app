// Browser-only stand-in for the Electron bridge, used to preview and test the
// renderer pages in a normal browser (`npm run dev:renderer`). Does nothing
// inside the real app, where the preload has already defined window.ld.

if (!(window as any).ld) {
  const listeners = new Map<string, Set<(...a: any[]) => void>>();
  const on = (ch: string) => (fn: (...a: any[]) => void) => {
    if (!listeners.has(ch)) listeners.set(ch, new Set());
    listeners.get(ch)!.add(fn);
    return () => listeners.get(ch)!.delete(fn);
  };
  const emit = (ch: string, ...a: any[]) => listeners.get(ch)?.forEach((f) => f(...a));
  const params = new URLSearchParams(location.search);
  const paired = params.get('paired') !== '0';
  const store = new Map<string, any>();
  let n = 0;
  const key = (c: string, i: string) => `${c}/${i}`;
  const me = 'aaaa1111';
  const partner = 'bbbb2222';
  const put = (col: string, id: string, data: any, origin = me) => {
    const rec = { col, id, data, hlc: String(Date.now()) + ':' + n++, origin };
    store.set(key(col, id), rec);
    emit('store:change', rec);
    return rec;
  };
  const now = Date.now();
  if (paired) {
    put('people', me, { name: 'Nines', status: 'free', statusAt: now, mood: 'happy' });
    put('people', partner, { name: 'Mia', status: 'missing', statusAt: now, mood: 'cozy' }, partner);
    put('pet', 'main', { name: 'Mochi', accessory: 'beanie', xp: 140, born: now - 86400000 * 40, needs: { fullness: 72, thirst: 58, energy: 81, happiness: 90, at: now } });
    put('couple', 'main', { anniversary: '2024-02-14', since: now - 86400000 * 300 });
    put('notes', 'n1', { text: 'Good morning sleepyhead. I made you a coffee in my head. Have the best day.', by: partner, at: now - 3600000 * 3, paper: 'rose', seenAt: null }, partner);
    put('notes', 'n2', { text: 'Thinking about Saturday already.', by: me, at: now - 3600000 * 20, paper: 'cream', seenAt: now }, me);
    put('notes', 'n3', { text: 'For when you need it.', by: partner, at: now - 3600000 * 30, paper: 'lav', openAt: now + 86400000 * 3, openHint: 'Open when you miss me', seenAt: null }, partner);
    put('dates', 'd1', { title: 'Picnic at the lake', at: now + 86400000 * 2.4, by: partner, createdAt: now - 86400000, place: 'Lakeside park' }, partner);
    put('toys', 't1', { kind: 'campfire', x: 0.3, y: 0, permanent: true, by: me, at: now - 100000 });
    put('toys', 't2', { kind: 'yarn', x: 0.62, y: 0, permanent: true, by: me, at: now - 100000 });
    put('toys', 't3', { kind: 'pillow', x: 0.78, y: 0, permanent: true, by: me, at: now - 100000 });
    put('songs', 's1', { title: 'Lofi rainy afternoon', youtube: 'jfKfPfyJRdk', by: partner, at: now - 5000000 }, partner);
  }
  const identity = {
    deviceId: me,
    name: paired ? 'Nines' : '',
    partnerId: paired ? partner : null,
    partnerName: paired ? 'Mia' : null,
    isHost: true,
  };
  const status = {
    mode: 'tailnet',
    paired,
    tailnet: { state: 'running', ip: '100.101.1.2', dns: 'ld-aaaa1111.tail1234.ts.net', partnerOnline: true, partnerDirect: true },
    link: params.get('online') === '0' ? 'connecting' : 'connected',
    rtt: 12,
    partnerName: 'Mia',
    partnerId: partner,
  };
  let prefs: any = {
    catSize: 1,
    volume: 0.8,
    sfx: 0.8,
    music: 0.7,
    ambience: 0.5,
    reduceMotion: false,
    dock: { x: null, y: null, edge: 'bottom' },
    launchAtLogin: true,
    laserHotkey: 'CommandOrControl+Alt+L',
    walkieHotkey: 'CommandOrControl+Alt+T',
  };
  (window as any).ld = {
    identity: async () => identity,
    status: async () => status,
    setName: async (name: string) => {
      identity.name = name;
      emit('core:identity', identity);
    },
    onStatus: on('core:status'),
    onIdentity: on('core:identity'),
    onPartner: on('partner'),
    onSynced: on('synced'),
    list: async (col: string) => [...store.values()].filter((r) => r.col === col),
    get: async (col: string, id: string) => store.get(key(col, id)) ?? null,
    put: async (col: string, id: string, data: any) => put(col, id, data),
    patch: async (col: string, id: string, patch: any, fb?: any) => put(col, id, { ...(store.get(key(col, id))?.data ?? fb ?? {}), ...patch }),
    del: async (col: string, id: string) => {
      const r = store.get(key(col, id));
      if (!r) return;
      store.delete(key(col, id));
      emit('store:change', { ...r, deleted: true, data: null });
    },
    onChange: on('store:change'),
    putBlob: async () => 'f'.repeat(64) + '.png',
    hasBlob: async () => false,
    onBlob: on('blob'),
    live: () => {},
    liveBin: () => {},
    onLive: on('live'),
    onLiveBin: on('live:bin'),
    bus: (m: any) => emit('bus', m),
    onBus: on('bus'),
    dockInteractive: () => {},
    dockDragStart: () => {},
    dockDragEnd: async () => ({ moved: 0, x: 0, y: 0 }),
    dockMini: async (on: boolean, anchor?: { x: number; y: number }) => ({ mini: on, ix: anchor?.x ?? innerWidth / 2, iy: anchor?.y ?? innerHeight - 40 }),
    dockState: async () => ({ mini: false, vertical: false }),
    onDockLayout: () => () => {},
    desk: async () => ({ ledges: [], idle: 0, t: Date.now() }),
    onDesk: on('desk'),
    sense: async () => null,
    onSense: on('sense'),
    onDownload: on('download'),
    showDownload: async () => {},
    nudgeCursor: () => {},
    onPower: on('power'),
    logError: () => {},
    updateState: async () => ({ state: 'dev' }),
    onUpdateState: on('update:state'),
    toggleDock: () => {},
    findDock: () => {},
    hub: () => {},
    onHubOpen: on('hub:open'),
    onHubShown: on('hub:shown'),
    onHubClosing: on('hub:closing'),
    displays: async () => [{ id: 1, label: 'Display 1', width: window.screen.width, height: window.screen.height, primary: true, current: true, x: 0 }],
    screen: async () => ({
      bounds: { x: 0, y: 0, width: innerWidth, height: innerHeight },
      workArea: { x: 0, y: 0, width: innerWidth, height: innerHeight - 48 },
      scale: devicePixelRatio,
    }),
    cursor: async () => ({ x: 0, y: 0 }),
    onScreen: on('screen'),
    onLaserCursor: on('laser:cursor'),
    setLaser: (on: boolean) => emit('bus', { t: 'laser-local', on }),
    prefs: async () => prefs,
    setPrefs: async (p: any) => {
      prefs = { ...prefs, ...p };
      emit('bus', { t: 'prefs', prefs });
      return prefs;
    },
    onboarded: async () => paired,
    setOnboarded: async () => {},
    setHostKey: async () => ({ ok: true }),
    hasHostKey: async () => false,
    createInvite: async () => ({ code: 'LD1-' + btoa(JSON.stringify({ v: 1, demo: true })).replace(/=+$/, '') + 'x'.repeat(120) }),
    acceptInvite: async () => ({ ok: true }),
    unpair: async () => {},
    setMode: async () => {},
    aclSnippet: async () => '"tagOwners": {\n  "tag:longdistance": ["autogroup:admin"]\n},',
    reconnect: async () => {},
    openLink: async () => {},
    copy: async (t: string) => navigator.clipboard?.writeText(t).catch(() => {}),
    paste: async () => '',
    pickFile: async () => null,
    saveFile: async () => 'cancelled' as const,
    openWeb: async () => {},
    geoSearch: async () => [],
    weather: async () => null,
    version: async () => '1.0.0',
    quit: () => {},
    importDefaults: async () => ({ url: '', key: '', done: null }),
    runImport: async () => ({ ok: false, error: 'Not available in preview' }),
    onImportProgress: on('import:progress'),
    checkUpdate: async () => ({ state: 'dev' }),
    downloadUpdate: () => {},
    installUpdate: () => {},
    onUpdate: () => () => {},
    __emit: emit,
  };
}

export {};
