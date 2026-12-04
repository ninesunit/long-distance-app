// Keeps the two DocStores (and blob stores) identical over the Link.
//
// On connect each side says "I already have your writes up to stamp X"; the
// other replies with everything it wrote after X. While connected, every local
// write is pushed immediately. Records that reference files (photos, songs…)
// trigger a resumable chunked transfer of any file we don't have yet.

import { EventEmitter } from 'events';
import type { Link } from './link';
import type { DocStore, StoreChange } from './docstore';
import { BlobStore, blobRefs } from './blobs';
import type { Rec } from '../../shared/types';

const BATCH = 200;
const CHUNK = 64 * 1024;
const HIGH_WATER = 2 * 1024 * 1024;
// File transfers are paced by acks so they never sit in front of the small
// messages (cat hand-offs, letters, taps) for long. The window grows while
// acks come back quickly and halves when they start queueing up.
const WIN_START = 256 * 1024;
const WIN_MIN = 64 * 1024;
const WIN_MAX = 4 * 1024 * 1024;
const QUEUE_OK_MS = 200; // extra delay over the best round trip we tolerate
const QUEUE_BAD_MS = 500;

/** Does a partner on this version ack blob chunks? (1.7.1 and later) */
export function acksChunks(version: string | undefined): boolean {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(version ?? '');
  if (!m) return false;
  const [a, b, c] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return a > 1 || (a === 1 && (b > 7 || (b === 7 && c >= 1)));
}

export class Sync extends EventEmitter {
  private wanted = new Set<string>(); // blobs we still need
  private inflight = new Set<string>(); // blobs currently being received
  private sending = new Map<string, { off: number; total: number }>();
  private pumping = false;
  syncing = false;
  // pacing of outgoing file chunks
  private unacked: { id: string; end: number; len: number; at: number }[] = [];
  private unackedBytes = 0;
  private win = WIN_START;
  private bestRtt = Infinity;
  private lastCut = 0;

  constructor(private link: Link, private store: DocStore, private blobs: BlobStore) {
    super();
    link.on('up', () => this.onUp());
    link.on('down', () => {
      this.inflight.clear();
      this.sending.clear();
      this.resetPacing();
      this.syncing = false;
      this.emit('status');
    });
    link.on('json', (m) => this.onJson(m));
    link.on('bin', (h, b) => this.onBin(h, b));
    link.on('drain', () => this.pump());
    // keeps a paced transfer moving if an ack ever goes missing
    setInterval(() => this.sending.size && this.pump(), 2000).unref?.();
    store.on('change', (c: StoreChange) => {
      if ((!c.remote || c.resend) && this.link.connected) this.link.send({ t: 'sync/recs', recs: [c.rec] });
      if (c.remote) this.noteRefs([c.rec]);
    });
  }

  get pendingBlobs(): number {
    return this.wanted.size;
  }

  private partner(): string | null {
    return this.link.peer?.device ?? null;
  }

  private resetPacing() {
    this.unacked = [];
    this.unackedBytes = 0;
    this.win = WIN_START;
    this.bestRtt = Infinity;
  }

  private get paced(): boolean {
    return acksChunks(this.link.peer?.version);
  }

  /** In-flight bytes of a transfer the partner has acked up to `off`. */
  private onAck(id: string, off: number) {
    const now = Date.now();
    while (this.unacked.length) {
      const u = this.unacked[0];
      if (u.id === id && u.end > off) break;
      this.unacked.shift();
      this.unackedBytes -= u.len;
      if (u.id !== id) continue; // a transfer that was dropped
      const delay = now - u.at;
      this.bestRtt = Math.min(this.bestRtt, delay);
      const extra = delay - this.bestRtt;
      if (extra > QUEUE_BAD_MS && now - this.lastCut > Math.max(300, this.bestRtt * 2)) {
        this.win = Math.max(WIN_MIN, Math.floor(this.win / 2));
        this.lastCut = now;
      } else if (extra < QUEUE_OK_MS) this.win = Math.min(WIN_MAX, this.win + Math.floor((CHUNK * CHUNK) / this.win) + 1024);
    }
    if (this.unackedBytes < 0) this.unackedBytes = 0;
    this.pump();
  }

  private onUp() {
    this.resetPacing();
    const p = this.partner();
    if (!p) return;
    this.syncing = true;
    this.emit('status');
    this.link.send({ t: 'sync/hello', ack: this.store.maxFrom(p) });
    // Anything referenced but missing (e.g. a transfer cut off last time).
    this.noteRefs(this.store.all());
  }

  private noteRefs(recs: Rec[]) {
    let added = false;
    for (const r of recs) {
      if (r.deleted) continue;
      for (const id of blobRefs(r.data)) {
        if (!this.blobs.has(id) && !this.wanted.has(id)) {
          this.wanted.add(id);
          added = true;
        }
      }
    }
    if (added) this.requestMore();
  }

