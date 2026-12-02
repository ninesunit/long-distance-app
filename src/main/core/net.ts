// Runs and supervises the ld-net sidecar (embedded Tailscale node).

import { spawn, type ChildProcess } from 'child_process';
import { EventEmitter } from 'events';
import fs from 'fs';
import path from 'path';
import readline from 'readline';

export const LD_TAG = 'tag:longdistance';
export const LINK_PORT = 47800;

export interface SidecarState {
  state: string; // starting | needslogin | running | stopped | error | off | needs-key
  ip?: string;
  dns?: string;
  error?: string;
  loginUrl?: string;
  peers: { name: string; online: boolean; direct: boolean }[];
}

export function sidecarBinary(resourcesPath: string, appRoot: string): string | null {
  const exe = process.platform === 'win32' ? 'ld-net.exe' : 'ld-net';
  const candidates = [
    path.join(resourcesPath, 'bin', exe),
    path.join(appRoot, 'resources', 'bin', exe),
    path.join(appRoot, 'sidecar', exe),
  ];
  return candidates.find((p) => fs.existsSync(p)) ?? null;
}

export class Sidecar extends EventEmitter {
  private proc: ChildProcess | null = null;
  private restartTimer: NodeJS.Timeout | null = null;
  private restarts = 0;
  private wanted = false;
  dialProxy: { host: string; port: number } | null = null;
  st: SidecarState = { state: 'off', peers: [] };

  constructor(
    private bin: string | null,
    private opts: () => { dir: string; hostname: string; key: string | null; forwardPort: number }
  ) {
    super();
  }

  get running() {
    return !!this.proc;
  }

  private set(patch: Partial<SidecarState>) {
    this.st = { ...this.st, ...patch };
    this.emit('state', this.st);
  }

  start() {
    this.wanted = true;
    if (this.proc) return;
    if (!this.bin) {
      this.set({ state: 'error', error: 'Network component missing from this install.' });
      return;
    }
    const o = this.opts();
    fs.mkdirSync(o.dir, { recursive: true });
    const hasState = fs.existsSync(path.join(o.dir, 'tailscaled.state'));
    if (!o.key && !hasState) {
      this.set({ state: 'needs-key' });
      return;
    }
    const args = [
      '--dir', o.dir,
      '--hostname', o.hostname,
      '--listen', String(LINK_PORT),
      '--forward', `127.0.0.1:${o.forwardPort}`,
      '--dial', '127.0.0.1:0',
    ];
    let key = o.key ?? '';
    if (key.startsWith('tskey-client-')) {
      args.push('--tags', LD_TAG);
      // OAuth-minted devices default to ephemeral (deleted when offline) and
      // unapproved. We want a permanent, pre-approved device.
      if (!key.includes('?')) key += '?ephemeral=false&preauthorized=true';
    }
    const env = { ...process.env, LD_TS_AUTHKEY: key };
    this.set({ state: 'starting', error: undefined });
    const p = spawn(this.bin, args, { env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    this.proc = p;
    const rl = readline.createInterface({ input: p.stdout! });
    rl.on('line', (line) => this.onLine(line));
    // stderr is tsnet's verbose log; keep only the tail for diagnostics.
    let tail = '';
    p.stderr!.on('data', (d) => {
      tail = (tail + d.toString()).slice(-4000);
    });
    p.on('exit', (code) => {
      this.proc = null;
      this.dialProxy = null;
      if (!this.wanted) {
        this.set({ state: 'off' });
        return;
      }
      const lastErr = this.st.error;
      this.set({ state: 'error', error: lastErr || `network stopped (code ${code})` });
      this.emit('log', tail);
      const delay = Math.min(30000, 1000 * 2 ** Math.min(this.restarts++, 5));
      this.restartTimer = setTimeout(() => this.start(), delay);
    });
  }

  private onLine(line: string) {
    let m: any;
    try {
      m = JSON.parse(line);
    } catch {
      return;
    }
    switch (m.type) {
      case 'state':
        this.set({ state: m.state === 'running' && !this.st.ip ? 'starting' : m.state });
        break;
      case 'dialproxy': {
        const [host, port] = String(m.addr).split(':');
        this.dialProxy = { host, port: Number(port) };
        this.emit('proxy');
        break;
      }
      case 'up':
        this.restarts = 0;
        this.set({ state: 'running', ip: m.ip, dns: m.dns, error: undefined });
        this.emit('up');
        break;
      case 'login':
        // We always join with a key, so being asked to log in means the key was refused.
        this.set({
          loginUrl: m.url,
          state: 'needslogin',
          error: this.opts().key
            ? 'Tailscale did not accept this key. Check that it was copied completely, has not expired, and (for OAuth) has the Auth Keys write scope and tag:longdistance.'
            : 'This computer needs a Tailscale key.',
        });
        break;
      case 'peers':
        this.set({ peers: m.peers ?? [] });
        break;
      case 'error':
      case 'fatal':
        this.set({ error: m.error });
        break;
    }
  }

  stop() {
    this.wanted = false;
    if (this.restartTimer) clearTimeout(this.restartTimer);
    const p = this.proc;
    if (p) {
      try {
        p.stdin?.end();
      } catch {}
      setTimeout(() => p.kill(), 1500);
    }
  }

  restart() {
    this.stop();
    setTimeout(() => this.start(), 1800);
  }
}
