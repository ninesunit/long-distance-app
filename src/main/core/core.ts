// Core: owns the local data, the connection to the partner, and pairing.
// Windows talk to it through IPC (see ../ipc.ts).

import { EventEmitter } from 'events';
import os from 'os';
import path from 'path';
import { DocStore, type StoreChange } from './docstore';
import { BlobStore } from './blobs';
import { Link, proxyDialer, tcpDialer, type Dialer } from './link';
import { Sync } from './sync';
import { Sidecar, LINK_PORT } from './net';
import { decodeInvite, encodeInvite, keyKind, mintJoinKey, newCoupleSecret } from './pairing';
import type { SettingsStore } from '../settings';
import type { Identity, NetStatus, PetData, Person } from '../../shared/types';

export const APP_VERSION = '1.10.1';

export class Core extends EventEmitter {
  readonly store: DocStore;
  readonly blobs: BlobStore;
  link: Link | null = null;
  sync: Sync | null = null;
  readonly sidecar: Sidecar;
  private lastSeen = 0;
  private targetIdx = 0;

  constructor(private dataDir: string, readonly settings: SettingsStore, sidecarBin: string | null) {
    super();
    const s = settings.data;
    this.store = new DocStore(path.join(dataDir, 'data'), s.deviceId);
    this.blobs = new BlobStore(path.join(dataDir, 'blobs'));
    this.store.on('change', (c: StoreChange) => this.emit('change', c.rec));
    this.sidecar = new Sidecar(sidecarBin, () => ({
      dir: path.join(dataDir, 'tailnet'),
      hostname: this.hostname,
      key: this.settings.data.couple?.isHost === false ? this.settings.data.net.joinKey : this.settings.data.net.hostKey,
      forwardPort: this.forwardPort,
    }));
    this.sidecar.on('state', () => this.emitStatus());
    this.sidecar.on('up', () => {
      this.link?.updateConfig({ host: this.ownTargets()[0] });
      this.link?.kick();
    });
    this.sidecar.on('proxy', () => this.link?.kick());
  }

  private forwardPort = 0;

  get hostname() {
    return `ld-${this.settings.data.deviceId.slice(0, 10)}`;
  }

  get deviceId() {
    return this.settings.data.deviceId;
  }

  identity(): Identity {
    const s = this.settings.data;
    return {
      deviceId: s.deviceId,
      name: s.name,
      partnerId: s.couple?.partnerId ?? null,
      partnerName: this.partnerName(),
      isHost: !!s.couple?.isHost,
    };
  }

  partnerName(): string | null {
    const c = this.settings.data.couple;
    if (!c?.partnerId) return c?.partnerName ?? null;
    return this.store.get<Person>('people', c.partnerId)?.data.name || c.partnerName;
  }

  // ---------------------------------------------------------------------------
  // lifecycle
  // ---------------------------------------------------------------------------

  async start() {
    this.ensureOwnRecords();
    await this.startNetworking();
  }

  private ensureOwnRecords() {
    const s = this.settings.data;
    if (s.name) {
      const me = this.store.get<Person>('people', s.deviceId);
      if (!me) this.store.put<Person>('people', s.deviceId, { name: s.name, status: 'free', statusAt: Date.now() });
      else if (me.data.name !== s.name) this.store.patch<Person>('people', s.deviceId, { name: s.name });
    }
    if (!this.store.get<PetData>('pet', 'main') && s.couple) {
      // defaults only: patch() gives them the lowest stamps, so if the
      // partner already has a cat, theirs wins as soon as it syncs
      this.store.patch<PetData>('pet', 'main', {}, {
        name: 'Mochi',
        accessory: null,
        xp: 0,
        born: Date.now(),
        needs: { fullness: 90, thirst: 90, energy: 90, happiness: 90, at: Date.now() },
      });
    }
  }