  private requestMore() {
    if (!this.link.connected) return;
    for (const id of this.wanted) {
      if (this.inflight.size >= 3) break;
      if (this.inflight.has(id)) continue;
      this.inflight.add(id);
      this.link.send({ t: 'blob/want', id, off: this.blobs.partialSize(id) });
    }
    this.emit('status');
  }

  private onJson(m: any) {
    switch (m.t) {
      case 'sync/hello': {
        const recs = this.store.ownSince(typeof m.ack === 'string' ? m.ack : '');
        for (let i = 0; i < recs.length; i += BATCH) this.link.send({ t: 'sync/recs', recs: recs.slice(i, i + BATCH) });
        this.link.send({ t: 'sync/done', count: recs.length });
        return;
      }
      case 'sync/recs': {
        if (Array.isArray(m.recs)) this.store.applyRemote(m.recs);
        return;
      }
      case 'sync/done': {
        this.syncing = false;
        this.emit('status');
        this.emit('synced');
        return;
      }
      case 'blob/want': {
        const id = String(m.id);
        if (!BlobStore.isId(id) || !this.blobs.has(id)) {
          this.link.send({ t: 'blob/none', id });
          return;
        }
        const total = this.blobs.size(id);
        const off = Math.max(0, Math.min(Number(m.off) || 0, total));
        // a fresh request for the same file (resume): forget its old chunks in flight
        this.unacked = this.unacked.filter((u) => {
          if (u.id !== id) return true;
          this.unackedBytes -= u.len;
          return false;
        });
        this.sending.set(id, { off, total });
        this.pump();
        return;
      }
      case 'blob/ack': {
        this.onAck(String(m.id), Number(m.off) || 0);
        return;
      }
      case 'blob/none': {
        // Partner doesn't have it either; forget it until a record mentions it again.
        this.inflight.delete(m.id);
        this.wanted.delete(m.id);
        this.requestMore();
        return;
      }
      case 'live':
        this.emit('live', m.m);
        return;
    }
  }

  /** Stream queued outgoing blob chunks while the socket isn't backed up. */
  private pump() {
    if (this.pumping) return;
    this.pumping = true;
    try {
      const paced = this.paced;
      // an ack that never came (should not happen on TCP): don't stall forever
      const stale = this.unacked[0];
      if (paced && stale && Date.now() - stale.at > 20_000) {
        this.unacked = [];
        this.unackedBytes = 0;
        this.win = WIN_MIN;
      }
      while (this.sending.size && this.link.connected && this.link.backlog < HIGH_WATER && (!paced || this.unackedBytes < this.win)) {
        const [id, st] = this.sending.entries().next().value as [string, { off: number; total: number }];
        const len = Math.min(CHUNK, st.total - st.off);
        const bytes = len > 0 ? this.blobs.readChunk(id, st.off, len) : Buffer.alloc(0);
        const last = st.off + bytes.length >= st.total;
        this.link.sendBin({ t: 'blob/chunk', id, off: st.off, total: st.total, last, ack: paced ? 1 : undefined }, bytes);
        st.off += bytes.length;
        if (paced) {
          this.unacked.push({ id, end: st.off, len: Math.max(1, bytes.length), at: Date.now() });
          this.unackedBytes += Math.max(1, bytes.length);
        }
        if (last) this.sending.delete(id);
      }
    } finally {
      this.pumping = false;
    }
  }

  private onBin(h: any, bytes: Buffer) {
    if (h.t === 'blob/chunk') {
      const id = String(h.id);
      // ack every chunk, even one we drop, so the sender's window never jams
      if (h.ack) this.link.send({ t: 'blob/ack', id, off: (Number(h.off) || 0) + bytes.length });
      if (!BlobStore.isId(id) || !this.inflight.has(id)) return;
      try {
        this.blobs.writeChunk(id, Number(h.off) || 0, bytes);
        if (h.last) {
          const ok = this.blobs.finish(id);
          this.inflight.delete(id);
          if (ok) {
            this.wanted.delete(id);
            this.emit('blob', id);
          } else {
            // Corrupt transfer: retry from scratch.
            this.blobs.discardPartial(id);
          }
          this.requestMore();
        }
      } catch {
        this.blobs.discardPartial(id);
        this.inflight.delete(id);
        this.requestMore();
      }
      this.emit('status');
      return;
    }
    if (h.t === 'live-bin') this.emit('live-bin', h.kind, bytes, h.meta);
  }

  sendLive(m: any): boolean {
    return this.link.send({ t: 'live', m });
  }

  sendLiveBin(kind: string, bytes: Buffer | Uint8Array, meta?: any): boolean {
    // Drop real-time media rather than queueing it behind a big transfer.
    if (this.link.backlog > HIGH_WATER * 2) return false;
    return this.link.sendBin({ t: 'live-bin', kind, meta }, bytes);
  }
}
