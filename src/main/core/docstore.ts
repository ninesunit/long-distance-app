// Local-first document store.
//
// Every computer keeps the full shared state on disk. Writes are stamped with a
// hybrid logical clock; when the partner's copy of a record arrives, the
// version with the higher stamp wins (last-writer-wins), so both sides always
// converge. Deletes are tombstones so they sync like any other write.
//
// Storage is an append-only JSON-lines log (crash safe: a torn last line is
// simply ignored) that is compacted into a fresh file when it grows.

import fs from 'fs';
import path from 'path';
import { EventEmitter } from 'events';
import { HLC } from '../../shared/hlc';
import type { Collection, Rec } from '../../shared/types';

export interface StoreChange {
  rec: Rec;
  remote: boolean;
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

  private mergeInMemory(rec: Rec): boolean {
    const k = this.key(rec.col, rec.id);
    const cur = this.recs.get(k);
    if (cur && cur.hlc >= rec.hlc) return false;
    this.recs.set(k, rec);
    return true;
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
    const rec: Rec<T> = { col, id, data, hlc: this.clock.now(), origin: this.deviceId };
    this.mergeInMemory(rec);
    this.append(rec);
    this.emit('change', { rec, remote: false } as StoreChange);
    return rec;
  }

  patch<T extends object>(col: Collection, id: string, patch: Partial<T>, fallback?: T): Rec<T> {
    const cur = this.get<T>(col, id);
    const base = (cur?.data ?? fallback ?? {}) as T;
    return this.put<T>(col, id, { ...base, ...patch });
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
    for (const rec of recs) {
      if (!rec || typeof rec.hlc !== 'string' || !rec.col || !rec.id) continue;
      this.clock.observe(rec.hlc);
      if (this.mergeInMemory(rec)) {
        this.append(rec);
        changed.push(rec);
      }
    }
    for (const rec of changed) this.emit('change', { rec, remote: true } as StoreChange);
    return changed;
  }

  /** Import records verbatim (used by the one-time importer). */
  importLocal(col: Collection, id: string, data: any): Rec | null {
    if (this.recs.has(this.key(col, id))) return null;
    return this.put(col, id, data);
  }
}
