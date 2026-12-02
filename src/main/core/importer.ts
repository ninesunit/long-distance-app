// One-time import of everything from the old Supabase-based version: pet name,
// outfit and stats, letters, photos, desktop stickers and the music library.
// Runs on one partner's computer; the data then syncs to the other.
// Safe to run more than once: records keep their old ids, so nothing doubles.

import { createClient } from '@supabase/supabase-js';
import type { Core } from './core';
import type { Note, PetData, Photo, Song, Toy, ToyKind } from '../../shared/types';

const EMOJI_TO_TOY: Record<string, ToyKind> = {
  '🍣': 'sushi',
  '🧁': 'cupcake',
  '🥛': 'milk',
  '🍦': 'cupcake',
  '🔥': 'campfire',
  '☁️': 'pillow',
  '🌻': 'flower',
  '🧶': 'yarn',
  '🦋': 'butterfly',
  '📦': 'box',
  '🥒': 'cucumber',
  '💦': 'splash',
};

const OLD_ACCESSORIES = new Set(['tophat', 'crown', 'beanie', 'wizard', 'bow', 'shades', 'glasses', 'scarf']);

function youtubeId(url: string): string | null {
  const m = /(?:youtu\.be\/|v=|embed\/|shorts\/)([A-Za-z0-9_-]{11})/.exec(url);
  return m ? m[1] : null;
}

