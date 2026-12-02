// Invite codes and Tailscale key handling.
//
// The host (whoever set up Tailscale once) creates an invite. It carries the
// couple's shared secret, how to reach the host, and a single-use Tailscale key
// for the partner's device. The partner pastes it and is connected: no account,
// no browser, no separate install.

import crypto from 'crypto';
import { LD_TAG } from './net';

export interface Invite {
  v: 1;
  c: string; // couple id
  s: string; // shared secret (hex)
  d: string; // host device id
  n: string; // host display name
  t: string[]; // ways to reach the host (tailnet dns/ip, or ip:port)
  k: string | null; // tailscale key for the joiner
  m: 'tailnet' | 'direct';
}

const PREFIX = 'LD1-';

export function encodeInvite(inv: Invite): string {
  return PREFIX + Buffer.from(JSON.stringify(inv), 'utf8').toString('base64url');
}

export function decodeInvite(code: string): Invite {
  const clean = code.trim().replace(/\s+/g, '');
  if (!clean.startsWith(PREFIX)) throw new Error('That does not look like a Long Distance invite code.');
  let inv: any;
  try {
    inv = JSON.parse(Buffer.from(clean.slice(PREFIX.length), 'base64url').toString('utf8'));
  } catch {
    throw new Error('The invite code is incomplete. Copy the whole code and try again.');
  }
  if (inv?.v !== 1 || !inv.c || !/^[0-9a-f]{64}$/.test(inv.s) || !inv.d || !Array.isArray(inv.t)) {
    throw new Error('The invite code is damaged. Ask for a new one.');
  }
  return inv as Invite;
}

export function newCoupleSecret() {
  return { id: crypto.randomBytes(8).toString('hex'), secret: crypto.randomBytes(32).toString('hex') };
}

export type KeyKind = 'oauth' | 'authkey' | 'invalid';

export function keyKind(key: string): KeyKind {
  const k = key.trim();
  if (/^tskey-client-[A-Za-z0-9]+-[A-Za-z0-9]+$/.test(k)) return 'oauth';
  if (/^tskey-auth-[A-Za-z0-9]+-[A-Za-z0-9]+$/.test(k)) return 'authkey';
  return 'invalid';
}

/**
 * With an OAuth client secret, ask Tailscale for a fresh single-use,
 * pre-approved, tagged key for the partner's device (valid 7 days).
 * Falls back to handing over the host's own key if the API call fails.
 */
export async function mintJoinKey(hostKey: string, fetchImpl: typeof fetch = fetch): Promise<string> {
  const kind = keyKind(hostKey);
  if (kind !== 'oauth') return hostKey;
  try {
    const clientId = hostKey.split('-')[2];
    const tok = await fetchImpl('https://api.tailscale.com/api/v2/oauth/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: clientId, client_secret: hostKey }).toString(),
    });
    if (!tok.ok) throw new Error(`token ${tok.status}`);
    const { access_token } = (await tok.json()) as any;
    const res = await fetchImpl('https://api.tailscale.com/api/v2/tailnet/-/keys', {
      method: 'POST',
      headers: { authorization: `Bearer ${access_token}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        capabilities: {
          devices: { create: { reusable: false, ephemeral: false, preauthorized: true, tags: [LD_TAG] } },
        },
        expirySeconds: 7 * 24 * 3600,
        description: 'Long Distance partner',
      }),
    });
    if (!res.ok) throw new Error(`keys ${res.status}`);
    const body = (await res.json()) as any;
    if (typeof body.key === 'string') return body.key;
    throw new Error('no key');
  } catch {
    return hostKey;
  }
}

/** The exact snippet the host pastes into the Tailscale access-control file. */
export const ACL_SNIPPET = `"tagOwners": {
  "${LD_TAG}": ["autogroup:admin"]
},`;
