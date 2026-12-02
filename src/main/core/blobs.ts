// Content-addressed file store for photos, songs, doodles and voice notes.
// A blob id is "<sha256>.<ext>", so the same file is never stored or sent twice
// and a received file can be verified before it is accepted.

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

const SAFE_ID = /^[0-9a-f]{64}\.[a-z0-9]{1,5}$/;

export class BlobStore {
  constructor(private readonly dir: string) {
    fs.mkdirSync(dir, { recursive: true });
    fs.mkdirSync(path.join(dir, 'partial'), { recursive: true });
  }

  static isId(id: string): boolean {
    return SAFE_ID.test(id);
  }

  pathOf(id: string): string {
    if (!BlobStore.isId(id)) throw new Error('bad blob id');
    return path.join(this.dir, id);
  }

  has(id: string): boolean {
    return BlobStore.isId(id) && fs.existsSync(this.pathOf(id));
  }

  size(id: string): number {
    try {
      return fs.statSync(this.pathOf(id)).size;
    } catch {
      return 0;
    }
  }

  put(bytes: Buffer, ext: string): string {
    const clean = (ext || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 5) || 'bin';
    const hash = crypto.createHash('sha256').update(bytes).digest('hex');
    const id = `${hash}.${clean}`;
    const p = this.pathOf(id);
    if (!fs.existsSync(p)) {
      const tmp = p + '.tmp';
      fs.writeFileSync(tmp, bytes);
      fs.renameSync(tmp, p);
    }
    return id;
  }

  read(id: string): Buffer {
    return fs.readFileSync(this.pathOf(id));
  }

  readChunk(id: string, offset: number, length: number): Buffer {
    const fd = fs.openSync(this.pathOf(id), 'r');
    try {
      const buf = Buffer.alloc(length);
      const n = fs.readSync(fd, buf, 0, length, offset);
      return buf.subarray(0, n);
    } finally {
      fs.closeSync(fd);
    }
  }

  // ---- incoming transfers ---------------------------------------------------

  private partialPath(id: string) {
    return path.join(this.dir, 'partial', id);
  }

  partialSize(id: string): number {
    try {
      return fs.statSync(this.partialPath(id)).size;
    } catch {
      return 0;
    }
  }

  writeChunk(id: string, offset: number, bytes: Buffer): void {
    const p = this.partialPath(id);
    const cur = this.partialSize(id);
    if (offset !== cur) {
      // Out of order or a restarted transfer: restart from scratch at 0.
      if (offset !== 0) throw new Error('unexpected chunk offset');
      fs.writeFileSync(p, bytes);
      return;
    }
    fs.appendFileSync(p, bytes);
  }

  /** Verify a finished transfer and move it into the store. */
  finish(id: string): boolean {
    const p = this.partialPath(id);
    const data = fs.readFileSync(p);
    const hash = crypto.createHash('sha256').update(data).digest('hex');
    if (!id.startsWith(hash + '.')) {
      fs.rmSync(p, { force: true });
      return false;
    }
    fs.renameSync(p, this.pathOf(id));
    return true;
  }

  discardPartial(id: string) {
    fs.rmSync(this.partialPath(id), { force: true });
  }
}

/** Every blob id referenced by a record's data. */
export function blobRefs(data: any): string[] {
  if (!data || typeof data !== 'object') return [];
  const out: string[] = [];
  for (const k of ['blob', 'thumb', 'cover']) {
    const v = data[k];
    if (typeof v === 'string' && BlobStore.isId(v)) out.push(v);
  }
  return out;
}
