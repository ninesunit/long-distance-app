// The direct connection between the two computers.
//
// Transport is plain TCP (inside Tailscale's encrypted WireGuard tunnel, or on a
// LAN in "direct" mode). On top of it:
//   * length-prefixed frames carrying either JSON or JSON+binary
//   * a mutual challenge/response handshake proving both sides hold the
//     couple's shared secret (strangers can't connect even if they find the port)
//   * heartbeats so a dead connection is noticed within a few seconds
//   * automatic redial with backoff, and a deterministic rule that keeps exactly
//     one connection when both sides dial each other at the same time

import net from 'net';
import crypto from 'crypto';
import { EventEmitter } from 'events';

const KIND_JSON = 1;
const KIND_BIN = 2;
const MAX_FRAME = 16 * 1024 * 1024;
const PING_MS = 2000;
const DEAD_MS = 6000;

export interface PeerHello {
  v: number;
  app: 'ld';
  device: string;
  couple: string;
  nonce: string;
  host?: string;
  name?: string;
  version?: string;
  boot?: string; // random per app start: a new value means the partner restarted
}

export interface LinkConfig {
  deviceId: string;
  coupleId: string;
  secret: string; // hex
  name: string;
  host?: string; // our tailnet hostname, told to the partner
  version?: string;
  partnerId: string | null; // null while waiting for the first pairing handshake
  boot?: string;
}

export type Dialer = () => Promise<net.Socket | null>;

class Session extends EventEmitter {
  private buf: Buffer = Buffer.alloc(0);
  private nonce = crypto.randomBytes(16).toString('hex');
  hello: PeerHello | null = null;
  ready = false;
  lastRx = Date.now();
  private pinger: NodeJS.Timeout | null = null;
  rtt = 0;
  closed = false;

  constructor(readonly sock: net.Socket, readonly outbound: boolean, private cfg: () => LinkConfig) {
    super();
    sock.setNoDelay(true);
    sock.setKeepAlive(true, 5000);
    sock.on('data', (d) => this.onData(d));
    sock.on('close', () => this.close('socket closed'));
    sock.on('error', () => this.close('socket error'));
    sock.on('drain', () => this.emit('drain'));
    sock.resume();
    const c = cfg();
    this.sendJson({
      t: 'hello',
      v: 1,
      app: 'ld',
      device: c.deviceId,
      couple: c.coupleId,
      nonce: this.nonce,
      host: c.host,
      name: c.name,
      version: c.version,
      boot: c.boot,
    });
    // Handshake must complete promptly.
    setTimeout(() => {
      if (!this.ready) this.close('handshake timeout');
    }, 10000);
  }

  get initiator(): string {
    const me = this.cfg().deviceId;
    return this.outbound ? me : this.hello?.device ?? '';
  }

  private mac(nonce: string, device: string) {
    return crypto
      .createHmac('sha256', Buffer.from(this.cfg().secret, 'hex'))
      .update(`ld-auth|${nonce}|${device}`)
      .digest('hex');
  }

  private onData(d: Buffer) {
    this.lastRx = Date.now();
    this.buf = this.buf.length ? Buffer.concat([this.buf, d]) : d;
    while (this.buf.length >= 5) {
      const len = this.buf.readUInt32BE(0);
      if (len > MAX_FRAME || len < 1) return this.close('bad frame');
      if (this.buf.length < 4 + len) break;
      const kind = this.buf[4];
      const body = this.buf.subarray(5, 4 + len);
      this.buf = this.buf.subarray(4 + len);
      try {
        if (kind === KIND_JSON) this.onJson(JSON.parse(body.toString('utf8')));
        else if (kind === KIND_BIN) {
          const hl = body.readUInt32BE(0);
          const header = JSON.parse(body.subarray(4, 4 + hl).toString('utf8'));
          const bytes = Buffer.from(body.subarray(4 + hl));
          if (this.ready) this.emit('bin', header, bytes);
        }
      } catch (e) {
        this.close('bad message');
        return;
      }
      if (this.closed) return;
    }
  }

