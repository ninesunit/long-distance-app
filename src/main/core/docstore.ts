// Local-first document store.
//
// Every computer keeps the full shared state on disk. Writes are stamped with a
// hybrid logical clock; when the partner's copy of a record arrives, the
// version with the higher stamp wins (last-writer-wins), so both sides always
// converge. Deletes are tombstones so they sync like any other write.
//
// Object records merge field by field: each top-level field carries its own
// stamp (Rec.fh), so the cat's needs being saved on one computer can't wipe an
// accessory picked on the other. A few pet fields have their own rules (see
// mergeField): XP and learned habits only ever go up, and needs go to whichever
// side last really looked after the cat.
//
// Storage is an append-only JSON-lines log (crash safe: a torn last line is
// simply ignored) that is compacted into a fresh file when it grows.

import fs from 'fs';
import path from 'path';
import { EventEmitter } from 'events';
import { HLC } from '../../shared/hlc';
import type { Collection, Rec } from '../../shared/types';

/** Stamp for defaults: loses to any real write. */
const FLOOR = '0';

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * A field's stamp. Records with per-field stamps list every field they know
 * about, so a field they don't mention is unknown to them (lowest stamp); a
 * plain whole-record write replaced everything, absent fields included.
 */
function fieldStamp(r: Rec, k: string): string {
  return r.fh ? r.fh[k] ?? FLOOR : r.hlc;
}

/** Numbers take the larger value, objects merge key by key. */
function maxMerge(a: any, b: any): any {
  if (typeof a === 'number' && typeof b === 'number') return Math.max(a, b);
  if (isObj(a) && isObj(b)) {
    const out: Record<string, any> = { ...a };
    for (const k of Object.keys(b)) out[k] = k in a ? maxMerge(a[k], b[k]) : b[k];
    return out;
  }
  return b ?? a;
}

/** Fields that merge by their own rule instead of last-writer-wins. */
function mergeField(col: string, k: string, a: any, b: any): { v: any } | null {
  if (col !== 'pet') return null;
  if (k === 'xp' || k === 'xpBy' || k === 'habits' || k === 'grow' || k === 'fedBy') {
    if (a === undefined) return { v: b };
    if (b === undefined) return { v: a };
    return { v: maxMerge(a, b) };
  }
  if (k === 'needs' && isObj(a) && isObj(b)) {
    // whoever last fed, played with or rested the cat has the real numbers;
    // a computer just waking up with old numbers must not win
    const ca = a.cared ?? 0;
    const cb = b.cared ?? 0;
    if (ca !== cb) return { v: ca > cb ? a : b };
    return null;
  }
  return null;
}

/**
 * Merge two versions of one record. Commutative, so both computers end up
 * with the same thing whatever order the versions arrive in.
 */
export function mergeRecs(cur: Rec, inc: Rec): Rec {
  const newer = inc.hlc > cur.hlc ? inc : cur;
  if (cur.deleted || inc.deleted || !isObj(cur.data) || !isObj(inc.data)) return newer;
  const older = newer === inc ? cur : inc;
  const data: Record<string, any> = {};
  const fh: Record<string, string> = {};
  const keys = new Set([...Object.keys(cur.data), ...Object.keys(inc.data), ...Object.keys(cur.fh ?? {}), ...Object.keys(inc.fh ?? {})]);
  for (const k of keys) {
    const sn = fieldStamp(newer, k);
    const so = fieldStamp(older, k);
    const special = mergeField(newer.col, k, newer.data[k], older.data[k]);
    let v: any;
    if (special) v = special.v;
    else v = so > sn ? older.data[k] : newer.data[k];
    if (v !== undefined) data[k] = v;
    fh[k] = so > sn ? so : sn;
  }
  return { ...newer, data, fh };
}

/** Key order doesn't matter (the two sides may build objects in different orders). */
function canon(v: unknown): string {
  if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
  if (isObj(v)) return '{' + Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}';
  return JSON.stringify(v) ?? 'null';
}
const same = (a: unknown, b: unknown) => canon(a) === canon(b);

export interface StoreChange {
  rec: Rec;
  remote: boolean;
  /** A partner's record merged with ours into something they don't have yet: send it back. */
  resend?: boolean;
}

export class DocStore extends EventEmitter {
  private recs = new Map<string, Rec>();
  private logPath: string;
  private logBytes = 0;
  readonly clock: HLC;

  constructor(private readonly dir: string, readonly deviceId: string) {
    super();
    fs.mkdirSync(dir, { recursive: true });
    this.logPath = path.join(dir, 'records.jsonl');
    this.clock = new HLC(deviceId);
    this.load();
  }

  private key(col: string, id: string) {
    return `${col}\u0000${id}`;
  }