  private async startNetworking() {
    const s = this.settings.data;
    if (this.link) {
      await this.link.stop();
      this.link = null;
      this.sync?.removeAllListeners();
      this.sync = null;
    }
    if (!s.couple) {
      // Host setting up: bring Tailscale up early so the invite is instant.
      if (s.net.mode === 'tailnet' && s.net.hostKey) this.sidecar.start();
      this.emitStatus();
      return;
    }
    const link = new Link({
      deviceId: s.deviceId,
      coupleId: s.couple.id,
      secret: s.couple.secret,
      name: s.name,
      host: this.ownTargets()[0],
      version: APP_VERSION,
      partnerId: s.couple.partnerId,
    });
    this.link = link;
    if (s.net.mode === 'direct') {
      this.forwardPort = await link.listen(s.net.listenPort, '0.0.0.0').catch(() => link.listen(0, '0.0.0.0'));
    } else {
      this.forwardPort = await link.listen(0, '127.0.0.1');
      // (Re)start so inbound tailnet connections forward to the new port.
      if (this.sidecar.running) this.sidecar.restart();
      else this.sidecar.start();
    }
    const sync = new Sync(link, this.store, this.blobs);
    this.sync = sync;
    sync.on('live', (m) => this.emit('live', m));
    sync.on('live-bin', (kind, bytes, meta) => this.emit('live-bin', kind, bytes, meta));
    sync.on('blob', (id) => this.emit('blob', id));
    sync.on('status', () => this.emitStatus());
    sync.on('synced', () => this.emit('synced'));
    link.on('state', () => this.emitStatus());
    link.on('up', (peer) => this.onPeerUp(peer));
    link.on('down', () => {
      this.lastSeen = Date.now();
      this.emitStatus();
      this.emit('partner', false);
    });
    link.setDialer(this.makeDialer());
    this.emitStatus();
  }

  private makeDialer(): Dialer | null {
    const s = this.settings.data;
    const targets = () => this.settings.data.couple?.partnerTargets ?? [];
    if (!s.couple) return null;
    if (s.net.mode === 'direct') {
      return async () => {
        const t = targets();
        if (!t.length) return null;
        const addr = t[this.targetIdx++ % t.length];
        const i = addr.lastIndexOf(':');
        return tcpDialer(addr.slice(0, i), Number(addr.slice(i + 1)))();
      };
    }
    return proxyDialer(
      () => this.sidecar.dialProxy,
      () => {
        const t = targets();
        if (!t.length || this.sidecar.st.state !== 'running') return null;
        return `${t[this.targetIdx++ % t.length]}:${LINK_PORT}`;
      }
    );
  }

  private ownTargets(): string[] {
    const s = this.settings.data;
    if (s.net.mode === 'direct') {
      const ips: string[] = [];
      for (const list of Object.values(os.networkInterfaces())) {
        for (const a of list ?? []) if (a.family === 'IPv4' && !a.internal) ips.push(`${a.address}:${this.forwardPort || s.net.listenPort}`);
      }
      ips.push(`127.0.0.1:${this.forwardPort || s.net.listenPort}`);
      return ips;
    }
    const st = this.sidecar.st;
    return [st.ip, st.dns].filter(Boolean) as string[];
  }

  private onPeerUp(peer: { device: string; host?: string; name?: string; remote?: string }) {
    const c = this.settings.data.couple;
    if (!c) return;
    let changed = false;
    if (!c.partnerId) {
      c.partnerId = peer.device;
      changed = true;
      this.link?.updateConfig({ partnerId: peer.device });
    }
    if (peer.name && peer.name !== c.partnerName) {
      c.partnerName = peer.name;
      changed = true;
    }
    // Remember how to reach them for next time.
    let target: string | null = null;
    if (this.settings.data.net.mode === 'direct') {
      const port = peer.host?.split(':').pop();
      if (peer.remote && port) target = `${peer.remote}:${port}`;
    } else if (peer.host) target = peer.host;
    if (target && !c.partnerTargets.includes(target)) {
      c.partnerTargets = [target, ...c.partnerTargets].slice(0, 4);
      changed = true;
    }
    if (changed) this.settings.save();
    this.ensureOwnRecords();
    this.emit('partner', true);
    this.emitStatus();
  }

  // ---------------------------------------------------------------------------
  // pairing
  // ---------------------------------------------------------------------------

  async setName(name: string) {
    this.settings.update({ name: name.trim().slice(0, 32) });
    this.link?.updateConfig({ name: this.settings.data.name });
    this.ensureOwnRecords();
    this.emit('identity');
  }

  async setHostKey(key: string): Promise<{ ok: boolean; error?: string }> {
    const k = key.trim();
    if (keyKind(k) === 'invalid') {
      return { ok: false, error: 'That key does not look right. It should start with tskey-client- or tskey-auth-.' };
    }
    this.settings.data.net = { ...this.settings.data.net, mode: 'tailnet', hostKey: k };
    this.settings.save();
    this.sidecar.restart();
    return { ok: true };
  }

  async setMode(mode: 'tailnet' | 'direct') {
    this.settings.data.net.mode = mode;
    this.settings.save();
    if (mode === 'direct') this.sidecar.stop();
    await this.startNetworking();
  }