  private onJson(m: any) {
    if (m.t === 'hello') {
      const c = this.cfg();
      if (m.app !== 'ld' || m.couple !== c.coupleId || typeof m.nonce !== 'string' || !m.device) {
        return this.close('not our partner');
      }
      if (m.device === c.deviceId) return this.close('connected to self');
      if (c.partnerId && m.device !== c.partnerId) return this.close('unknown device');
      this.hello = m;
      this.sendJson({ t: 'auth', mac: this.mac(m.nonce, c.deviceId) });
      return;
    }
    if (m.t === 'auth') {
      if (!this.hello) return this.close('auth before hello');
      const expect = this.mac(this.nonce, this.hello.device);
      const ok =
        typeof m.mac === 'string' &&
        m.mac.length === expect.length &&
        crypto.timingSafeEqual(Buffer.from(m.mac), Buffer.from(expect));
      if (!ok) return this.close('bad secret');
      this.ready = true;
      this.pinger = setInterval(() => {
        if (Date.now() - this.lastRx > DEAD_MS) return this.close('timeout');
        this.sendJson({ t: 'ping', a: Date.now() });
      }, PING_MS);
      this.emit('ready');
      return;
    }
    if (!this.ready) return;
    if (m.t === 'ping') return this.sendJson({ t: 'pong', a: m.a });
    if (m.t === 'pong') {
      this.rtt = Math.max(0, Date.now() - m.a);
      return;
    }
    this.emit('json', m);
  }

  sendJson(obj: any): boolean {
    if (this.closed) return false;
    const body = Buffer.from(JSON.stringify(obj), 'utf8');
    const head = Buffer.alloc(5);
    head.writeUInt32BE(body.length + 1, 0);
    head[4] = KIND_JSON;
    return this.sock.write(Buffer.concat([head, body]));
  }

  sendBin(header: any, bytes: Buffer | Uint8Array): boolean {
    if (this.closed) return false;
    const h = Buffer.from(JSON.stringify(header), 'utf8');
    const head = Buffer.alloc(9);
    head.writeUInt32BE(1 + 4 + h.length + bytes.length, 0);
    head[4] = KIND_BIN;
    head.writeUInt32BE(h.length, 5);
    return this.sock.write(Buffer.concat([head, h, Buffer.from(bytes)]));
  }

  get backlog(): number {
    return this.sock.writableLength;
  }

  close(reason: string) {
    if (this.closed) return;
    this.closed = true;
    if (this.pinger) clearInterval(this.pinger);
    this.sock.destroy();
    this.emit('close', reason);
  }
}

export interface PeerInfo {
  device: string;
  host?: string;
  name?: string;
  version?: string;
  remote?: string; // remote IP of the socket
}

/**
 * Events: 'up' (PeerInfo), 'down' (reason), 'json' (msg), 'bin' (header, bytes),
 * 'drain', 'state' ('idle' | 'connecting' | 'connected').
 */
export class Link extends EventEmitter {
  private server: net.Server | null = null;
  private session: Session | null = null;
  private pending = new Set<Session>();
  private dialer: Dialer | null = null;
  private dialTimer: NodeJS.Timeout | null = null;
  private backoff = 1000;
  private dialing = false;
  private stopped = false;
  state: 'idle' | 'connecting' | 'connected' = 'idle';
  lastError = '';

  constructor(private cfg: LinkConfig) {
    super();
    if (!this.cfg.boot) this.cfg.boot = crypto.randomBytes(6).toString('hex');
  }

  updateConfig(patch: Partial<LinkConfig>) {
    this.cfg = { ...this.cfg, ...patch };
  }

  get config(): LinkConfig {
    return this.cfg;
  }

  get connected(): boolean {
    return !!this.session?.ready;
  }

  get rtt(): number {
    return this.session?.rtt ?? 0;
  }

  get backlog(): number {
    return this.session?.backlog ?? 0;
  }

  get peer(): PeerInfo | null {
    const h = this.session?.hello;
    const remote = this.session?.sock.remoteAddress?.replace(/^::ffff:/, '');
    return h ? { device: h.device, host: h.host, name: h.name, version: h.version, remote } : null;
  }

  /** Accept partner connections on host:port (port 0 = random). Returns the port. */
  listen(port: number, host = '127.0.0.1'): Promise<number> {
    return new Promise((resolve, reject) => {
      const srv = net.createServer((sock) => this.adopt(sock, false));
      srv.on('error', reject);
      srv.listen(port, host, () => {
        this.server = srv;
        resolve((srv.address() as net.AddressInfo).port);
      });
    });
  }

  /** Start (or restart) dialling the partner with the given strategy. */
  setDialer(d: Dialer | null) {
    this.dialer = d;
    this.backoff = 1000;
    this.scheduleDial(50);
  }

  kick() {
    this.backoff = 1000;
    this.scheduleDial(50);
  }

  private setState(s: Link['state']) {
    if (this.state === s) return;
    this.state = s;
    this.emit('state', s);
  }

  private scheduleDial(ms: number) {
    if (this.stopped) return;
    if (this.dialTimer) clearTimeout(this.dialTimer);
    this.dialTimer = setTimeout(() => this.dialOnce(), ms);
  }

