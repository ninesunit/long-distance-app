// Small helpers for the couple features: status flags, local times, distance
// and weather.

import type { FlagId, Weather } from '@shared/types';

export const FLAGS: { id: FlagId; label: string; desc: string }[] = [
  { id: 'studying', label: 'Studying', desc: 'The cat puts on reading glasses and keeps things calm' },
  { id: 'gaming', label: 'Gaming', desc: 'The cat wears headphones' },
  { id: 'eating', label: 'Eating', desc: 'The cat has a snack next to it' },
  { id: 'hugs', label: 'Need hugs', desc: 'The cat holds up a little sign and comes close' },
  { id: 'afk', label: 'Away', desc: 'The cat naps next to a "brb" sign' },
];

export const flagLabel = (id: string | null | undefined) => FLAGS.find((f) => f.id === id)?.label ?? null;

export const myTz = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** "9:41 PM" in a time zone (falls back to local time). */
export function timeIn(tz: string | undefined, d = new Date()) {
  try {
    return d.toLocaleTimeString('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' });
  } catch {
    return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  }
}

/** The hour (0-23) in a time zone. */
export function hourIn(tz: string | undefined, d = new Date()) {
  try {
    return Number(new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', hourCycle: 'h23' }).format(d));
  } catch {
    return d.getHours();
  }
}

/** Hours ahead (+) or behind (-) of this computer. */
export function hoursApart(tz: string | undefined, d = new Date()) {
  const off = (zone?: string) => {
    const s = d.toLocaleString('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
    const [md, hm] = s.split(', ');
    const [mo, da, yr] = md.split('/').map(Number);
    const [h, m] = hm.split(':').map(Number);
    return Date.UTC(yr, mo - 1, da, h, m);
  };
  try {
    return Math.round((off(tz) - off(undefined)) / 360_000) / 10;
  } catch {
    return 0;
  }
}

/** Great-circle distance in km. */
export function distanceKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const R = 6371;
  const r = (x: number) => (x * Math.PI) / 180;
  const dLat = r(b.lat - a.lat);
  const dLon = r(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** A word for a WMO weather code. */
export function wxLabel(code: number) {
  if (code === 0) return 'clear';
  if (code <= 2) return 'some clouds';
  if (code === 3) return 'cloudy';
  if (code <= 48) return 'foggy';
  if (code <= 57) return 'drizzle';
  if (code <= 67) return 'rain';
  if (code <= 77) return 'snow';
  if (code <= 82) return 'showers';
  if (code <= 86) return 'snow showers';
  return 'storm';
}

/** How the weather feels to the cat. */
export function wxFeel(w: Weather | null | undefined): 'cold' | 'rain' | 'hot' | null {
  if (!w || Date.now() - w.at > 3 * 3_600_000) return null;
  const snow = (w.code >= 71 && w.code <= 77) || w.code === 85 || w.code === 86;
  const wet = (w.code >= 51 && w.code <= 67) || (w.code >= 80 && w.code <= 82) || w.code >= 95;
  if (snow || w.temp < 6) return 'cold';
  if (wet) return 'rain';
  if (w.temp >= 29) return 'hot';
  return null;
}

/** The cat's favourite of the two, once one has a clear lead (55% or more). */
export function favouriteOf(bond: Record<string, number> | undefined, me: string, partner: string | null): string | null {
  if (!bond || !partner) return null;
  const a = bond[me] ?? 0;
  const b = bond[partner] ?? 0;
  if (a + b < 10) return null;
  if (a / (a + b) >= 0.55) return me;
  if (b / (a + b) >= 0.55) return partner;
  return null;
}