  /** Host side: make (or re-issue) an invite code for the partner. */
  async createInvite(): Promise<{ code?: string; error?: string }> {
    const s = this.settings.data;
    if (!s.couple) {
      const { id, secret } = newCoupleSecret();
      s.couple = { id, secret, isHost: true, partnerId: null, partnerName: null, partnerTargets: [], pairedAt: Date.now() };
      this.settings.save();
      await this.startNetworking();
      this.ensureOwnRecords();
    }
    let joinKey: string | null = null;
    if (s.net.mode === 'tailnet') {
      if (!s.net.hostKey) return { error: 'Connect your Tailscale key first.' };
      const ok = await this.waitFor(() => this.sidecar.st.state === 'running', 60000);
      if (!ok) return { error: this.sidecar.st.error || 'Still connecting to Tailscale. Try again in a moment.' };
      joinKey = await mintJoinKey(s.net.hostKey);
    }
    const code = encodeInvite({
      v: 1,
      c: s.couple!.id,
      s: s.couple!.secret,
      d: s.deviceId,
      n: s.name,
      t: this.ownTargets(),
      k: joinKey,
      m: s.net.mode,
    });
    return { code };
  }

  /** Partner side: paste the code, done. */
  async acceptInvite(code: string): Promise<{ ok: boolean; error?: string }> {
    try {
      const inv = decodeInvite(code);
      if (inv.d === this.deviceId) return { ok: false, error: 'That invite was made on this computer. Open it on your partnerâ€™s computer.' };
      const s = this.settings.data;
      s.couple = {
        id: inv.c,
        secret: inv.s,
        isHost: false,
        partnerId: inv.d,
        partnerName: inv.n,
        partnerTargets: inv.t,
        pairedAt: Date.now(),
      };
      s.net = { ...s.net, mode: inv.m, joinKey: inv.k };
      this.settings.save();
      if (inv.m === 'tailnet') this.sidecar.restart();
      await this.startNetworking();
      this.ensureOwnRecords();
      this.emit('identity');
      return { ok: true };
    } catch (e: any) {
      return { ok: false, error: e?.message ?? String(e) };
    }
  }

  async unpair() {
    this.settings.data.couple = null;
    this.settings.save();
    await this.startNetworking();
    this.emit('identity');
  }

  private waitFor(fn: () => boolean, ms: number): Promise<boolean> {
    return new Promise((resolve) => {
      if (fn()) return resolve(true);
      const start = Date.now();
      const t = setInterval(() => {
        if (fn()) {
          clearInterval(t);
          resolve(true);
        } else if (Date.now() - start > ms) {
          clearInterval(t);
          resolve(false);
        }
      }, 250);
    });
  }

  // ---------------------------------------------------------------------------
  // status
  // ---------------------------------------------------------------------------

  status(): NetStatus {
    const s = this.settings.data;
    const sc = this.sidecar.st;
    const pid = s.couple?.partnerId;
    const partnerHost = s.couple?.partnerTargets.find((t) => t.startsWith('ld-'))?.split('.')[0];
    const peer = sc.peers.find((p) => (partnerHost ? p.name === partnerHost : false));
    return {
      mode: s.net.mode,
      paired: !!s.couple,
      tailnet: {
        state: s.net.mode === 'direct' ? 'off' : sc.state,
        ip: sc.ip,
        dns: sc.dns,
        error: sc.error,
        partnerOnline: peer?.online,
        partnerDirect: peer?.direct,
      },
      link: this.link?.state ?? 'idle',
      rtt: this.link?.rtt,
      partnerName: this.partnerName() ?? undefined,
      partnerId: pid ?? undefined,
      lastSeen: this.link?.connected ? Date.now() : this.lastSeen || undefined,
      syncing: this.sync?.syncing,
      pendingBlobs: this.sync?.pendingBlobs,
    };
  }

  private statusTimer: NodeJS.Timeout | null = null;
  private emitStatus() {
    if (this.statusTimer) return;
    this.statusTimer = setTimeout(() => {
      this.statusTimer = null;
      this.emit('status', this.status());
    }, 50);
  }

  get connected() {
    return !!this.link?.connected;
  }

  sendLive(m: any) {
    return this.sync?.sendLive(m) ?? false;
  }

  sendLiveBin(kind: string, bytes: Buffer | Uint8Array, meta?: any) {
    return this.sync?.sendLiveBin(kind, bytes, meta) ?? false;
  }

  async stop() {
    this.sidecar.stop();
    await this.link?.stop();
  }
}