  private async dialOnce() {
    this.dialTimer = null;
    if (this.stopped || !this.dialer || this.connected || this.dialing) {
      if (!this.connected && this.dialer && !this.stopped) this.scheduleDial(this.backoff);
      return;
    }
    this.dialing = true;
    if (this.state === 'idle') this.setState('connecting');
    try {
      const sock = await this.dialer();
      if (sock && !this.connected) this.adopt(sock, true);
      else if (sock) sock.destroy();
    } catch (e: any) {
      this.lastError = e?.message ?? String(e);
    } finally {
      this.dialing = false;
    }
    if (!this.connected) {
      this.backoff = Math.min(this.backoff * 1.6, 12000);
      this.scheduleDial(this.backoff);
    }
  }

  private adopt(sock: net.Socket, outbound: boolean) {
    const s = new Session(sock, outbound, () => this.cfg);
    this.pending.add(s);
    s.on('ready', () => this.onReady(s));
    s.on('close', (reason: string) => {
      this.pending.delete(s);
      this.lastError = reason;
      if (this.session === s) {
        this.session = null;
        this.setState(this.dialer ? 'connecting' : 'idle');
        this.emit('down', reason);
        this.backoff = 600;
        this.scheduleDial(150);
      }
    });
  }

  private onReady(s: Session) {
    this.pending.delete(s);
    const cur = this.session;
    if (cur && cur.ready && !cur.closed) {
      // Two live connections (both sides dialled). Keep the one started by the
      // lower device id; if the same side started both, the newer one wins.
      // If the partner restarted (new boot id) or the old connection has gone
      // quiet, the old one is dead: always take the new one straight away.
      const restarted = !!s.hello?.boot && s.hello.boot !== cur.hello?.boot;
      const stale = Date.now() - cur.lastRx > PING_MS * 1.6;
      const keepNew = restarted || stale || s.initiator === cur.initiator || s.initiator < cur.initiator;
      if (!keepNew) {
        s.close('duplicate');
        return;
      }
      this.session = null;
      cur.removeAllListeners('close');
      cur.close('replaced');
    }
    this.session = s;
    s.on('json', (m) => this.emit('json', m));
    s.on('bin', (h, b) => this.emit('bin', h, b));
    s.on('drain', () => this.emit('drain'));
    this.backoff = 1000;
    this.setState('connected');
    this.emit('up', this.peer!);
  }

  send(obj: any): boolean {
    if (!this.session?.ready) return false;
    return this.session.sendJson(obj);
  }

  sendBin(header: any, bytes: Buffer | Uint8Array): boolean {
    if (!this.session?.ready) return false;
    return this.session.sendBin(header, bytes);
  }

  disconnect(reason = 'local') {
    this.session?.close(reason);
  }

  async stop() {
    this.stopped = true;
    if (this.dialTimer) clearTimeout(this.dialTimer);
    this.session?.close('stopped');
    for (const p of this.pending) p.close('stopped');
    await new Promise<void>((r) => (this.server ? this.server.close(() => r()) : r()));
    this.server = null;
  }
}

/** Dial a plain TCP address. */
export function tcpDialer(host: string, port: number, timeoutMs = 5000): Dialer {
  return () =>
    new Promise((resolve) => {
      const s = net.connect({ host, port });
      const t = setTimeout(() => {
        s.destroy();
        resolve(null);
      }, timeoutMs);
      s.once('connect', () => {
        clearTimeout(t);
        resolve(s);
      });
      s.once('error', () => {
        clearTimeout(t);
        resolve(null);
      });
    });
}

/** Dial through the sidecar's local proxy, which tunnels to a tailnet host. */
export function proxyDialer(proxy: () => { host: string; port: number } | null, target: () => string | null): Dialer {
  return () =>
    new Promise((resolve) => {
      const p = proxy();
      const tgt = target();
      if (!p || !tgt) return resolve(null);
      const s = net.connect({ host: p.host, port: p.port });
      let buf = '';
      const t = setTimeout(() => {
        s.destroy();
        resolve(null);
      }, 25000);
      const onData = (d: Buffer) => {
        buf += d.toString('latin1');
        const nl = buf.indexOf('\n');
        if (nl < 0) return;
        s.off('data', onData);
        clearTimeout(t);
        const line = buf.slice(0, nl);
        const rest = Buffer.from(buf.slice(nl + 1), 'latin1');
        if (line.startsWith('OK')) {
          s.pause();
          if (rest.length) s.unshift(rest);
          resolve(s);
        } else {
          s.destroy();
          resolve(null);
        }
      };
      s.on('data', onData);
      s.once('connect', () => s.write(tgt + '\n'));
      s.once('error', () => {
        clearTimeout(t);
        resolve(null);
      });
    });
}
