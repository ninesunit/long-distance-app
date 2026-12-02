// Device-local settings (never synced): identity, pairing secrets, network
// configuration and personal preferences. Written atomically.

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { DEFAULT_PREFS, type NetMode, type Prefs } from '../shared/types';

export interface CoupleConfig {
  id: string;
  secret: string; // hex, shared by both devices
  isHost: boolean;
  partnerId: string | null;
  partnerName: string | null;
  partnerTargets: string[]; // tailnet dns / ip, or "ip:port" in direct mode
  pairedAt: number;
}

export interface NetConfig {
  mode: NetMode;
  hostKey: string | null; // host: Tailscale OAuth client secret or reusable auth key
  joinKey: string | null; // joiner: key from the invite
  listenPort: number; // direct mode / sidecar forward target
}

export interface Settings {
  deviceId: string;
  name: string;
  createdAt: number;
  couple: CoupleConfig | null;
  net: NetConfig;
  prefs: Prefs;
  onboarded: boolean;
  importedFrom?: string | null;
}

export class SettingsStore {
  private file: string;
  data: Settings;

  constructor(dir: string) {
    fs.mkdirSync(dir, { recursive: true });
    this.file = path.join(dir, 'settings.json');
    this.data = this.load();
  }

  private load(): Settings {
    let raw: Partial<Settings> = {};
    try {
      raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    } catch {
      try {
        raw = JSON.parse(fs.readFileSync(this.file + '.bak', 'utf8'));
      } catch {
        raw = {};
      }
    }
    const s: Settings = {
      deviceId: raw.deviceId || crypto.randomBytes(8).toString('hex'),
      name: raw.name || '',
      createdAt: raw.createdAt || Date.now(),
      couple: raw.couple ?? null,
      net: { mode: 'tailnet', hostKey: null, joinKey: null, listenPort: 47800, ...(raw.net ?? {}) },
      prefs: { ...DEFAULT_PREFS, ...(raw.prefs ?? {}), dock: { ...DEFAULT_PREFS.dock, ...(raw.prefs?.dock ?? {}) } },
      onboarded: !!raw.onboarded,
      importedFrom: raw.importedFrom ?? null,
    };
    if (!raw.deviceId) this.write(s);
    return s;
  }

  private write(s: Settings) {
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(s, null, 2));
    if (fs.existsSync(this.file)) fs.copyFileSync(this.file, this.file + '.bak');
    fs.renameSync(tmp, this.file);
  }

  save() {
    this.write(this.data);
  }

  update(patch: Partial<Settings>) {
    this.data = { ...this.data, ...patch };
    this.save();
  }
}
