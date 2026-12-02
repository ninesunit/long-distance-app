import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { LdApi } from '../../../preload/index';
import type {
  BusMsg,
  Collection,
  Identity,
  LiveMsg,
  NetStatus,
  Prefs,
  Rec,
} from '@shared/types';
import { DEFAULT_PREFS } from '@shared/types';

export const ld: LdApi = (window as any).ld;

// Log uncaught renderer errors so blank-window bugs can be traced afterwards.
window.addEventListener('error', (e) => {
  try {
    ld.logError(location.pathname, `${e.message} ${e.error?.stack ?? ''} (${e.filename}:${e.lineno})`);
  } catch {}
});
window.addEventListener('unhandledrejection', (e) => {
  try {
    ld.logError(location.pathname, `unhandled: ${(e.reason as any)?.stack ?? e.reason}`);
  } catch {}
});

export const uid = () =>
  Date.now().toString(36) + Math.random().toString(36).slice(2, 8) + Math.random().toString(36).slice(2, 6);

// ---------------------------------------------------------------------------
// Shared, cached subscriptions so many components can read the same data.
// ---------------------------------------------------------------------------

type Listener = () => void;

const colCache = new Map<Collection, Map<string, Rec>>();
const colSnap = new Map<Collection, Rec[]>();
const colListeners = new Map<Collection, Set<Listener>>();
const colLoading = new Map<Collection, Promise<void>>();
const EMPTY: Rec[] = [];

function publish(col: Collection) {
  const m = colCache.get(col);
  colSnap.set(col, m ? [...m.values()] : EMPTY);
  colListeners.get(col)?.forEach((l) => l());
}

ld.onChange((rec: Rec) => {
  const m = colCache.get(rec.col);
  if (!m) return;
  if (rec.deleted) m.delete(rec.id);
  else m.set(rec.id, rec);
  publish(rec.col);
});

function loadCol(col: Collection) {
  if (!colLoading.has(col)) {
    colLoading.set(
      col,
      ld.list(col).then((recs: Rec[]) => {
        const m = colCache.get(col) ?? new Map();
        for (const r of recs) m.set(r.id, r);
        colCache.set(col, m);
        publish(col);
      })
    );
  }
  return colLoading.get(col)!;
}

export function useCollection<T = any>(col: Collection): { recs: Rec<T>[]; ready: boolean } {
  const subscribe = useCallback(
    (l: Listener) => {
      if (!colListeners.has(col)) colListeners.set(col, new Set());
      colListeners.get(col)!.add(l);
      loadCol(col);
      return () => void colListeners.get(col)!.delete(l);
    },
    [col]
  );
  const recs = useSyncExternalStore(subscribe, () => colSnap.get(col) ?? EMPTY);
  return { recs: recs as Rec<T>[], ready: colSnap.has(col) };
}

export function useRecord<T = any>(col: Collection, id: string): Rec<T> | undefined {
  const { recs } = useCollection<T>(col);
  return recs.find((r) => r.id === id);
}

export function getCached<T = any>(col: Collection, id: string): Rec<T> | undefined {
  return colCache.get(col)?.get(id) as Rec<T> | undefined;
}

export async function listNow<T = any>(col: Collection): Promise<Rec<T>[]> {
  await loadCol(col);
  return [...(colCache.get(col)?.values() ?? [])] as Rec<T>[];
}

// ---------------------------------------------------------------------------
// identity / status / prefs
// ---------------------------------------------------------------------------

let identity: Identity | null = null;
const idListeners = new Set<Listener>();
const loadId = () =>
  ld.identity().then((i: Identity) => {
    identity = i;
    idListeners.forEach((l) => l());
  });
loadId();
ld.onIdentity((i: Identity) => {
  identity = i;
  idListeners.forEach((l) => l());
});

export function useIdentity(): Identity | null {
  const [, bump] = useState(0);
  useEffect(() => {
    const l = () => bump((n) => n + 1);
    idListeners.add(l);
    return () => void idListeners.delete(l);
  }, []);
  return identity;
}
export const getIdentity = () => identity;
export const refreshIdentity = loadId;

let status: NetStatus | null = null;
const stListeners = new Set<Listener>();
ld.status().then((s: NetStatus) => {
  status = s;
  stListeners.forEach((l) => l());
});
ld.onStatus((s: NetStatus) => {
  status = s;
  stListeners.forEach((l) => l());
});

export function useStatus(): NetStatus | null {
  const [, bump] = useState(0);
  useEffect(() => {
    const l = () => bump((n) => n + 1);
    stListeners.add(l);
    return () => void stListeners.delete(l);
  }, []);
  return status;
}
export const getStatus = () => status;
export const isConnected = () => status?.link === 'connected';

let prefs: Prefs = DEFAULT_PREFS;
const prefListeners = new Set<Listener>();
ld.prefs().then((p: Prefs) => {
  prefs = p;
  prefListeners.forEach((l) => l());
});
ld.onBus((m: BusMsg) => {
  if (m.t === 'prefs') {
    prefs = m.prefs;
    prefListeners.forEach((l) => l());
  }
});

export function usePrefs(): [Prefs, (p: Partial<Prefs>) => void] {
  const [, bump] = useState(0);
  useEffect(() => {
    const l = () => bump((n) => n + 1);
    prefListeners.add(l);
    return () => void prefListeners.delete(l);
  }, []);
  const set = useCallback((p: Partial<Prefs>) => {
    prefs = { ...prefs, ...p };
    prefListeners.forEach((l) => l());
    ld.setPrefs(p);
  }, []);
  return [prefs, set];
}
export const getPrefs = () => prefs;

// ---------------------------------------------------------------------------
// live + bus
// ---------------------------------------------------------------------------

export function sendLive(m: LiveMsg) {
  ld.live(m);
}

export function useLive(handler: (m: LiveMsg) => void) {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => ld.onLive((m: LiveMsg) => ref.current(m)), []);
}

export function useBus(handler: (m: BusMsg) => void) {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => ld.onBus((m: BusMsg) => ref.current(m)), []);
}

export function bus(m: BusMsg) {
  ld.bus(m);
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

export const blobUrl = (id: string) => `ldblob://b/${encodeURIComponent(id)}`;

export function useNow(intervalMs = 1000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}

/** Who wrote something: 'me' or 'partner' (unknown ids from imports count as partner). */
export function whose(by: string | undefined): 'me' | 'partner' {
  return by && identity && by === identity.deviceId ? 'me' : 'partner';
}

export async function fileToBlob(file: Blob, ext: string): Promise<string> {
  const buf = new Uint8Array(await file.arrayBuffer());
  return ld.putBlob(buf, ext);
}