  private load() {
    // Finish an interrupted compaction if one was in flight.
    const tmp = this.logPath + '.tmp';
    if (fs.existsSync(tmp) && !fs.existsSync(this.logPath)) fs.renameSync(tmp, this.logPath);
    if (!fs.existsSync(this.logPath)) return;
    const text = fs.readFileSync(this.logPath, 'utf8');
    this.logBytes = Buffer.byteLength(text);
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      try {
        const rec = JSON.parse(line) as Rec;
        this.mergeInMemory(rec);
        this.clock.observe(rec.hlc);
      } catch {
        // torn write at the end of the file: ignore
      }
    }
    if (this.logBytes > 4 * 1024 * 1024 && this.logBytes > this.liveBytes() * 3) this.compact();
  }

  private liveBytes() {
    let n = 0;
    for (const r of this.recs.values()) n += JSON.stringify(r).length + 1;
    return n;
  }

  /** Fold a version in; returns the stored result, or null if nothing changed. */
  private mergeInMemory(rec: Rec): Rec | null {
    const k = this.key(rec.col, rec.id);
    const cur = this.recs.get(k);
    if (!cur) {
      this.recs.set(k, rec);
      return rec;
    }
    if (cur.hlc === rec.hlc && cur.origin === rec.origin) return null;
    const m = mergeRecs(cur, rec);
    if (same(m.data, cur.data) && !!m.deleted === !!cur.deleted && m.hlc === cur.hlc) return null;
    this.recs.set(k, m);
    return m;
  }

  private append(rec: Rec) {
    const line = JSON.stringify(rec) + '\n';
    fs.appendFileSync(this.logPath, line);
    this.logBytes += Buffer.byteLength(line);
    if (this.logBytes > 8 * 1024 * 1024 && this.logBytes > this.liveBytes() * 3) this.compact();
  }

  compact() {
    const tmp = this.logPath + '.tmp';
    const lines: string[] = [];
    for (const r of this.recs.values()) lines.push(JSON.stringify(r));
    const text = lines.join('\n') + (lines.length ? '\n' : '');
    fs.writeFileSync(tmp, text);
    fs.renameSync(tmp, this.logPath);
    this.logBytes = Buffer.byteLength(text);
  }

  // ---- reads ---------------------------------------------------------------

  get<T = any>(col: Collection, id: string): Rec<T> | undefined {
    const r = this.recs.get(this.key(col, id));
    return r && !r.deleted ? (r as Rec<T>) : undefined;
  }

  list<T = any>(col: Collection): Rec<T>[] {
    const out: Rec<T>[] = [];
    for (const r of this.recs.values()) if (r.col === col && !r.deleted) out.push(r as Rec<T>);
    return out;
  }

  all(): Rec[] {
    return [...this.recs.values()];
  }

  /** Records written on this device (by origin) newer than `after`. */
  ownSince(after: string): Rec[] {
    const out: Rec[] = [];
    for (const r of this.recs.values()) if (r.origin === this.deviceId && r.hlc > after) out.push(r);
    out.sort((a, b) => (a.hlc < b.hlc ? -1 : 1));
    return out;
  }

  /** Highest stamp we hold that was written by `origin`. */
  maxFrom(origin: string): string {
    let m = '';
    for (const r of this.recs.values()) if (r.origin === origin && r.hlc > m) m = r.hlc;
    return m;
  }

  // ---- writes --------------------------------------------------------------

  put<T>(col: Collection, id: string, data: T): Rec<T> {
    return this.write({ col, id, data, hlc: this.clock.now(), origin: this.deviceId });
  }

  private write<T>(rec: Rec<T>): Rec<T> {
    const stored = (this.mergeInMemory(rec) ?? this.recs.get(this.key(rec.col, rec.id))!) as Rec<T>;
    this.append(stored);
    this.emit('change', { rec: stored, remote: false } as StoreChange);
    return stored;
  }

  /**
   * Change some fields. Only those fields get a new stamp, so the partner's
   * changes to other fields survive. Fields filled in from `fallback` (when the
   * record doesn't exist yet) get the lowest stamp: real data always beats them.
   */
  patch<T extends object>(col: Collection, id: string, patch: Partial<T>, fallback?: T): Rec<T> {
    const raw = this.recs.get(this.key(col, id));
    const cur = raw && !raw.deleted ? raw : undefined;
    const base = (cur?.data ?? fallback ?? {}) as Record<string, any>;
    const hlc = this.clock.now();
    const data: Record<string, any> = { ...base };
    const fh: Record<string, string> = {};
    for (const k of Object.keys(base)) fh[k] = cur ? fieldStamp(cur, k) : FLOOR;
    if (cur?.fh) for (const k of Object.keys(cur.fh)) if (!(k in fh)) fh[k] = cur.fh[k];
    for (const [k, v] of Object.entries(patch)) {
      if (cur && same(base[k], v)) continue; // unchanged: keep its stamp
      if (v === undefined) delete data[k];
      else data[k] = v;
      fh[k] = hlc;
    }
    return this.write<T>({ col, id, data: data as T, hlc, origin: this.deviceId, fh });
  }

  del(col: Collection, id: string): void {
    const cur = this.recs.get(this.key(col, id));
    if (!cur || cur.deleted) return;
    const rec: Rec = { col, id, data: null, hlc: this.clock.now(), origin: this.deviceId, deleted: true };
    this.mergeInMemory(rec);
    this.append(rec);
    this.emit('change', { rec, remote: false } as StoreChange);
  }

  /** Apply records from the partner. Returns the ones that changed our state. */
  applyRemote(recs: Rec[]): Rec[] {
    const changed: Rec[] = [];
    const resend = new Set<Rec>();
    for (const rec of recs) {
      if (!rec || typeof rec.hlc !== 'string' || !rec.col || !rec.id) continue;
      this.clock.observe(rec.hlc);
      let m = this.mergeInMemory(rec);
      if (!m) continue;
      // We had fields the partner's version lacked (care done here while
      // apart): re-stamp the merged result as ours so it is sent back to them.
      if (!same(m.data, rec.data) && !m.deleted && m.origin !== this.deviceId) {
        m = { ...m, hlc: this.clock.now(), origin: this.deviceId };
        this.recs.set(this.key(m.col, m.id), m);
        resend.add(m);
      }
      this.append(m);
      changed.push(m);
    }
    for (const rec of changed) this.emit('change', { rec, remote: true, resend: resend.has(rec) } as StoreChange);
    return changed;
  }

  /** Import records verbatim (used by the one-time importer). */
  importLocal(col: Collection, id: string, data: any): Rec | null {
    if (this.recs.has(this.key(col, id))) return null;
    return this.put(col, id, data);
  }
}