export async function runImport(
  core: Core,
  creds: { url?: string; key?: string; email: string; password: string },
  progress: (p: { stage: string; done: number; total: number; error?: string; finished?: boolean }) => void
): Promise<{ ok: boolean; error?: string; counts?: Record<string, number> }> {
  const url = (creds.url || '').trim();
  const key = (creds.key || '').trim();
  if (!url || !key) return { ok: false, error: 'Missing the old project address or key.' };
  const counts: Record<string, number> = { letters: 0, photos: 0, stickers: 0, songs: 0 };
  try {
    progress({ stage: 'Signing in to the old version', done: 0, total: 1 });
    const sb = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: auth, error: authErr } = await sb.auth.signInWithPassword({ email: creds.email.trim(), password: creds.password });
    if (authErr || !auth.user) return { ok: false, error: authErr?.message ?? 'Could not sign in.' };
    const meOld = auth.user.id;

    const { data: prof } = await sb.from('profiles').select('id, display_name, partner_id').eq('id', meOld).maybeSingle();
    const partnerOld: string | null = (prof as any)?.partner_id ?? null;
    if (!partnerOld) return { ok: false, error: 'That account was not paired with a partner in the old version.' };
    const coupleKey = [meOld, partnerOld].sort().join('-');

    const me = core.deviceId;
    const partner = core.settings.data.couple?.partnerId ?? 'partner';
    const who = (oldId: string | null | undefined) => (oldId === meOld ? me : partner);
    const store = core.store;

    if (!core.settings.data.name && (prof as any)?.display_name) await core.setName((prof as any).display_name);

    // ---- pet ---------------------------------------------------------------------
    progress({ stage: 'Bringing over your cat', done: 0, total: 1 });
    const { data: pet } = await sb.from('pets').select('pet_name, accessory').eq('couple_key', coupleKey).maybeSingle();
    const { data: needs } = await sb.from('pet_needs').select('*').eq('couple_key', coupleKey).maybeSingle();
    const cur = store.get<PetData>('pet', 'main')?.data;
    const acc = (pet as any)?.accessory;
    store.put<PetData>('pet', 'main', {
      name: (pet as any)?.pet_name || cur?.name || 'Mochi',
      accessory: acc && OLD_ACCESSORIES.has(acc) ? acc : cur?.accessory ?? null,
      xp: Math.max(cur?.xp ?? 0, Number((needs as any)?.experience ?? 0)),
      born: cur?.born ?? Date.now(),
      needs: {
        fullness: Number((needs as any)?.fullness ?? 90),
        thirst: Number((needs as any)?.thirst ?? 90),
        energy: Number((needs as any)?.energy ?? 90),
        happiness: Number((needs as any)?.happiness ?? 90),
        at: Date.now(),
      },
    });

    // ---- letters -------------------------------------------------------------------
    progress({ stage: 'Copying letters', done: 0, total: 1 });
    const { data: notes } = await sb
      .from('notes')
      .select('id, sender_id, recipient_id, content, created_at, seen_at')
      .or(`sender_id.eq.${meOld},recipient_id.eq.${meOld}`)
      .order('created_at', { ascending: true });
    for (const n of (notes as any[]) ?? []) {
      const rec = store.importLocal('notes', `imp-${n.id}`, {
        text: String(n.content ?? ''),
        by: who(n.sender_id),
        at: Date.parse(n.created_at) || Date.now(),
        paper: 'cream',
        seenAt: n.seen_at ? Date.parse(n.seen_at) : Date.now(),
      } satisfies Note);
      if (rec) counts.letters++;
    }

    // ---- photos (paged: each row carries the image) ---------------------------------------
    const { count: photoCount } = await sb.from('photos').select('id', { count: 'exact', head: true }).eq('couple_key', coupleKey);
    const total = photoCount ?? 0;
    for (let off = 0; off < total; off += 10) {
      progress({ stage: 'Copying photos', done: off, total });
      const { data: rows } = await sb
        .from('photos')
        .select('id, data_url, created_by, created_at')
        .eq('couple_key', coupleKey)
        .order('created_at', { ascending: true })
        .range(off, off + 9);
      for (const p of (rows as any[]) ?? []) {
        if (store.get('photos', `imp-${p.id}`)) continue;
        const m = /^data:image\/(\w+);base64,(.+)$/.exec(String(p.data_url ?? ''));
        if (!m) continue;
        const ext = m[1] === 'jpeg' ? 'jpg' : m[1];
        const blob = core.blobs.put(Buffer.from(m[2], 'base64'), ext);
        store.importLocal('photos', `imp-${p.id}`, {
          blob,
          by: who(p.created_by),
          at: Date.parse(p.created_at) || Date.now(),
          w: 0,
          h: 0,
          frame: 'classic',
        } satisfies Photo);
        counts.photos++;
      }
    }

    // ---- stickers -> desktop toys ------------------------------------------------------
    progress({ stage: 'Placing your desktop stickers', done: 0, total: 1 });
    const { data: pins } = await sb.from('pins').select('*').eq('couple_key', coupleKey);
    for (const p of (pins as any[]) ?? []) {
      const kind = EMOJI_TO_TOY[p.emoji];
      if (!kind) continue;
      const rec = store.importLocal('toys', `imp-${p.id}`, {
        kind,
        x: Math.min(0.97, Math.max(0.03, Number(p.x) || 0.5)),
        y: 0,
        permanent: true,
        by: who(p.created_by),
        at: Date.parse(p.created_at) || Date.now(),
      } satisfies Toy);
      if (rec) counts.stickers++;
    }

    // ---- music ----------------------------------------------------------------------
    const { data: songs } = await sb.from('songs').select('*').eq('couple_key', coupleKey).order('created_at', { ascending: true });
    const list = (songs as any[]) ?? [];
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      progress({ stage: `Copying music (${s.title ?? 'song'})`, done: i, total: list.length });
      if (store.get('songs', `imp-${s.id}`)) continue;
      const base = { title: String(s.title ?? 'Untitled'), by: who(s.uploaded_by), at: Date.parse(s.created_at) || Date.now() };
      const yt = youtubeId(String(s.file_url ?? ''));
      if (yt) {
        store.importLocal('songs', `imp-${s.id}`, { ...base, youtube: yt } satisfies Song);
        counts.songs++;
        continue;
      }
      try {
        const res = await fetch(String(s.file_url));
        if (!res.ok) continue;
        const bytes = Buffer.from(await res.arrayBuffer());
        const ext = (String(s.file_url).split('?')[0].split('.').pop() || 'mp3').toLowerCase();
        const blob = core.blobs.put(bytes, ext);
        store.importLocal('songs', `imp-${s.id}`, { ...base, blob } satisfies Song);
        counts.songs++;
      } catch {
        // skip songs that can't be downloaded
      }
    }

    await sb.auth.signOut().catch(() => {});
    core.settings.update({ importedFrom: url });
    progress({ stage: 'Done', done: 1, total: 1, finished: true });
    return { ok: true, counts };
  } catch (e: any) {
    const msg = e?.message ?? String(e);
    progress({ stage: 'Failed', done: 0, total: 1, error: msg });
    return { ok: false, error: msg };
  }
}
