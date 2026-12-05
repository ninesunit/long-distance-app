import type { Needs, PetData } from '@shared/types';

// Points lost per hour (energy is regained while asleep).
const DECAY = { fullness: 6, thirst: 7.5, happiness: 4.5, energy: 6 };
const SLEEP_GAIN = 28;

const clamp = (v: number) => Math.max(0, Math.min(100, v));

export function currentNeeds(n: Needs, now = Date.now(), sleeping = false): Needs {
  const h = Math.max(0, (now - n.at) / 3_600_000);
  return {
    fullness: clamp(n.fullness - DECAY.fullness * h),
    thirst: clamp(n.thirst - DECAY.thirst * h),
    happiness: clamp(n.happiness - DECAY.happiness * h),
    energy: clamp(n.energy + (sleeping ? SLEEP_GAIN : -DECAY.energy) * h),
    at: now,
    ...(n.cared ? { cared: n.cared } : {}),
  };
}

export function bump(n: Needs, d: Partial<Omit<Needs, 'at'>>): Needs {
  return {
    fullness: clamp(n.fullness + (d.fullness ?? 0)),
    thirst: clamp(n.thirst + (d.thirst ?? 0)),
    happiness: clamp(n.happiness + (d.happiness ?? 0)),
    energy: clamp(n.energy + (d.energy ?? 0)),
    at: n.at,
    ...(n.cared ? { cared: n.cared } : {}),
  };
}

/** All XP the cat has: the pre-1.8.1 total plus what each computer has added since. */
export function petXp(p: { xp?: number; xpBy?: Record<string, number> } | null | undefined): number {
  if (!p) return 0;
  let n = p.xp ?? 0;
  for (const v of Object.values(p.xpBy ?? {})) n += v || 0;
  return n;
}

export type Stage = 'kitten' | 'teen' | 'adult' | 'elder';

/** How grown up the cat is (see PetData.grow). */
export function growthOf(p: { grow?: number; growBase?: number; adoptedAt?: number } | null | undefined): { growth: number; stage: Stage; elder: boolean } {
  if (!p || (p.grow == null && p.growBase == null)) return { growth: 1, stage: 'adult', elder: false };
  const g = Math.max(0, Math.min(1, (p.grow ?? 0) - (p.growBase ?? 0)));
  const elder = g >= 1 && !!p.adoptedAt && Date.now() - p.adoptedAt > 240 * 86_400_000;
  return { growth: g, stage: elder ? 'elder' : g < 0.35 ? 'kitten' : g < 0.8 ? 'teen' : 'adult', elder };
}

/** A few words about who the cat became, from how it was raised. */
export function personalityOf(p: PetData): string[] {
  const h = p.habits;
  const out: string[] = traitWords(traitsOf(p));
  if (!h) return out;
  const meals = Object.values(h.foods ?? {}).reduce<number>((a, b) => a + (b ?? 0), 0) + Object.values(p.fedBy ?? {}).reduce((a, b) => a + b, 0);
  if ((h.pets ?? 0) >= 120 && !out.includes('Cuddly')) out.push('Cuddly');
  if ((h.throws ?? 0) >= 12) out.push('Daredevil');
  if (meals >= 60) out.push('Foodie');
  if ((p.condition?.weight ?? 50) >= 75) out.push('Loves naps');
  if (out.length === 0 && (h.pets ?? 0) < 20) out.push('Shy');
  return [...new Set(out)].slice(0, 3);
}

/** Who the cat is, deep down: each 0-1. Born from its name, then shaped by how it is treated. */
export interface Traits {
  playful: number;
  lazy: number;
  curious: number;
  cuddly: number;
  sassy: number;
}

export function traitsOf(p: Pick<PetData, 'name' | 'adoptedAt' | 'habits'> | null | undefined): Traits {
  const seed = `${p?.name ?? 'cat'}:${p?.adoptedAt ?? 0}`;
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  const roll = () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
  const born = { playful: roll(), lazy: roll(), curious: roll(), cuddly: roll(), sassy: roll() };
  const hb = p?.habits;
  // what it learns from you: lots of pets make it cuddly, lots of throws and play make it bold and playful
  const pets = Math.min(1, (hb?.pets ?? 0) / 150);
  const throws = Math.min(1, (hb?.throws ?? 0) / 30);
  const c = (v: number) => Math.round(Math.max(0.05, Math.min(1, v)) * 100) / 100;
  return {
    playful: c(0.25 + born.playful * 0.6 + throws * 0.2),
    lazy: c(0.2 + born.lazy * 0.6),
    curious: c(0.25 + born.curious * 0.6 + throws * 0.1),
    cuddly: c(0.2 + born.cuddly * 0.55 + pets * 0.35),
    sassy: c(0.1 + born.sassy * 0.6 - pets * 0.25),
  };
}

/** The strongest sides of its character, as words. */
export function traitWords(t: Traits): string[] {
  const names: [keyof Traits, string][] = [
    ['playful', 'Playful'],
    ['lazy', 'Sleepyhead'],
    ['curious', 'Curious'],
    ['cuddly', 'Cuddly'],
    ['sassy', 'Sassy'],
  ];
  return names
    .filter(([k]) => t[k] >= 0.62)
    .sort((a, b) => t[b[0]] - t[a[0]])
    .slice(0, 2)
    .map(([, w]) => w);
}

/** Growth from one full meal: about three weeks of regular meals to grow up. */
export const GROW_PER_MEAL = 1 / 60;

export function level(xp: number) {
  return Math.floor(Math.sqrt(Math.max(0, xp) / 30)) + 1;
}

export function levelProgress(xp: number) {
  const l = level(xp);
  const lo = 30 * (l - 1) ** 2;
  const hi = 30 * l ** 2;
  return { level: l, frac: (xp - lo) / (hi - lo), toNext: Math.ceil(hi - xp) };
}

export function moodOf(n: Needs): { id: string; label: string } {
  const lowest = Math.min(n.fullness, n.thirst, n.energy, n.happiness);
  if (lowest > 75) return { id: 'joyful', label: 'Over the moon' };
  if (n.energy < 20) return { id: 'sleepy', label: 'Very sleepy' };
  if (n.fullness < 25) return { id: 'hungry', label: 'Hungry' };
  if (n.thirst < 25) return { id: 'thirsty', label: 'Thirsty' };
  if (n.happiness < 30) return { id: 'lonely', label: 'Missing you' };
  if (lowest > 50) return { id: 'content', label: 'Content' };
  return { id: 'okay', label: 'Doing okay' };
}

export const DEFAULT_PET: PetData = {
  name: 'Mochi',
  accessory: null,
  xp: 0,
  born: Date.now(),
  needs: { fullness: 90, thirst: 90, energy: 90, happiness: 90, at: Date.now() },
};
