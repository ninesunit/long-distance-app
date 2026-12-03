import { describe, it, expect, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { DocStore } from './docstore';
import { BlobStore } from './blobs';
import { Link, tcpDialer } from './link';
import { Sync, acksChunks } from './sync';
import { HLC } from '../../shared/hlc';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ld-test-'));
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(fn: () => boolean, ms = 5000) {
  const start = Date.now();
  while (!fn()) {
    if (Date.now() - start > ms) throw new Error('timed out');
    await wait(20);
  }
}

describe('HLC', () => {
  it('is monotonic and observes remote stamps', () => {
    let t = 1000;
    const a = new HLC('a', () => t);
    const s1 = a.now();
    const s2 = a.now();
    expect(s2 > s1).toBe(true);
    const b = new HLC('b', () => 500); // b's wall clock is behind
    b.observe(s2);
    expect(b.now() > s2).toBe(true);
  });
});

describe('DocStore', () => {
  it('persists, merges last-writer-wins and survives a torn log line', () => {
    const dir = tmp();
    const s = new DocStore(dir, 'dev-a');
    s.put('notes', 'n1', { text: 'hi' });
    s.patch('notes', 'n1', { text: 'hello' });
    s.put('notes', 'n2', { text: 'bye' });
    s.del('notes', 'n2');
    fs.appendFileSync(path.join(dir, 'records.jsonl'), '{"col":"notes","id":"broken"');
    const s2 = new DocStore(dir, 'dev-a');
    expect(s2.get('notes', 'n1')?.data.text).toBe('hello');
    expect(s2.get('notes', 'n2')).toBeUndefined();
    expect(s2.list('notes').length).toBe(1);

    // remote older write loses, newer wins
    const old = { ...s2.get('notes', 'n1')!, hlc: HLC.format(1, 0, 'dev-b'), origin: 'dev-b', data: { text: 'old' } };
    expect(s2.applyRemote([old]).length).toBe(0);
    const newer = { ...old, hlc: HLC.format(Date.now() + 10000, 0, 'dev-b'), data: { text: 'new' } };
    expect(s2.applyRemote([newer]).length).toBe(1);
    expect(s2.get('notes', 'n1')?.data.text).toBe('new');
    s2.compact();
    expect(new DocStore(dir, 'dev-a').get('notes', 'n1')?.data.text).toBe('new');
  });
});

interface Node {
  store: DocStore;
  blobs: BlobStore;
  link: Link;
  sync: Sync;
}

const nodes: Node[] = [];
afterEach(async () => {
  for (const n of nodes.splice(0)) await n.link.stop();
});

async function makePair(opts: { secretB?: string; version?: string } = {}) {
  const couple = 'c-' + crypto.randomBytes(4).toString('hex');
  const secret = crypto.randomBytes(32).toString('hex');
  const mk = (dev: string, sec: string, partner: string | null): Node => {
    const dir = tmp();
    const store = new DocStore(path.join(dir, 'data'), dev);
    const blobs = new BlobStore(path.join(dir, 'blobs'));
    const link = new Link({ deviceId: dev, coupleId: couple, secret: sec, name: dev, partnerId: partner, version: opts.version });
    const sync = new Sync(link, store, blobs);
    const n = { store, blobs, link, sync };
    nodes.push(n);
    return n;
  };
  const a = mk('aaaa', secret, 'bbbb');
  const b = mk('bbbb', opts.secretB ?? secret, null);
  const pa = await a.link.listen(0);
  const pb = await b.link.listen(0);
  return { a, b, pa, pb };
}

describe('Link + Sync', () => {
  it('connects once even when both sides dial, and syncs both ways', async () => {
    const { a, b, pa, pb } = await makePair();
    a.store.put('notes', 'from-a', { text: 'a wrote this offline' });
    b.store.put('notes', 'from-b', { text: 'b wrote this offline' });
    a.link.setDialer(tcpDialer('127.0.0.1', pb));
    b.link.setDialer(tcpDialer('127.0.0.1', pa));
    await until(() => a.link.connected && b.link.connected);
    await until(() => !!a.store.get('notes', 'from-b') && !!b.store.get('notes', 'from-a'));
    await wait(300);
    expect(a.link.connected && b.link.connected).toBe(true);

    // live write while connected
    b.store.put('pet', 'main', { name: 'Mochi' });
    await until(() => a.store.get('pet', 'main')?.data.name === 'Mochi');

    // live messages
    const got: any[] = [];
    b.sync.on('live', (m) => got.push(m));
    a.sync.sendLive({ t: 'tap', by: 'aaaa', kind: 'think' });
    await until(() => got.length === 1);
  });

  it('transfers referenced files and verifies them', async () => {
    const { a, b, pb } = await makePair();
    const big = crypto.randomBytes(900 * 1024);
    const id = a.blobs.put(big, 'jpg');
    a.store.put('photos', 'p1', { blob: id, by: 'aaaa', at: 1, w: 1, h: 1 });
    a.link.setDialer(tcpDialer('127.0.0.1', pb));
    await until(() => b.blobs.has(id), 8000);
    expect(b.blobs.read(id).equals(big)).toBe(true);
  });

  it('paces big transfers with acks, so small messages still get through', async () => {
    const { a, b, pb } = await makePair({ version: '1.7.1' });
    const big = crypto.randomBytes(3 * 1024 * 1024 + 123);
    const id = a.blobs.put(big, 'mp4');
    a.store.put('gifts', 'g1', { kind: 'file', blob: id, name: 'x.mp4', from: 'aaaa', to: 'bbbb', at: 1 });
    const got: any[] = [];
    b.sync.on('live', (m) => got.push(m));
    a.link.setDialer(tcpDialer('127.0.0.1', pb));
    await until(() => a.link.connected);
    await wait(30);
    a.sync.sendLive({ t: 'tap', by: 'aaaa', kind: 'think' });
    await until(() => got.length === 1, 4000);
    await until(() => b.blobs.has(id), 15000);
    expect(b.blobs.read(id).equals(big)).toBe(true);
  });

  it('on a slow link a file transfer does not hold up small messages', async () => {
    // a proxy that lets ~300 KB/s through and buffers the rest, like the tailnet relay
    const net = await import('net');
    const RATE = 300 * 1024;
    const { a, b, pb } = await makePair({ version: '1.7.1' });
    const proxy = net.createServer((client) => {
      const up = net.connect(pb, '127.0.0.1');
      const q: Buffer[] = [];
      const tick = setInterval(() => {
        let budget = RATE / 100;
        while (budget > 0 && q.length) {
          const c = q[0];
          if (c.length <= budget) {
            up.write(c);
            budget -= c.length;
            q.shift();
          } else {
            up.write(c.subarray(0, budget));
            q[0] = c.subarray(budget);
            budget = 0;
          }
        }
      }, 10);
      client.on('data', (d) => q.push(Buffer.from(d)));
      up.on('data', (d) => client.write(d));
      const end = () => {
        clearInterval(tick);
        client.destroy();
        up.destroy();
      };
      client.on('close', end);
      up.on('close', end);
      client.on('error', end);
      up.on('error', end);
    });
    await new Promise<void>((r) => proxy.listen(0, '127.0.0.1', () => r()));
    const pp = (proxy.address() as any).port;
    try {
      const big = crypto.randomBytes(2 * 1024 * 1024);
      const id = a.blobs.put(big, 'mp4');
      const got: number[] = [];
      b.sync.on('live', () => got.push(Date.now()));
      a.link.setDialer(tcpDialer('127.0.0.1', pp));
      await until(() => a.link.connected && b.link.connected, 8000);
      a.store.put('gifts', 'g1', { kind: 'file', blob: id, name: 'x.mp4', from: 'aaaa', to: 'bbbb', at: 1 });
      await wait(1500);
      const t0 = Date.now();
      a.sync.sendLive({ t: 'tap', by: 'aaaa', kind: 'think' });
      await until(() => got.length === 1, 10000);
      const lag = got[0] - t0;
      expect(lag).toBeLessThan(1500);
      await until(() => b.blobs.has(id), 20000);
    } finally {
      proxy.close();
    }
  }, 30000);

  it('knows which partner versions ack chunks', () => {
    expect(acksChunks('1.7.1')).toBe(true);
    expect(acksChunks('1.8.0')).toBe(true);
    expect(acksChunks('2.0.0')).toBe(true);
    expect(acksChunks('1.7.0')).toBe(false);
    expect(acksChunks('1.6.9')).toBe(false);
    expect(acksChunks(undefined)).toBe(false);
  });

  it('rejects a partner with the wrong secret', async () => {
    const { a, b, pb } = await makePair({ secretB: crypto.randomBytes(32).toString('hex') });
    a.link.setDialer(tcpDialer('127.0.0.1', pb));
    await wait(1500);
    expect(a.link.connected).toBe(false);
    expect(b.link.connected).toBe(false);
  });

  it('accepts a restarted partner at once, even while the old connection still looks alive', async () => {
    const { a, b, pa, pb } = await makePair();
    a.link.setDialer(tcpDialer('127.0.0.1', pb));
    await until(() => a.link.connected && b.link.connected);
    // The partner's app restarts without the old socket closing (crash, sleep,
    // Wi-Fi drop). Before, the new connection was refused as a "duplicate"
    // until the dead one timed out several seconds later.
    const dir = tmp();
    const store2 = new DocStore(path.join(dir, 'data'), 'bbbb');
    const b2 = new Link({ deviceId: 'bbbb', coupleId: (a.link.config as any).coupleId, secret: (a.link.config as any).secret, name: 'bbbb', partnerId: 'aaaa' });
    const sync2 = new Sync(b2, store2, new BlobStore(path.join(dir, 'blobs')));
    nodes.push({ store: store2, blobs: new BlobStore(path.join(dir, 'blobs2')), link: b2, sync: sync2 });
    await b2.listen(0);
    const t0 = Date.now();
    b2.setDialer(tcpDialer('127.0.0.1', pa));
    await until(() => b2.connected, 3000);
    expect(Date.now() - t0).toBeLessThan(2500);
    a.store.put('notes', 'after-restart', { text: 'hi again' });
    await until(() => !!store2.get('notes', 'after-restart'));
    void b;
  });

  it('reconnects after the connection drops and catches up', async () => {
    const { a, b, pb } = await makePair();
    a.link.setDialer(tcpDialer('127.0.0.1', pb));
    await until(() => a.link.connected && b.link.connected);
    b.link.disconnect('test');
    await until(() => !a.link.connected || !b.link.connected);
    b.store.put('notes', 'while-down', { text: 'x' });
    await until(() => a.link.connected && b.link.connected, 8000);
    await until(() => !!a.store.get('notes', 'while-down'));
  });
});
