// The cat's brain and body. Only the "authority" computer runs this (whoever
// has the lower device id while both are online, or each computer on its own
// while apart, or whoever is currently holding the cat). The other computer
// just renders the snapshots this produces, so both screens always agree.
//
// Heights are measured in px above the taskbar. The cat can stand on the
// ground or on a "ledge": the visible top edge of an app window. Ledges come
// from the main process a few times a second and move when windows move.

import type { PetSnap, ToyKind } from '@shared/types';

export type Mode =
  | 'idle'
  | 'sit'
  | 'stretch'
  | 'walk'
  | 'run'
  | 'sleep'
  | 'jump'
  | 'crouch'
  | 'held'
  | 'fall'
  | 'land'
  | 'eat'
  | 'drink'
  | 'warm'
  | 'nap'
  | 'box'
  | 'sniff'
  | 'sneeze'
  | 'play'
  | 'pounce'
  | 'stalk'
  | 'startled'
  | 'wet'
  | 'chase'
  | 'happy'
  | 'greet'
  | 'dance'
  | 'peek'
  | 'beg'
  | 'zoomies'
  | 'loaf'
  | 'leave' // walking off the screen edge, to the partner's screen
  | 'gone' // off this screen
  | 'dizzy' // after a hard fling, or after being called back and forth
  | 'purr' // being stroked
  | 'groom' // licking a paw
  | 'shake' // shaking itself dry
  | 'bat' // knocking a toy towards the cursor
  | 'wait' // waiting for the person to throw the toy back
  | 'edgeout' // slipping half off the screen edge
  | 'edgepeek' // peeking back in from the bezel
  | 'wallclimb' // climbing up the side of the screen
  | 'wallhang'
  | 'wallslide'
  | 'bath' // being bathed (not thrilled about it)
  | 'shiver' // cold or rainy where you are
  | 'flop' // flat as a pancake on a hot afternoon
  | 'focus' // keeping you company during a focus session
  | 'present' // proudly showing off something it found
  | 'soap' // being lathered with the sponge
  | 'treat' // taking a treat from your hand
  | 'belly' // rolled over, belly up (a trap)
  | 'grab' // the trap: all four paws
  | 'trip' // a kitten tripping over its own paws
  | 'blinkback' // a slow blink back at you: cat for "I love you"
  | 'yawn'; // a big sleepy yawn

export interface ToyView {
  id: string;
  kind: ToyKind;
  x: number; // px centre
  permanent: boolean;
}

export interface LedgeView {
  id: string;
  x0: number;
  x1: number;
  h: number; // px above the ground
  front: boolean;
}

export interface CursorView {
  x: number;
  h: number; // px above the ground
  speed: number; // px/s, smoothed
  still: number; // seconds without moving
}

export interface SimEnv {
  width: () => number;
  scale: () => number;
  /** Body size relative to an adult (kittens are smaller). */
  size?: () => number;
  groundH: () => number; // px from the top of the screen to the ground
  toys: () => ToyView[];
  ledges: () => LedgeView[];
  cursor: () => CursorView | null;
  userIdle: () => number; // seconds since the person last touched the computer
  laser: () => { x: number; y: number } | null; // y = px above ground
  needs: () => { fullness: number; thirst: number; energy: number; happiness: number };
  /** The shared bowls on this screen: where they are and how full (0-100). */
  bowls?: () => { food: { x: number; level: number; out?: boolean }; water: { x: number; level: number; out?: boolean } } | null;
  /** Eat up to `want` from a bowl; returns how much it got. */
  eatBowl?: (which: 'food' | 'water', want: number) => number;
  /** The partner is around less right now (thoughts drift to them). */
  partnerAway?: () => boolean;
  /** A proper meal: it grows a little. */
  grow?: (meals: number) => void;
  musicOn: () => boolean;
  sound: (id: string) => void;
  consumeToy: (id: string) => void;
  moveToy: (id: string, x: number, final: boolean) => void;
  feed: (d: { fullness?: number; thirst?: number; energy?: number; happiness?: number }, xp: number) => void;
  setSleeping: (on: boolean) => void;
  /** True when the cat may wander off to the partner's screen on its own. */
  canVisit?: () => boolean;
  /** What it has learned so far, and a way to learn more. */
  habits?: () => { foods: Partial<Record<string, number>>; throws: number; pets: number };
  learn?: (kind: 'food' | 'throw' | 'pet', arg?: string) => void;
  /** Bring out a toy (the cat fetches its own yarn); returns its id. */
  spawnToy?: (kind: ToyKind, x: number) => string;
  /** True when a hard throw at a side edge may carry it over to the partner. */
  canExit?: () => boolean;
  /** Local hour, overridable for tests. */
  hour?: () => number;
  /** 0 = normal build, 1 = very chonky (walks slower, waddles). */
  chonk?: () => number;
  /** A shared focus session is running. */
  focus?: () => boolean;
  /** The weather where this screen is. */
  weather?: () => 'cold' | 'rain' | 'hot' | null;
  /** The other person's status flag (the one this cat is keeping company for). */
  flag?: () => string | null;
  /** How keen it is to wander off to the other screen (its favourite person matters). */
  visitBias?: () => number;
  /** How much it wants to wander over to the partner right now (0 = not at all). */
  wanderWish?: () => number;
  /** Its character, 0-1 each (see traitsOf). */
  traits?: () => { playful: number; lazy: number; curious: number; cuddly: number; sassy: number };
  /** What it has learned about the person's day: is it later than they usually stay up? */
  routine?: () => { lateForYou: boolean; known: boolean };
  /** Seconds the person has been busy at the computer without a real break. */
  busy?: () => number;
  /**
   * Something needs quiet: a fullscreen game or film on this screen, or a call.
   * The cat curls up by the edge, makes no sound and stays put.
   */
  quiet?: () => 'full' | 'watch' | 'call' | null;
  /** The laptop is low on battery: sleepy and slow. */
  lowPower?: () => boolean;
  /** The computer is working hard (warm): it sprawls out. */
  warmPC?: () => boolean;
  /** How much it trusts you: 0 shy (new), 1 at ease, 2 close. */
  trust?: () => 0 | 1 | 2;
  /** It pounced at your mouse pointer (facing this way). */
  pawCursor?: (dir: 1 | -1) => void;
}

export interface Drives {
  play: number;
  affection: number;
  curiosity: number;
}

const WALK = ['walk0', 'walk1', 'walk2', 'walk3'];
const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T>(arr: T[]) => arr[Math.floor(Math.random() * arr.length)];
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

interface Plan {
  mode: Mode;
  dur?: number;
  toX?: number;
  toyId?: string;
  ledge?: string; // jump target ledge after arriving
  then?: Plan; // what to do on arrival
  off?: number; // how far from the target to stop (in cat widths), for following a moving target
}

export class PetSim {
  x = 300;
  y = 0; // height above the current surface (px)
  base = 0; // height of the current surface above the ground (px)
  perch: string | null = null; // ledge id the cat is standing on
  vx = 0;
  vy = 0;
  facing: 1 | -1 = 1;
  mode: Mode = 'sit';
  t = 0; // time in mode
  dur = 3;
  plan: Plan | null = null;
  pose = 'sit';
  private heldSpin = 0;
  frame = 0;
  rot = 0;
  sx = 1;
  sy = 1;
  mood = '';
  moodT = 0;
  fx = '';
  private blinkIn = 3;
  private blinking = 0;
  private animT = 0;
  private jumpFrom = { x: 0, y: 0 };
  private jumpTo = { x: 0, y: 0 };
  private jumpH = 0;
  private jumpLedge: string | null = null;
  private toyId: string | null = null;
  private wetCooldown = 0;
  private startleCooldown = 0;
  private hits = 0;
  private lastLaser = 0;
  private lastPet = Date.now();
  private lastBeg = 0;
  private lastNudge = 0;
  private petRun = 0;
  /** An expression the current mode wants (blink back, yawn), or null for the usual. */
  look: 'open' | 'half' | 'closed' | null = null;
  /** How wide the mouth is open in a yawn (0-1). */
  yawnOpen = 0;
  private lastBlinkBack = 0;
  private awaySince = 0;
  /** When it last checked its tummy between other things. */
  private urgeT = 0;
  private lastAttention = Date.now();
  private perchSince = 0;
  /** Climbing up onto the window you are using, for a nap on top of it. */
  private napWish = false;
  private lastThought = 0;
  private wasAway = false;
  private zoomLeft = 0;
  private stalkX = 0;
  private stalkH = 0;
  private lastLedgeX0 = 0;
  private lastLedgeX1 = 0;
  private rideWobble = 0;
  private rideLean = 0;
  private rideTarget = 0;
  /** Set once the cat has walked fully off the screen edge. */
  gone = false;
  private leaveDir: 1 | -1 = 1;
  private spin = 0;
  private arrivedAt = Date.now();
  /** Sailing off a side edge after a throw (-1 left, 1 right). */
  private exiting: 0 | 1 | -1 = 0;
  /** Flying in from a side edge (which side), walls off till it is inside. */
  private flyIn: 0 | 1 | -1 = 0;
  /** Put on a window by you: it stays up there until picked up (window id). */
  anchored: string | null = null;
  /** How it left the screen last time. */
  exitHow: 'walk' | 'fling' | 'wander' = 'walk';
  private entering = false;
  /** Inner drives that rise over time and fall when satisfied. */
  drives: Drives = { play: 45, affection: 40, curiosity: 50 };
  private lastSelfPlay = 0;
  private waitToyX = 0;
  private climbH = 0;
  private wallDir: 1 | -1 = 1;
  private strokeUntil = 0;
  private sunny = false;
  /** Floating down under a leaf (its window vanished while it napped there). */
  chute = false;
  /** Clinging on to a shaken window (seconds left). */
  private clingT = 0;
  private shakeFlips: number[] = [];
  private lastShakeDir = 0;
  /** A treat it is leaping for, and whether it flips doing it. */
  private catchId: string | null = null;
  private catchFlip = false;
  private lastPerk = 0;

  constructor(private env: SimEnv) {
    this.x = env.width() * rnd(0.3, 0.7);
  }

  get catW() {
    return 62 * this.env.scale() * (this.env.size ? this.env.size() : 1);
  }

  private hour() {
    return this.env.hour ? this.env.hour() : new Date().getHours();
  }

  private habits() {
    return this.env.habits?.() ?? { foods: {}, throws: 0, pets: 0 };
  }

  /** Thrown around a lot: it stops getting dizzy and lands like an acrobat. */
  get fearless() {
    return this.habits().throws >= 12;
  }

  private get tr() {
    return this.env.traits?.() ?? { playful: 0.5, lazy: 0.5, curious: 0.5, cuddly: 0.5, sassy: 0.3 };
  }

  /** You held the cursor still by its face: it slow-blinks back (returns true if it did). */
  slowBlink(): boolean {
    if (!['idle', 'sit', 'loaf', 'beg', 'greet'].includes(this.mode) || Date.now() - this.lastBlinkBack < 20_000) return false;
    this.lastBlinkBack = Date.now();
    this.lastAttention = Date.now();
    this.plan = null;
    this.set('blinkback', 1.8);
    this.bumpDrive('affection', -20);
    return true;
  }

  /** Petted a lot: it wants attention more often and purrs faster. */
  get clingy() {
    return this.habits().pets >= 30;
  }

  /** The food it has eaten most, once there is a clear favourite. */
  favouriteFood(): string | null {
    const f = this.habits().foods;
    const total = Object.values(f).reduce((a: number, b) => a + (b ?? 0), 0);
    let best: string | null = null;
    let n = 0;
    for (const [k, v] of Object.entries(f)) if ((v ?? 0) > n) [best, n] = [k, v ?? 0];
    return best && n >= 3 && n / Math.max(1, total) >= 0.35 ? best : null;
  }

  /** Foods it rarely gets: it sniffs those suspiciously first. */
  private picky(kind: string) {
    const f = this.habits().foods;
    const total = Object.values(f).reduce((a: number, b) => a + (b ?? 0), 0);
    return total >= 6 && (f[kind] ?? 0) / total < 0.1;
  }

  private bumpDrive(k: keyof Drives, d: number) {
    this.drives[k] = clamp(this.drives[k] + d, 0, 100);
  }

  /** Height above the ground right now. */
  get abs() {
    return this.base + this.y;
  }

  /** A thought bubble with whatever is on its mind. */
  private think(n: ReturnType<SimEnv['needs']>) {
    this.lastThought = Date.now();
    const D = this.drives;
    const what =
      n.fullness < 60 ? 'food' : n.thirst < 60 ? 'water' : n.energy < 40 ? 'sleep' : (this.env.partnerAway?.() ?? false) && Math.random() < 0.6 ? 'heart' : D.play > 60 ? 'yarn' : pick(['fish', 'fly', 'heart']);
    this.set('sit', rnd(4, 6));
    this.say('think:' + what, 3.6);
  }

  private say(mood: string, secs = 1.6) {
    this.mood = mood;
    this.moodT = secs;
  }

  private set(mode: Mode, dur = 0) {
    if (mode !== 'fall') this.chute = false;
    if (mode !== 'jump') {
      this.catchId = null;
      this.catchFlip = false;
    }
    this.mode = mode;
    this.t = 0;
    this.dur = dur;
    this.sx = 1;
    this.sy = 1;
    this.rot = 0;
    this.look = null;
    this.yawnOpen = 0;
    if (mode !== 'sleep' && mode !== 'nap' && mode !== 'loaf') {
      this.env.setSleeping(false);
      this.sunny = false;
    }
  }

  private ledge(): LedgeView | null {
    if (!this.perch) return null;
    return this.env.ledges().find((l) => l.id === this.perch && this.x >= l.x0 - 2 && this.x <= l.x1 + 2) ?? this.env.ledges().find((l) => l.id === this.perch) ?? null;
  }

  private bounds(): [number, number] {
    const m = this.catW / 2 + 4;
    const l = this.ledge();
    if (l) return [l.x0 + this.catW * 0.32, l.x1 - this.catW * 0.32];
    return [m, this.env.width() - m];
  }

  private grounded() {
    return !['jump', 'fall', 'held', 'startled', 'crouch'].includes(this.mode);
  }

  private walkTo(x: number, then: Plan | null, run = false) {
    const [a, b] = this.bounds();
    const to = clamp(x, a, Math.max(a, b));
    this.plan = { mode: run ? 'run' : 'walk', toX: to, then: then ?? undefined };
    this.facing = to >= this.x ? 1 : -1;
    this.set(run ? 'run' : 'walk');
  }

  /** Jump from the current spot to (toX, toH above ground), landing on a ledge or the ground. */
  private jumpTo2(toX: number, toH: number, ledge: string | null) {
    const from = this.abs;
    const rise = Math.max(0, toH - from);
    const S = this.env.scale();
    const arc = rise + 26 * S + Math.min(60 * S, Math.abs(toX - this.x) * 0.15);
    const dur = clamp(0.38 + Math.sqrt(Math.max(rise, Math.abs(from - toH)) + Math.abs(toX - this.x) * 0.4) / 55, 0.42, 1.05);
    this.base = 0;
    this.y = from;
    this.perch = null;
    this.jumpLedge = ledge;
    this.jumpFrom = { x: this.x, y: from };
    this.jumpTo = { x: toX, y: toH };
    this.jumpH = arc - Math.max(0, toH - from) * 0.5;
    if (Math.abs(toX - this.x) > 2) this.facing = toX > this.x ? 1 : -1;
    this.set('jump', dur);
    this.env.sound('jump');
  }

  private jump(toX: number, toY: number, h: number, dur: number) {
    // a hop on the current surface
    this.jumpFrom = { x: this.x, y: this.abs };
    this.jumpTo = { x: toX, y: this.base + toY };
    this.jumpLedge = this.perch;
    this.jumpH = h;
    this.y = this.abs;
    this.base = 0;
    this.perch = null;
    if (Math.abs(toX - this.x) > 2) this.facing = toX > this.x ? 1 : -1;
    this.set('jump', dur);
    this.env.sound('jump');
  }

  private landOn(ledge: string | null, h: number) {
    this.perch = ledge;
    this.base = ledge ? h : 0;
    this.y = 0;
    if (ledge) {
      this.perchSince = performance.now();
      const l = this.env.ledges().find((q) => q.id === ledge);
      this.lastLedgeX0 = l?.x0 ?? 0;
      this.lastLedgeX1 = l?.x1 ?? 0;
    }
  }

  /** Start falling from wherever the cat is (window closed, dragged away...). */
  private dropFromHere(vx = 0) {
    const a = this.abs;
    this.perch = null;
    this.base = 0;
    this.y = a;
    this.vx = vx;
    this.vy = 0;
    this.plan = null;
    this.set('fall');
  }

  // ---------------------------------------------------------------------------
  // External events
  // ---------------------------------------------------------------------------

  grab() {
    this.stillUntil = 0;
    this.plan = null;
    this.anchored = null;
    this.exiting = 0;
    this.flyIn = 0;
    if (this.mode !== 'held') this.y = this.abs;
    this.base = 0;
    this.perch = null;
    this.set('held');
    this.toyId = null;
    this.env.sound('meow');
  }

  drag(x: number, y: number, vx: number) {
    if (this.mode !== 'held') this.grab();
    this.x = x;
    this.y = Math.max(0, y);
    this.vx = vx;
  }

  release(vx: number, vy: number) {
    this.vx = clamp(vx, -3400, 3400);
    this.vy = clamp(vy, -3000, 3000);
    const speed = Math.hypot(this.vx, this.vy);
    // a real throw makes it tumble; a gentle drop just falls
    this.spin = speed > 700 ? clamp(this.vx * 0.006, -14, 14) || 6 : 0;
    if (speed > 1200) this.env.learn?.('throw');
    if (speed > 900) this.env.sound('whoosh');
    this.set('fall');
  }

  pet() {
    if (this.mode === 'held' || this.mode === 'fall' || this.mode === 'jump' || this.mode === 'leave' || this.plan?.mode === 'leave' || this.gone) return;
    this.env.learn?.('pet');
    // a sassy cat has its limits: too many pets in a row and it stalks off in a huff
    this.petRun = Date.now() - this.lastPet < 4000 ? this.petRun + 1 : 1;
    if (this.tr.sassy > 0.55 && this.petRun > 4 + Math.round((1 - this.tr.sassy) * 8) && !this.perch) {
      this.petRun = 0;
      this.lastPet = Date.now();
      this.say('grumpy', 1.8);
      this.env.sound('meow-small');
      this.walkTo(this.x - this.facing * rnd(120, 220) * this.env.scale(), { mode: 'groom', dur: rnd(2, 3.5) });
      return;
    }
    this.bumpDrive('affection', -18);
    const wasAsleep = this.mode === 'sleep' || this.mode === 'nap' || this.mode === 'loaf';
    this.plan = null;
    this.lastPet = Date.now();
    this.lastAttention = Date.now();
    this.set('happy', 2.4);
    this.say('love', 2.4);
    this.env.sound(wasAsleep ? 'meow-small' : 'purr');
    this.env.feed({ happiness: 6 }, 2);
  }

  greet() {
    if (this.mode === 'held' || this.mode === 'fall' || this.mode === 'jump' || this.mode === 'leave' || this.plan?.mode === 'leave' || this.gone) return;
    this.plan = null;
    this.set('greet', 2.2);
    this.say('love', 2.5);
    this.env.sound('meow-happy');
  }

  react(kind: 'think' | 'kiss' | 'hug' | 'boop' | 'goodnight' | 'hold') {
    if (this.mode === 'held' || this.mode === 'fall' || this.mode === 'jump' || this.mode === 'leave' || this.plan?.mode === 'leave' || this.gone) return;
    this.plan = null;
    this.lastAttention = Date.now();
    if (kind === 'goodnight') {
      this.set('sleep', 40);
      this.say('zzz', 3);
      this.env.setSleeping(true);
      return;
    }
    if (kind === 'boop') {
      this.set('startled', 0.7);
      this.say('!', 1);
      return;
    }
    this.set('happy', kind === 'hug' || kind === 'hold' ? 4 : 2.6);
    this.say('love', 3);
    this.env.feed({ happiness: 4 }, 1);
  }

  /** Head off the screen edge (towards the partner's screen). */
  leave(dir?: 1 | -1, run = false) {
    if (this.gone) return;
    // already hopping down on the way out: let the hop finish
    if (this.plan?.mode === 'leave' && this.mode === 'jump') return;
    const W = this.env.width();
    this.anchored = null;
    this.exitHow = 'walk';
    this.leaveDir = dir ?? (this.x > W / 2 ? 1 : -1);
    this.toyId = null;
    this.env.setSleeping(false);
    if (this.perch || this.abs > 2) {
      // hop down first, towards the edge
      this.jumpTo2(clamp(this.x + this.leaveDir * 70 * this.env.scale(), this.catW, W - this.catW), 0, null);
      this.plan = { mode: 'leave', dur: run ? 1 : 0 };
      return;
    }
    this.plan = { mode: 'leave', dur: run ? 1 : 0 };
    this.facing = this.leaveDir;
    this.set('leave');
  }

  /** Walk over to a bowl and eat (or drink) from it. */
  goBowl(which: 'food' | 'water') {
    const b = this.env.bowls?.()?.[which];
    if (!b) return;
    this.anchored = null;
    if (this.perch) return this.goDown();
    const side = b.x > this.x ? -1 : 1;
    this.toyId = 'bowl:' + which;
    this.walkTo(b.x + side * this.catW * 0.5, { mode: which === 'food' ? 'eat' : 'drink', dur: rnd(3.2, 4.4), toyId: this.toyId, off: 0.5 }, Math.abs(b.x - this.x) > 500);
  }

  /** Where a target (toy or bowl) is right now, or null if it is gone. */
  private targetX(id: string | undefined, needFull: boolean): number | null {
    if (!id) return null;
    if (id.startsWith('bowl:')) {
      const b = this.env.bowls?.()?.[id.slice(5) as 'food' | 'water'];
      if (!b || b.out === false) return null;
      if (needFull && b.level <= 0.5) return null;
      return b.x;
    }
    const t = this.env.toys().find((q) => q.id === id);
    return t ? t.x : null;
  }

  /**
   * Hungry or thirsty in the middle of something unimportant: go and eat.
   * A cat that is properly starving even wakes up for it.
   */
  private checkUrges() {
    if (this.gone || this.plan?.then?.mode === 'eat' || this.plan?.then?.mode === 'drink') return;
    const lazy = ['idle', 'sit', 'groom', 'think', 'dance', 'belly', 'greet', 'loaf'].includes(this.mode) || (this.mode === 'walk' && !this.plan?.then);
    const asleep = ['sleep', 'nap'].includes(this.mode);
    if (!lazy && !asleep) return;
    // (quiet mode does not stop it: eating and drinking make no noise then)
    if (this.env.laser() || this.env.focus?.() || this.still) return;
    if (this.anchored && this.env.needs().thirst >= 25 && this.env.needs().fullness >= 25) return;
    const n = this.env.needs();
    const bw = this.env.bowls?.();
    if (!bw) return;
    const limit = asleep ? 18 : 38;
    const thirsty = n.thirst < limit && bw.water.out !== false && bw.water.level > 3;
    const hungry = n.fullness < limit && bw.food.out !== false && bw.food.level > 3;
    if (!thirsty && !hungry) return;
    this.plan = null;
    if (asleep) {
      this.env.setSleeping(false);
      this.say('!', 1);
    }
    // whichever it needs most
    this.goBowl(thirsty && (!hungry || n.thirst < n.fullness) ? 'water' : 'food');
  }

  private careBusy() {
    return this.gone || ['held', 'fall', 'jump', 'land', 'leave', 'edgeout', 'edgepeek', 'wallclimb', 'wallhang', 'wallslide', 'bath', 'wet', 'shake'].includes(this.mode);
  }

  /** Being lathered with the sponge: it sits still and puts up with it. */
  soap() {
    if (this.careBusy()) return;
    if (this.mode !== 'soap') {
      this.plan = null;
      this.set('soap', 1.6);
      if (Math.random() < 0.5) this.env.sound('meow-small');
    } else this.dur = Math.max(this.dur, this.t + 1.4);
  }

  /** The shower after the soap: the bath, then wet, then a big shake. */
  shower() {
    if (this.gone) return;
    this.plan = null;
    this.set('bath', 2.6);
  }

  /** Brushed: purrs while it lasts. */
  brushed() {
    if (this.careBusy() || this.mode === 'soap') return;
    if (this.mode !== 'purr') {
      this.plan = null;
      this.set('purr', 1.4);
      this.env.sound('purr');
    } else this.dur = Math.max(this.dur, this.t + 1.2);
    this.lastAttention = Date.now();
  }

  /** Had enough of that: off it goes. */
  enough() {
    if (this.careBusy()) return;
    this.say('!', 1.2);
    this.env.sound('meow-small');
    const W = this.env.width();
    const to = this.x < W / 2 ? this.x + rnd(260, 420) * this.env.scale() / 1.4 : this.x - rnd(260, 420) * this.env.scale() / 1.4;
    this.walkTo(Math.max(60, Math.min(W - 60, to)), { mode: 'groom', dur: rnd(3, 5) });
  }

  /** Sniffs the treat in your hand. */
  sniff(atX: number) {
    if (this.careBusy()) return;
    this.facing = atX >= this.x ? 1 : -1;
    this.say('?', 0.9);
  }

  /** Takes the treat. */
  takeTreat() {
    if (this.careBusy()) return;
    this.plan = null;
    this.set('treat', 1.3);
    this.say('love', 1.4);
    this.env.sound('meow-happy');
    this.lastAttention = Date.now();
  }

  /** Too many treats: turns its nose up. */
  refuseTreat() {
    if (this.careBusy()) return;
    this.facing = -this.facing as 1 | -1;
    this.set('sit', 2.4);
    this.say('...', 1.4);
  }

  /** Rolled over: a rub might get purrs, or all four paws. */
  rubBelly(): 'purr' | 'grab' | null {
    if (this.mode !== 'belly') return null;
    this.lastAttention = Date.now();
    if (Math.random() < 0.28) {
      this.set('grab', 0.9);
      this.env.sound('hiss');
      return 'grab';
    }
    this.dur = Math.max(this.dur, this.t + 2);
    this.env.feed({ happiness: 3 }, 1);
    this.env.sound('purr');
    return 'purr';
  }

  /** Off to the partner on its own: a slow, unhurried walk to the edge. */
  wander() {
    this.say('?', 1.2);
    this.leave(undefined, false);
    this.exitHow = 'wander';
  }

  /** Seconds since someone here last paid it attention (pets, play, food...). */
  get attentionAgo() {
    return (Date.now() - this.lastAttention) / 1000;
  }

  /** Something you did for it counts as attention. */
  noteAttention() {
    this.lastAttention = Date.now();
  }

  /** Show off a little: a dance, a burst of zoomies, or a big stretch. */
  trick() {
    if (this.gone || ['held', 'fall', 'jump', 'land', 'leave', 'wallclimb', 'wallhang', 'wallslide', 'edgeout', 'bath', 'wet', 'shake'].includes(this.mode)) return;
    if (this.perch) return this.goDown();
    this.plan = null;
    this.env.setSleeping(false);
    const r = Math.random();
    if (r < 0.4) {
      this.set('dance', rnd(2.5, 3.5));
      this.say('note', 2);
    } else if (r < 0.7 && this.env.needs().energy > 25) this.startZoomies();
    else {
      this.set('stretch', 1.4);
      this.say('love', 1.6);
    }
    this.env.sound('chirp');
  }

  /** Curl up for a nap right here. */
  napNow() {
    if (this.gone || ['held', 'fall', 'jump', 'leave', 'wallclimb', 'wallhang', 'wallslide', 'edgeout'].includes(this.mode)) return;
    this.plan = null;
    this.set(this.perch ? 'loaf' : 'sleep', rnd(30, 60));
    this.say('zzz', 3);
    this.env.setSleeping(true);
  }

  /** Heading off the edge (or hopping down to do so). */
  get isLeaving() {
    return this.mode === 'leave' || this.plan?.mode === 'leave';
  }

  get isEntering() {
    return this.entering;
  }

  /** Trot over to x and have a sniff (picking something up there). */
  goSniff(x: number) {
    if (this.gone || this.mode === 'leave' || this.plan?.mode === 'leave') return;
    if (this.perch) this.goDown();
    const side = x > this.x ? -1 : 1;
    this.toyId = null;
    this.env.setSleeping(false);
    this.walkTo(x + side * this.catW * 0.38, { mode: 'sniff', dur: 0.9 }, Math.abs(x - this.x) > 300);
  }

  /** Walk in from a screen edge ('left' or 'right'). */
  enter(from: 'left' | 'right') {
    const W = this.env.width();
    this.gone = false;
    this.exiting = 0;
    this.flyIn = 0;
    this.perch = null;
    this.base = 0;
    this.y = 0;
    this.vx = this.vy = 0;
    this.x = from === 'left' ? -this.catW * 0.6 : W + this.catW * 0.6;
    this.arrivedAt = Date.now();
    this.entering = true;
    const to = from === 'left' ? rnd(0.12, 0.3) * W : rnd(0.7, 0.88) * W;
    this.plan = { mode: 'walk', toX: to, then: { mode: 'greet', dur: 2 } };
    this.facing = from === 'left' ? 1 : -1;
    this.set('walk');
    this.say('love', 2);
  }

  /** Let go right at the shared edge: off it goes, over to the partner. */
  flingOut(dir: 1 | -1, vy = 300) {
    if (this.gone) return;
    const S = this.env.scale();
    // slow enough that you see it sail out, fast enough to look thrown
    this.vx = dir * 520 * (S / 2);
    this.vy = clamp(vy, 380, 900);
    this.spin = dir * 7;
    this.exiting = dir;
    this.perch = null;
    this.base = 0;
    this.plan = null;
    this.env.sound('whoosh');
    this.set('fall');
  }

  /**
   * Set down on top of a window: it settles there and stays (riding along if
   * the window moves) until it is picked up, gets hungry, or the window goes.
   */
  anchorOn(l: LedgeView) {
    const S = this.env.scale();
    this.x = clamp(this.x, l.x0 + this.catW * 0.4, l.x1 - this.catW * 0.4);
    this.vx = this.vy = 0;
    this.spin = 0;
    this.rot = 0;
    this.exiting = 0;
    this.plan = null;
    this.landOn(l.id, l.h);
    this.anchored = l.id;
    this.sx = 1.12;
    this.sy = 0.86;
    this.set('land', 0.32);
    this.say('love', 1.6);
    this.env.sound('land');
    void S;
  }

  /** Thrown hard towards a side edge: it keeps going until it is over there. */
  aimOut(dir: 1 | -1) {
    if (this.mode !== 'fall' || this.gone) return;
    const S = this.env.scale();
    this.exiting = dir;
    if (Math.sign(this.vx) !== dir || Math.abs(this.vx) < 700 * (S / 2)) this.vx = dir * 700 * (S / 2);
    this.env.sound('whoosh');
  }

  get isExiting() {
    return this.exiting !== 0;
  }

  /** Thrown over from the partner's screen: it comes flying in and lands. */
  enterFlung(from: 'left' | 'right', h = 0.4) {
    const W = this.env.width();
    const S = this.env.scale();
    const dir = from === 'left' ? 1 : -1;
    this.gone = false;
    this.perch = null;
    this.base = 0;
    this.exiting = 0;
    this.flyIn = dir === 1 ? -1 : 1;
    this.x = from === 'left' ? -this.catW * 0.7 : W + this.catW * 0.7;
    this.y = clamp(h, 0.1, 0.8) * this.env.groundH();
    this.vx = dir * rnd(900, 1250) * (S / 2);
    this.vy = rnd(250, 500);
    this.spin = dir * 6;
    this.facing = dir;
    this.arrivedAt = Date.now();
    this.entering = false;
    this.plan = null;
    this.set('fall');
    this.say('!', 1.4);
    this.env.sound('whoosh');
  }

  /** Mid-flip for a treat (the rotation is a somersault, not lying on a wall). */
  get catchingFlip() {
    return this.mode === 'jump' && this.catchFlip;
  }

  /** Stay sitting, facing you, for a moment (while something else draws it). */
  holdStill(secs: number): boolean {
    if (this.gone || ['held', 'fall', 'jump', 'leave', 'wallclimb', 'wallhang', 'wallslide', 'edgeout', 'edgepeek', 'bath', 'wet', 'soap', 'eat', 'drink'].includes(this.mode) || this.plan?.mode === 'leave') return false;
    if (!this.grounded()) return false;
    this.plan = null;
    this.set('sit', secs);
    this.stillUntil = performance.now() + secs * 1000;
    return true;
  }
  private stillUntil = 0;
  get still() {
    return performance.now() < this.stillUntil;
  }

  /** Quiet please (fullscreen or a call). */
  get hushed() {
    return this.env.quiet?.() ?? null;
  }

  /** Something just went fullscreen or a call started: stop the racket now. */
  hush() {
    if (this.gone) return;
    if (['zoomies', 'run', 'chase', 'play', 'pounce', 'stalk', 'dance', 'beg', 'greet', 'yawn', 'belly', 'wallclimb', 'edgepeek', 'peek'].includes(this.mode) || this.plan?.mode === 'beg' || this.plan?.mode === 'yawn') {
      this.plan = null;
      if (this.mode === 'wallclimb' || this.mode === 'wallhang') return;
      this.set('idle', 0.4);
    }
  }

  /** A fast scrub the wrong way: ruffled fur, and a good shake to put it back. */
  ruffle() {
    if (this.gone || ['held', 'fall', 'jump', 'leave', 'shake', 'bath', 'wet', 'wallclimb', 'wallhang', 'wallslide', 'edgeout'].includes(this.mode)) return;
    this.plan = null;
    this.lastAttention = Date.now();
    this.say('!', 1);
    this.set('shake', 0.9);
    if (!this.hushed) this.env.sound('meow-small');
  }

  /** A poke on the nose: a sneeze, or a little nibble on your finger. */
  poke(): 'sneeze' | 'nibble' | null {
    if (this.gone || !['idle', 'sit', 'stand', 'loaf', 'groom', 'purr', 'happy', 'beg', 'wait'].includes(this.mode)) return null;
    this.plan = null;
    this.lastAttention = Date.now();
    if (Math.random() < 0.55) {
      this.set('sneeze', 1);
      return 'sneeze';
    }
    this.say('love', 1.4);
    this.set('happy', 1.2);
    return 'nibble';
  }

  /** You picked up its favourite thing: ears up, and it trots over. */
  perk(x: number) {
    if (this.gone || this.perch || Date.now() - this.lastPerk < 8000) return;
    if (!['idle', 'sit', 'loaf', 'groom', 'walk', 'stretch', 'happy'].includes(this.mode)) return;
    if (this.hushed) return;
    this.lastPerk = Date.now();
    this.plan = null;
    this.say('!', 1.2);
    if (Math.abs(x - this.x) > this.catW * 1.2) this.walkTo(x + (x > this.x ? -1 : 1) * this.catW * 0.7, { mode: 'sit', dur: rnd(3, 5) }, true);
    else this.set('sit', 2);
  }

  /** A treat tossed close by: it leaps up and snatches it out of the air. */
  catchToy(id: string, x: number, h: number, flip: boolean): boolean {
    if (this.gone || this.perch || this.catchId) return false;
    if (!['idle', 'sit', 'stand', 'walk', 'loaf', 'groom', 'beg', 'wait', 'happy', 'land'].includes(this.mode)) return false;
    const S = this.env.scale();
    if (Math.abs(x - this.x) > 300 * (S / 1.4) || h < 30 * S) return false;
    this.plan = null;
    this.catchId = id;
    this.catchFlip = flip && this.env.needs().energy > 30;
    const peak = clamp(h * 0.9, 40 * S, 230 * S);
    this.jump(clamp(x, this.catW, this.env.width() - this.catW), 0, peak, clamp(0.4 + peak / (900 * (S / 1.4)), 0.42, 0.72));
    return true;
  }

  /** Slow strokes over the head: eyes closed, purring. */
  stroke() {
    if (this.gone || ['held', 'fall', 'jump', 'leave', 'wallclimb', 'wallhang', 'wallslide', 'edgeout'].includes(this.mode)) return;
    this.lastAttention = Date.now();
    this.strokeUntil = performance.now() + 1800;
    if (this.mode !== 'purr') {
      this.plan = null;
      this.set('purr', 2);
      this.env.sound('purr');
      this.env.learn?.('pet');
      this.env.feed({ happiness: 5 }, 2);
    }
  }

  /** Clicked rapidly: playful swat at the cursor, or a startled jump. */
  batCursor(x: number) {
    if (this.gone || ['held', 'fall', 'jump', 'leave'].includes(this.mode) || this.perch) return;
    this.plan = null;
    this.facing = x >= this.x ? 1 : -1;
    if (this.drives.play > 40) {
      this.say('!', 0.8);
      this.jump(clamp(x, this.catW, this.env.width() - this.catW), 0, 34 * this.env.scale(), 0.4);
      this.bumpDrive('play', -8);
    } else {
      this.set('startled', 0.7);
      this.say('!', 1);
      this.vy = 600 * (this.env.scale() / 2);
      this.env.sound('hiss');
    }
  }

  /** Its favourite food just appeared: excited, and off it goes. */
  excited(x: number, toyId: string): boolean {
    if (this.gone || ['held', 'fall', 'jump', 'land', 'leave', 'eat', 'drink', 'wallclimb', 'wallhang', 'wallslide', 'edgeout', 'bath', 'wet', 'shake'].includes(this.mode)) return false;
    if (this.perch) {
      this.goDown();
      return false;
    }
    this.plan = null;
    this.say('love', 2.4);
    this.env.sound('meow-happy');
    this.toyId = toyId;
    const side = x > this.x ? -1 : 1;
    const t = this.env.toys().find((q) => q.id === toyId);
    this.walkTo(x + side * this.catW * 0.42, { mode: t?.kind === 'milk' ? 'drink' : 'eat', dur: 3.4, toyId }, true);
    return true;
  }

  /** Someone gave it a bath: bubbles, a grumpy face, then a big shake. */
  bath(): boolean {
    if (this.gone || ['held', 'fall', 'jump', 'leave', 'land'].includes(this.mode)) return false;
    this.plan = null;
    if (this.perch) {
      this.dropFromHere();
      return false;
    }
    this.set('bath', 3.2);
    this.say('grumpy', 3);
    this.env.sound('splash');
    return true;
  }

  /** Until when it looks a bit sad (ears down) after a nudge. */
  sadUntil = 0;

  private busyForNudge() {
    return !!this.hushed || this.gone || this.perch || this.plan?.mode === 'leave' || ['held', 'fall', 'jump', 'leave', 'wallclimb', 'wallhang', 'wallslide', 'edgeout', 'edgepeek', 'bath'].includes(this.mode);
  }

  /**
   * Small rule-based nudges: 'arrive' runs over and meows when the partner comes
   * online, 'letter' sits by the dock looking sad when nobody has written today,
   * 'break' flops down in the middle of the screen after hours of work.
   */
  nudge(kind: 'arrive' | 'letter' | 'break', x: number) {
    if (this.busyForNudge()) {
      this.say('!', 1.2);
      return;
    }
    this.lastAttention = Date.now();
    if (kind === 'arrive') {
      this.say('!', 1.2);
      this.env.sound('meow-happy');
      this.walkTo(x, { mode: 'beg', dur: 3 }, true);
    } else if (kind === 'letter') {
      this.sadUntil = performance.now() + 40_000;
      this.say('letter', 5);
      this.walkTo(x, { mode: 'sit', dur: 14 });
    } else {
      this.say('!', 1);
      this.walkTo(this.env.width() / 2, { mode: 'flop', dur: 12 });
    }
  }

  /** Found something: trot over and show it off. */
  present(x: number) {
    if (this.busyForNudge()) return;
    this.walkTo(x, { mode: 'present', dur: 3.4 });
  }

  /** Called back and forth too often: sit down, dizzy and grumpy. */
  refuse() {
    if (this.gone || ['held', 'fall', 'jump', 'leave'].includes(this.mode)) return;
    this.plan = null;
    this.set('dizzy', 5);
    this.say('grumpy', 4);
    this.env.sound('hiss');
  }

  /** Adopt a snapshot from the previous authority so the hand-off is seamless. */
  adopt(s: PetSnap, width: number, absH: number, perch: string | null) {
    this.x = s.x * width;
    this.facing = s.flip ? -1 : 1;
    this.pose = s.pose;
    this.plan = null;
    this.vx = 0;
    this.vy = 0;
    if (perch) {
      this.landOn(perch, absH);
      this.set('idle', 1);
    } else {
      this.perch = null;
      this.base = 0;
      this.y = absH;
      this.set(absH > 1 ? 'fall' : 'idle', 1);
    }
  }

  // ---------------------------------------------------------------------------
  // Brain
  // ---------------------------------------------------------------------------

  private reachableLedges(): LedgeView[] {
    const S = this.env.scale();
    const maxRise = this.env.groundH() * 0.85;
    return this.env.ledges().filter((l) => {
      if (l.id === this.perch) return false;
      if (l.x1 - l.x0 < this.catW * 1.3) return false;
      const rise = l.h - this.abs;
      if (rise > maxRise) return false;
      if (this.perch) {
        // hop between windows only when they are close
        const dx = this.x < l.x0 ? l.x0 - this.x : this.x > l.x1 ? this.x - l.x1 : 0;
        return dx < 420 * (S / 2) && Math.abs(rise) < 360 * (S / 2);
      }
      return true;
    });
  }

  /** Walk under a ledge, crouch, and jump up onto it. */
  private goClimb(l: LedgeView) {
    const S = this.env.scale();
    const lo = l.x0 + this.catW * 0.5;
    const hi = l.x1 - this.catW * 0.5;
    const landX = clamp(this.x + rnd(-80, 80) * S, lo, hi);
    if (this.perch) {
      // jump straight across from here
      this.plan = { mode: 'crouch', ledge: l.id, toX: landX };
      this.facing = landX >= this.x ? 1 : -1;
      this.set('crouch', 0.32);
      return;
    }
    const launch = clamp(landX + (landX > this.x ? -1 : 1) * rnd(20, 70) * S, this.catW, this.env.width() - this.catW);
    this.walkTo(launch, { mode: 'crouch', ledge: l.id, toX: landX }, Math.random() < 0.35);
  }

  private goDown() {
    const [a, b] = this.bounds();
    const S = this.env.scale();
    // walk to an edge, peek over it, then jump down
    const toRight = this.x - a > b - this.x ? false : true;
    const edge = toRight ? b : a;
    this.walkTo(edge, { mode: 'peek', dur: rnd(0.8, 1.6) });
    this.facing = toRight ? 1 : -1;
    void S;
  }

  private decide() {
    if (this.gone) return;
    const n = this.env.needs();
    const toys = this.env.toys();
    const hour = this.hour();
    const night = hour >= 0 && hour < 6;
    const midnight = hour >= 23 || hour < 2;
    const morning = hour >= 6 && hour < 10;
    const afternoon = hour >= 13 && hour < 16;
    const D = this.drives;
    const S = this.env.scale();
    const idle = this.env.userIdle();
    const cur = this.env.cursor();
    const onLedge = !!this.perch;
    const W0 = this.env.width();
    const find = (kinds: ToyKind[]) => {
      const c = toys.filter((t) => kinds.includes(t.kind));
      if (!c.length) return null;
      c.sort((a, b) => Math.abs(a.x - this.x) - Math.abs(b.x - this.x));
      return c[0];
    };
    const goTo = (t: ToyView, mode: Mode, dur: number, offset = 0.42) => {
      if (onLedge) return this.goDown();
      const side = t.x > this.x ? -1 : 1;
      this.toyId = t.id;
      const far = Math.abs(t.x - this.x) > 380 * (S / 1.4);
      // a food it hardly ever gets: sniff it suspiciously first
      if ((mode === 'eat' || mode === 'drink') && this.picky(t.kind) && n.fullness > 25) {
        this.toyId = t.id;
        return this.walkTo(t.x + side * this.catW * 0.5, { mode: 'sniff', dur: 1.6, toyId: t.id }, far);
      }
      this.walkTo(t.x + side * this.catW * offset, { mode, dur, toyId: t.id }, far || (n.energy > 40 && Math.random() < 0.3));
    };

    if (this.env.laser()) {
      if (onLedge) return this.dropFromHere(this.facing * 80);
      this.set('chase');
      return;
    }

    // A shared focus session: sit still by the lamp and keep them company.
    if (this.env.focus?.() && idle <= 300) {
      if (onLedge) return this.goDown();
      this.set('focus', rnd(20, 40));
      return;
    }

    // Eating and drinking are quiet, so they come before "quiet please": a cat
    // never goes thirsty just because you are in a call or a game.
    if (n.thirst < 45) {
      const m = find(['milk']);
      if (m) return goTo(m, 'drink', 3.2);
    }
    if (n.fullness < 50) {
      const f = find(['sushi', 'fish', 'cupcake']);
      if (f) return goTo(f, 'eat', 3.4);
    }
    const bw = this.env.bowls?.();
    if (bw && (!this.anchored || n.fullness < 30 || n.thirst < 30)) {
      if (n.thirst < 55 && bw.water.level > 3 && bw.water.out !== false) return this.goBowl('water');
      if (n.fullness < 55 && bw.food.level > 3 && bw.food.out !== false) return this.goBowl('food');
    }

    // Quiet please: a fullscreen game or film, or a call. Curl up by the edge and keep still.
    const q = this.env.quiet?.() ?? null;
    if (q) {
      if (onLedge && !this.anchored) return this.goDown();
      if (onLedge) {
        this.set('loaf', rnd(30, 60));
        return;
      }
      const edge = this.x < W0 / 2 ? this.catW * 0.9 : W0 - this.catW * 0.9;
      if (Math.abs(this.x - edge) > 40 * S) return this.walkTo(edge, { mode: 'loaf', dur: rnd(20, 40) });
      if (q === 'watch') {
        // watching along with you
        this.facing = this.x < W0 / 2 ? 1 : -1;
        this.set('loaf', rnd(30, 60));
      } else if (q === 'full' || n.energy < 80) {
        this.set('sleep', rnd(40, 90));
        this.env.setSleeping(true);
      } else this.set('loaf', rnd(30, 60));
      return;
    }

    // Nobody at the computer: find a cosy spot and sleep until they are back.
    if (idle > 300) {
      this.wasAway = true;
      const p = find(['pillow']);
      if (p && !onLedge && Math.random() < 0.6) return goTo(p, 'nap', rnd(40, 90), 0);
      this.set(onLedge ? 'loaf' : 'sleep', rnd(40, 90));
      this.say('zzz', 3);
      this.env.setSleeping(true);
      return;
    }

    const lowPower = this.env.lowPower?.() ?? false;
    if (n.energy < 18 || (night && n.energy < 60 && Math.random() < 0.5) || (lowPower && n.energy < 85 && Math.random() < 0.45)) {
      const p = find(['pillow']);
      if (p) return goTo(p, 'nap', rnd(25, 50), 0);
      const fire = find(['campfire']);
      if (fire) return goTo(fire, 'warm', rnd(20, 40), 0.62);
      this.set(onLedge ? 'loaf' : 'sleep', rnd(25, 60));
      this.env.setSleeping(true);
      return;
    }
    // the bowls (full ones were handled above)
    if (bw && !this.anchored) {
      // an empty bowl and a rumbling tummy: sit by it and stare at you
      if (Date.now() - this.lastBeg > 75_000 && !onLedge) {
        const empty = n.fullness < 32 && bw.food.level <= 3 && bw.food.out !== false ? 'food' : n.thirst < 32 && bw.water.level <= 3 && bw.water.out !== false ? 'water' : null;
        if (empty) {
          this.lastBeg = Date.now();
          const b = bw[empty];
          this.toyId = 'bowl:' + empty;
          this.walkTo(b.x + (b.x > this.x ? -1 : 1) * this.catW * 0.55, { mode: 'beg', dur: rnd(5, 8), toyId: this.toyId, off: 0.55 });
          return;
        }
      }
    }
    // Hungry or thirsty with nothing to eat: come and ask.
    if ((n.fullness < 30 || n.thirst < 30) && Date.now() - this.lastBeg > 60_000 && cur && !onLedge) {
      this.lastBeg = Date.now();
      this.walkTo(cur.x + (cur.x > this.x ? -1 : 1) * this.catW * 0.7, { mode: 'beg', dur: rnd(4, 6) });
      return;
    }
    // it has learned when you usually go to bed: past that, it yawns at you
    const rt = this.env.routine?.();
    if (rt?.known && rt.lateForYou && idle < 30 && cur && !onLedge && Date.now() - this.lastNudge > 25 * 60_000) {
      this.lastNudge = Date.now();
      this.walkTo(cur.x + (cur.x > this.x ? -1 : 1) * this.catW * 0.8, { mode: 'yawn', dur: 2.6 });
      this.say('think:sleep', 4);
      return;
    }
    // you have been hard at work for a while: it keeps you company quietly instead of asking for things
    const busy = this.env.busy?.() ?? 0;
    if (busy > 900 && !onLedge && Math.random() < 0.45) {
      const T = this.tr;
      const side = cur && cur.x > W0 / 2 ? 0.08 : 0.92;
      if (Math.random() < 0.5 + T.lazy * 0.3) this.walkTo(W0 * side + rnd(-30, 30) * S, { mode: T.lazy > 0.55 ? 'loaf' : 'sit', dur: rnd(25, 60) });
      else this.set('groom', rnd(3, 6));
      return;
    }
    // the computer is running hot: sprawl out somewhere warm
    if (this.env.warmPC?.() && !onLedge && Math.random() < 0.25) {
      this.sunny = false;
      this.set('flop', rnd(15, 35));
      return;
    }
    if (this.env.musicOn() && Math.random() < 0.3) {
      this.set('dance', rnd(4, 7));
      this.say('note', 2);
      return;
    }

    const W = this.env.width();
    const options: [number, () => void][] = [];
    // a new cat is shy; trust grows with care, and with it how close it gets
    const trust = this.env.trust?.() ?? 1;
    const near = trust === 0 ? 0.3 : trust === 2 ? 1.35 : 1;
    // in a good mood with you around: rolls over and shows its belly
    if (!onLedge && trust > 0 && n.happiness > 65 && D.affection > 50 && idle < 60) options.push([3 * near, () => this.set('belly', rnd(6, 10))]);
    const ledges = this.reachableLedges();
    const perchedFor = onLedge ? (performance.now() - this.perchSince) / 1000 : 0;

    // put up there by you: it stays, unless it really needs food or water
    if (this.anchored && (this.anchored !== this.perch || n.fullness < 20 || n.thirst < 20)) this.anchored = null;
    if (onLedge && this.anchored) {
      const sleepyUp = n.energy < 60 ? 14 : 4;
      options.push(
        [10, () => this.walkTo(this.x + rnd(-1, 1) * 90 * S, null)],
        [20, () => this.set('sit', rnd(5, 12))],
        [16, () => this.set('loaf', rnd(15, 40))],
        [sleepyUp, () => {
          this.set('sleep', rnd(30, 70));
          this.say('zzz', 3);
          this.env.setSleeping(true);
        }],
        [8, () => this.set('groom', rnd(3, 5))],
        [6, () => this.set('idle', rnd(2, 4))],
        [3, () => this.set('stretch', 1.4)]
      );
    } else if (onLedge && this.napWish) {
      // made it up onto your window: curl up there and keep you company
      this.napWish = false;
      if (n.energy < 45) {
        this.set('sleep', rnd(40, 90));
        this.say('zzz', 3);
        this.env.setSleeping(true);
      } else this.set('loaf', rnd(30, 70));
      return;
    } else if (onLedge) {
      options.push(
        [14, () => this.walkTo(this.x + rnd(-1, 1) * 160 * S, null)],
        [16, () => this.set('sit', rnd(4, 10))],
        [10, () => this.set('loaf', rnd(10, 30))],
        [6, () => this.set('idle', rnd(2, 4))],
        [Math.min(30, 4 + perchedFor / 4), () => this.goDown()],
        [3, () => this.set('stretch', 1.4)]
      );
      if (ledges.length) options.push([7, () => this.goClimb(pick(ledges))]);
    } else {
      this.napWish = false;
      const flag = this.env.flag?.() ?? null;
      const wx = this.env.weather?.() ?? null;
      // the other person is away: the cat naps more while it waits
      const sleepy = ((n.energy < 60 ? 9 : 2) * (afternoon && n.energy < 80 ? 2.2 : 1) * (flag === 'afk' ? 3 : 1)) * (0.5 + this.tr.lazy);
      if (wx === 'cold' || wx === 'rain') {
        options.push([wx === 'cold' ? 9 : 5, () => this.set('shiver', rnd(3, 5))]);
        const fire = find(['campfire']);
        if (fire) options.push([18, () => goTo(fire, 'warm', rnd(10, 20), 0.62)]);
      }
      if (wx === 'hot' && hour >= 11 && hour < 18) options.push([12, () => this.set('flop', rnd(12, 30))]);
      // they asked for hugs: come and sit close
      if (flag === 'hugs' && cur && Math.abs(cur.x - this.x) > 90 * S)
        options.push([12, () => this.walkTo(cur.x + (cur.x > this.x ? -1 : 1) * this.catW * 0.7, { mode: 'beg', dur: 3 })]);
      options.push(
        [22 * (0.6 + D.curiosity / 100), () => this.walkTo(this.x + rnd(-1, 1) * W * 0.35, null)],
        [9, () => this.walkTo(rnd(0.1, 0.9) * W, null, n.energy > 60)],
        [12, () => this.set('idle', rnd(2, 5))],
        [14, () => this.set('sit', rnd(4, 9))],
        [5 * (morning ? 3 : 1), () => this.set('stretch', 1.4)],
        [6, () => this.set('groom', rnd(2.5, 4.5))],
        [
          sleepy,
          () => {
            // afternoon naps are long, flat sun-naps
            this.sunny = afternoon;
            this.set('sleep', rnd(18, 45) * (afternoon ? 1.6 : 1));
            this.env.setSleeping(true);
          },
        ],
        // explore the screen edges
        [2 + D.curiosity / 25, () => this.goEdgePeek()],
        // something on its mind: sits and has a little think
        [Date.now() - this.lastThought > 120_000 ? 5 : 0, () => this.think(n)],
        [1 + D.curiosity / 40 + (D.play > 60 ? 2 : 0), () => this.goWallClimb()]
      );
      // a nap on top of the window you are working in, close to you
      const front = idle < 120 && n.energy < 75 ? ledges.find((l) => l.front && l.h > 80 * S) : undefined;
      if (front && trust > 0) options.push([(afternoon ? 9 : 4) * (n.energy < 45 ? 2 : 1) * near, () => {
        this.napWish = true;
        this.goClimb(front);
      }]);
      // pounce on a cursor that has been sitting still
      if (cur && cur.still > 10 && cur.h < 260 * S && Math.abs(cur.x - this.x) < 620 * (S / 1.4) && D.play > 35 && n.energy > 30) {
        options.push([
          6 + D.play / 10,
          () => {
            this.stalkX = cur.x;
            this.stalkH = Math.max(this.abs, cur.h);
            this.facing = cur.x >= this.x ? 1 : -1;
            this.set('stalk', rnd(1.2, 2));
          },
        ]);
      }
      // bored and playful: fetch the yarn and ask to play
      if (D.play > 75 && n.energy > 35 && Date.now() - this.lastSelfPlay > 3 * 60_000 && (!cur || cur.still > 8 || idle > 8)) {
        options.push([10, () => this.goFetchToy()]);
      }
      if (ledges.length) {
        // Cats like being up high, and especially on whatever you are using.
        const front = ledges.find((l) => l.front);
        options.push([(front ? 14 : 9) * (0.5 + D.curiosity / 70), () => this.goClimb(front && Math.random() < 0.6 ? front : pick(ledges))]);
      }
      const calmFlag = flag === 'studying';
      if (n.energy > 75 && Math.random() < 0.5 && !calmFlag && !lowPower) options.push([(3 + (D.play > 70 ? 4 : 0)) * (this.kitten ? 2.5 : 1) * (0.4 + this.tr.playful * 1.2), () => this.startZoomies()]);
      // kittens just have to bat at things
      if (this.kitten && n.energy > 40 && cur && Math.abs(cur.x - this.x) < 500 * S) options.push([5, () => this.walkTo(cur.x + (cur.x > this.x ? -1 : 1) * this.catW * 0.6, { mode: 'sniff', dur: 0.8 }, true)]);
      // the midnight crazies
      if (midnight && n.energy > 40 && !calmFlag && !lowPower) options.push([10, () => this.startZoomies()]);
      // Every so often, go and see the other person.
      // Left alone here while the other person is around: it wanders over to them.
      const wish = this.env.canVisit?.() && Date.now() - this.arrivedAt > 4 * 60_000 ? this.env.wanderWish?.() ?? 0 : 0;
      if (wish > 0) options.push([wish, () => this.wander()]);
      // Keep you company: wander over to where the mouse is resting.
      if (cur && cur.still > 3 && cur.h < 220 * S && Math.abs(cur.x - this.x) > 160 * S) {
        options.push([8 * near * (0.5 + D.affection / 60) * (this.clingy ? 1.5 : 1) * (0.4 + this.tr.cuddly * 1.2), () => this.walkTo(cur.x + (cur.x > this.x ? -1 : 1) * this.catW * 0.8, { mode: 'sit', dur: rnd(5, 10) })]);
      }
      // Ignored for a while, or just wanting love: ask for attention.
      if (cur && idle < 15 && (Date.now() - this.lastAttention > 20 * 60_000 || (D.affection > 80 && Date.now() - this.lastAttention > 90_000))) {
        options.push([
          12 * near,
          () => {
            this.lastAttention = Date.now();
            this.walkTo(cur.x + (cur.x > this.x ? -1 : 1) * this.catW * 0.7, { mode: 'beg', dur: 2.6 });
          },
        ]);
      }
    }

    const visit = onLedge ? [] : toys.filter((t) => t.kind !== 'cucumber' && t.kind !== 'splash');
    if (visit.length) options.push([24, () => this.visitToy(pick(visit))]);
    const total = options.reduce((s, o) => s + o[0], 0);
    let r = Math.random() * total;
    for (const [w, fn] of options) {
      r -= w;
      if (r <= 0) return fn();
    }
    options[0][1]();
  }

  private goToToy(t: ToyView, mode: Mode, dur: number, offset = 0.42) {
    if (this.perch) return this.goDown();
    const n = this.env.needs();
    const S = this.env.scale();
    const side = t.x > this.x ? -1 : 1;
    this.toyId = t.id;
    const far = Math.abs(t.x - this.x) > 380 * (S / 1.4);
    if ((mode === 'eat' || mode === 'drink') && this.picky(t.kind) && n.fullness > 25)
      return this.walkTo(t.x + side * this.catW * 0.5, { mode: 'sniff', dur: 1.6, toyId: t.id }, far);
    this.walkTo(t.x + side * this.catW * offset, { mode, dur, toyId: t.id }, far || (n.energy > 40 && Math.random() < 0.3));
  }

  /** Go and do the thing a toy is for. */
  private visitToy(t: ToyView) {
    const n = this.env.needs();
    const go = (m: Mode, d: number, o?: number) => this.goToToy(t, m, d, o);
    switch (t.kind) {
      case 'campfire':
        return go('warm', rnd(6, 11), 0.62);
      case 'pillow':
        return go(n.energy < 92 ? 'nap' : 'sit', n.energy < 50 ? rnd(40, 70) : rnd(18, 35), 0);
      case 'box':
        return go('box', rnd(8, 18), 0.95);
      case 'flower':
      case 'plant':
        return go('sniff', 1.6, 0.5);
      case 'yarn':
      case 'mouse':
        return go('play', rnd(4, 7), 0.5);
      case 'butterfly':
        return go('pounce', 0.5, 1.1);
      case 'sushi':
      case 'fish':
      case 'cupcake':
        // food put down for it always gets eaten: a full cat just takes its time
        return go('eat', n.fullness < 85 ? 3.4 : 4.4);
      case 'milk':
        return go('drink', n.thirst < 85 ? 3.2 : 4.2);
      default:
        return go('sit', rnd(3, 6), 0.6);
    }
  }

  /**
   * Something was just put down for it: ears up, and off it goes, even from a
   * nap. Returns false when it is busy (being carried, mid-air, eating...).
   */
  noticeToy(id: string): boolean {
    if (this.gone || ['held', 'fall', 'jump', 'land', 'leave', 'wallclimb', 'wallhang', 'wallslide', 'edgeout', 'bath', 'wet', 'shake', 'eat', 'drink', 'chase'].includes(this.mode)) return false;
    const t = this.env.toys().find((q) => q.id === id);
    if (!t || t.kind === 'cucumber' || t.kind === 'splash') return false;
    this.plan = null;
    this.env.setSleeping(false);
    this.sunny = false;
    const food = ['sushi', 'fish', 'cupcake', 'milk'].includes(t.kind);
    this.env.sound(food ? 'meow-happy' : 'chirp');
    if (food) this.say('love', 1.6);
    this.facing = t.x >= this.x ? 1 : -1;
    this.visitToy(t);
    return true;
  }

  /** Walk to a screen edge, slip half off it, then peek back in. */
  private goEdgePeek() {
    const W = this.env.width();
    const [a, b] = this.bounds();
    const right = this.x > W / 2 ? Math.random() < 0.75 : Math.random() < 0.25;
    this.walkTo(right ? b : a, { mode: 'edgeout', dur: right ? 1 : -1 });
  }

  /** Walk to a screen edge and climb up the side of the monitor. */
  private goWallClimb() {
    const W = this.env.width();
    const [a, b] = this.bounds();
    const right = this.x > W / 2;
    this.walkTo(right ? b : a, { mode: 'wallclimb', dur: right ? 1 : -1 }, true);
  }

  /** Bored: bring out the yarn (or find a toy), knock it to you, and wait. */
  private goFetchToy() {
    const W = this.env.width();
    this.lastSelfPlay = Date.now();
    const toys = this.env.toys().filter((t) => t.kind === 'yarn' || t.kind === 'mouse');
    let toy = toys.sort((p, q) => Math.abs(p.x - this.x) - Math.abs(q.x - this.x))[0];
    if (!toy && this.env.spawnToy) {
      // from the dock, in the middle of the screen
      const x = W / 2 + rnd(-60, 60);
      const id = this.env.spawnToy('yarn', x);
      toy = { id, kind: 'yarn', x, permanent: false };
    }
    if (!toy) return this.set('sit', 3);
    this.toyId = toy.id;
    const side = toy.x > this.x ? -1 : 1;
    this.say('!', 1);
    this.walkTo(toy.x + side * this.catW * 0.45, { mode: 'bat', toyId: toy.id }, true);
  }

  /** Small and wobbly: kittens trip over their own paws. */
  private get kitten() {
    return (this.env.size?.() ?? 1) < 0.75;
  }
  private tripResume: { toX: number; then?: Plan; run: boolean } | null = null;

  private trip() {
    const p = this.plan;
    this.tripResume = p?.toX != null && (p.mode === 'walk' || p.mode === 'run' || p.mode === 'zoomies') ? { toX: p.toX, then: p.then, run: p.mode !== 'walk' } : null;
    const zoom = this.mode === 'zoomies';
    this.plan = null;
    this.set('trip', 1.1);
    if (zoom && this.tripResume) this.tripResume.run = true;
    this.env.sound('thud');
  }

  private startZoomies() {
    this.zoomLeft = Math.floor(rnd(3, 6));
    this.say('!', 0.8);
    this.set('zoomies');
    this.plan = { mode: 'zoomies', toX: this.x < this.env.width() / 2 ? rnd(0.7, 0.92) * this.env.width() : rnd(0.08, 0.3) * this.env.width() };
  }

  private arrive() {
    const p = this.plan?.then;
    this.plan = null;
    if (!p) return this.set(Math.random() < 0.5 ? 'idle' : 'sit', rnd(2, 5));
    const toy = this.env.toys().find((t) => t.id === p.toyId);
    // the bowls are not toys: face the bowl and carry on
    const bowl = p.toyId?.startsWith('bowl:') ? this.env.bowls?.()?.[p.toyId.slice(5) as 'food' | 'water'] : undefined;
    if (p.toyId && !toy && !bowl) return this.set('idle', 1);
    if (toy) this.facing = toy.x >= this.x ? 1 : -1;
    else if (bowl) this.facing = bowl.x >= this.x ? 1 : -1;
    this.toyId = p.toyId ?? null;
    switch (p.mode) {
      case 'crouch': {
        const l = this.env.ledges().find((q) => q.id === p.ledge);
        if (!l) return this.set('idle', 1);
        this.plan = { mode: 'crouch', ledge: p.ledge, toX: p.toX };
        this.facing = (p.toX ?? l.x0) >= this.x ? 1 : -1;
        this.set('crouch', 0.36);
        return;
      }
      case 'peek':
        this.set('peek', p.dur ?? 1.2);
        this.say('?', 1);
        return;
      case 'beg': {
        const cur = this.env.cursor();
        if (cur) this.facing = cur.x >= this.x ? 1 : -1;
        this.set('beg', p.dur ?? 3);
        const n = this.env.needs();
        // a thought bubble says what it is asking for
        const want = n.fullness <= n.thirst ? (n.fullness < 45 ? 'food' : null) : n.thirst < 45 ? 'water' : null;
        this.say(want ? 'think:' + want : 'love', p.dur ?? 3);
        this.env.sound('meow');
        return;
      }
      case 'eat':
        this.set('eat', p.dur);
        this.say('yum', p.dur);
        this.env.sound('crunch');
        return;
      case 'drink':
        this.set('drink', p.dur);
        this.env.sound('lap');
        return;
      case 'nap':
        if (toy) this.x = toy.x;
        this.set('nap', p.dur);
        this.say('zzz', 3);
        this.env.setSleeping(true);
        return;
      case 'box':
        if (toy) this.jump(toy.x, 0, 46 * this.env.scale(), 0.55);
        this.plan = { mode: 'box', dur: p.dur, toyId: p.toyId };
        return;
      case 'pounce':
        if (toy) {
          this.sx = 1.12;
          this.sy = 0.86;
          this.plan = { mode: 'pounce', toyId: p.toyId };
          this.set('pounce', 0.45);
        }
        return;
      case 'play':
        this.hits = 0;
        this.set('play', p.dur);
        return;
      case 'sniff':
        this.set('sniff', p.dur);
        this.say('?', 1.2);
        return;
      case 'warm':
        this.set('warm', p.dur);
        this.say('warm', 2);
        return;
      case 'edgeout':
        this.leaveDir = (p.dur ?? 1) > 0 ? 1 : -1;
        this.facing = this.leaveDir;
        this.entering = true;
        this.set('edgeout');
        return;
      case 'wallclimb': {
        this.wallDir = (p.dur ?? 1) > 0 ? 1 : -1;
        this.facing = this.wallDir;
        const S = this.env.scale();
        this.climbH = rnd(140 * S, Math.min(this.env.groundH() * 0.62, 420 * S));
        this.entering = true;
        this.set('wallclimb');
        this.env.sound('jump');
        return;
      }
      case 'bat': {
        const t = this.env.toys().find((q) => q.id === p.toyId);
        if (!t) return this.set('idle', 1);
        const cur = this.env.cursor();
        const W = this.env.width();
        const m = this.catW / 2 + 4;
        const to = clamp(cur ? cur.x + (cur.x > t.x ? -1 : 1) * 50 * this.env.scale() : t.x + this.facing * 240, m, W - m);
        this.facing = to >= this.x ? 1 : -1;
        this.toyId = t.id;
        this.set('bat', 0.5);
        this.plan = { mode: 'bat', toyId: t.id, toX: to };
        return;
      }
      default:
        this.set(p.mode, p.dur ?? 3);
    }
  }

  // ---------------------------------------------------------------------------
  // Tick
  // ---------------------------------------------------------------------------

  /** Keep a perched cat on its window: ride along when it moves, fall when it goes. */
  private trackLedge() {
    if (!this.perch || this.mode === 'jump' || this.mode === 'fall' || this.mode === 'held') return;
    const all = this.env.ledges().filter((l) => l.id === this.perch);
    if (!all.length) {
      // the window it was napping on went away (minimized, closed): down it floats under a leaf
      const dozing = ['sleep', 'nap', 'loaf', 'sit'].includes(this.mode) && this.abs > 60 * this.env.scale();
      this.dropFromHere();
      if (dozing) {
        this.chute = true;
        this.say('?', 2);
      }
      return;
    }
    // the same window can have several visible pieces; stay on the one we are on
    let l = all.find((q) => this.x >= q.x0 - 4 && q.x1 + 4 >= this.x) ?? null;
    const moved = all[0];
    const dx0 = moved.x0 - this.lastLedgeX0;
    const dx1 = moved.x1 - this.lastLedgeX1;
    if (Math.abs(dx0 - dx1) < 3 && Math.abs(dx0) > 0.5 && all.length === 1) {
      // the whole window slid sideways: carry the cat along
      this.x += dx0;
      l = moved;
      // lean back against the way the window is going, just a touch
      this.rideTarget = clamp(-dx0 * 0.012, -0.1, 0.1);
      if (Math.abs(dx0) > 6) this.rideWobble = 0.4;
      // shaken back and forth: it digs its claws in, and a real shake knocks it off
      if (Math.abs(dx0) > 5) {
        const d = Math.sign(dx0);
        const now = performance.now();
        if (this.lastShakeDir && d !== this.lastShakeDir) this.shakeFlips.push(now);
        this.lastShakeDir = d;
        this.shakeFlips = this.shakeFlips.filter((t) => now - t < 1500);
        if (this.shakeFlips.length >= 3 && this.clingT <= 0) {
          this.clingT = 1.4;
          this.say('!', 1.2);
          if (!this.hushed) this.env.sound('meow-small');
        }
        if (this.shakeFlips.length >= 7 && this.grounded()) {
          this.shakeFlips = [];
          this.clingT = 0;
          this.anchored = null;
          this.say('?', 1.6);
          this.lastLedgeX0 = moved.x0;
          this.lastLedgeX1 = moved.x1;
          this.dropFromHere(dx0 * 25);
          this.spin = d * 4;
          return;
        }
      }
    }
    this.lastLedgeX0 = moved.x0;
    this.lastLedgeX1 = moved.x1;
    if (!l) return this.dropFromHere();
    const dh = l.h - this.base;
    if (Math.abs(dh) > 6) this.rideWobble = 0.4;
    this.base = l.h;
    if (this.base <= 2) {
      this.base = 0;
      this.perch = null;
    }
  }

  update(dt: number): PetSnap {
    dt = Math.min(dt, 0.05);
    const S = this.env.scale();
    const W = this.env.width();
    this.t += dt;
    this.animT += dt;
    if (this.moodT > 0) {
      this.moodT -= dt;
      if (this.moodT <= 0) this.mood = '';
    }
    this.wetCooldown -= dt;
    this.startleCooldown -= dt;
    this.rideWobble = Math.max(0, this.rideWobble - dt);
    this.clingT = Math.max(0, this.clingT - dt);
    if (this.clingT > 0 && !this.perch) this.clingT = 0;
    this.fx = '';
    this.trackLedge();

    // drives drift up over time and are worked off by what the cat does
    {
      const h = this.hour();
      const nightOwl = h >= 22 || h < 3;
      const T = this.tr;
      this.bumpDrive('play', dt * 0.09 * (nightOwl ? 1.6 : 1) * (0.5 + T.playful));
      this.bumpDrive('affection', dt * 0.05 * (this.clingy ? 1.6 : 1) * (0.5 + T.cuddly));
      this.bumpDrive('curiosity', dt * 0.07 * (0.5 + T.curious));
      if (['play', 'pounce', 'chase', 'zoomies', 'stalk', 'bat', 'wallclimb'].includes(this.mode)) this.bumpDrive('play', -dt * 5);
      if (this.mode === 'purr' || this.mode === 'happy') this.bumpDrive('affection', -dt * 10);
      if (['sniff', 'peek', 'edgepeek', 'wallhang', 'crouch'].includes(this.mode) || (this.perch && this.mode === 'walk')) this.bumpDrive('curiosity', -dt * 6);
    }

    // Welcome back after being away from the computer.
    const idle = this.env.userIdle();
    if (idle > 300 && !this.awaySince) this.awaySince = Date.now() - idle * 1000;
    if (this.wasAway && idle < 3) {
      this.wasAway = false;
      const away = this.awaySince ? (Date.now() - this.awaySince) / 1000 : 0;
      this.awaySince = 0;
      if (['sleep', 'nap', 'loaf', 'sit', 'idle'].includes(this.mode)) {
        this.plan = null;
        this.say('love', 2.5);
        this.env.sound('meow-happy');
        this.lastAttention = Date.now();
        const c = this.env.cursor();
        // gone for a good while: it comes trotting over to say hello (a sassy cat plays it cool)
        if (away > 1800 && c && !this.perch && Math.random() > this.tr.sassy * 0.6) {
          this.walkTo(c.x + (c.x > this.x ? -1 : 1) * this.catW * 0.7, { mode: 'greet', dur: 1.4 }, true);
        } else this.set('stretch', 1.4);
      }
    } else if (idle >= 3 && idle < 300) this.awaySince = 0;

    // Laser interrupts most things.
    const laser = this.env.laser();
    if (laser) this.lastLaser = performance.now();
    if (laser && !['held', 'fall', 'jump', 'chase', 'startled', 'land', 'crouch', 'leave', 'gone', 'wallclimb', 'wallhang', 'wallslide', 'edgeout'].includes(this.mode)) {
      this.plan = null;
      if (this.perch) this.dropFromHere(Math.sign(laser.x - this.x) * 120);
      else this.set('chase');
      this.say('!', 0.8);
    }

    this.urgeT -= dt;
    if (this.urgeT <= 0) {
      this.urgeT = 2.5;
      this.checkUrges();
    }

    // A fast-moving cursor nearby can set off the hunter.
    const cur = this.env.cursor();
    const toMeal = this.plan?.then?.mode === 'eat' || this.plan?.then?.mode === 'drink';
    if (cur && !laser && !this.still && !toMeal && ['idle', 'sit', 'walk'].includes(this.mode) && this.env.needs().energy > 35) {
      const d = Math.abs(cur.x - this.x);
      const dh = cur.h - this.abs;
      if (cur.speed > 900 && d < 260 * (S / 2) && dh > -20 && dh < 160 * (S / 2) && Math.random() < dt * 1.6) {
        this.plan = null;
        this.stalkX = cur.x;
        this.stalkH = Math.max(this.abs, cur.h);
        this.facing = cur.x >= this.x ? 1 : -1;
        this.set('stalk', rnd(0.6, 1.1));
        this.say('!', 0.7);
      }
    }

    // Chaos toys trigger when walking past (on the ground only).
    if ((this.mode === 'walk' || this.mode === 'run' || this.mode === 'chase' || this.mode === 'zoomies') && this.abs < 2) {
      for (const t of this.env.toys()) {
        const d = Math.abs(t.x - this.x);
        if (t.kind === 'cucumber' && d < this.catW * 0.85 && this.startleCooldown <= 0) {
          this.startleCooldown = 6;
          this.facing = t.x > this.x ? -1 : 1;
          this.plan = null;
          this.set('startled', 0.9);
          this.say('!', 1.2);
          this.env.sound('hiss');
          this.vy = 900 * (S / 2);
          this.env.feed({ happiness: -3 }, 1);
          break;
        }
        if (t.kind === 'splash' && d < this.catW * 0.35 && this.wetCooldown <= 0) {
          this.wetCooldown = 20;
          this.plan = null;
          this.set('wet', 5);
          this.say('grumpy', 5);
          this.env.sound('splash');
          this.env.feed({ happiness: -4 }, 1);
          break;
        }
      }
    }

    switch (this.mode) {
      case 'idle':
      case 'sit':
      case 'greet': {
        this.pose = this.mode === 'sit' ? 'sit' : 'stand';
        if (this.mode === 'greet') {
          const ph = this.t / 0.45;
          this.y = Math.max(0, Math.sin(Math.min(1, ph) * Math.PI) * 14 * S);
        }
        // watch the cursor when it is close
        if (cur && Math.abs(cur.x - this.x) < 340 * (S / 2) && Math.abs(cur.x - this.x) > 12 && this.t > 0.4) this.facing = cur.x >= this.x ? 1 : -1;
        if (this.t > this.dur) this.decide();
        break;
      }
      case 'loaf': {
        // tucked-in sleep on a window edge
        this.pose = 'sleep';
        this.sy = 1 + 0.02 * Math.sin(this.t * 2);
        this.fx = 'zzz';
        if (this.t > this.dur || (this.env.userIdle() < 2 && this.t > 6 && Math.random() < dt * 0.2)) {
          this.set('stretch', 1.4);
          this.env.setSleeping(false);
        }
        break;
      }
      case 'stretch': {
        const h = this.hour();
        this.pose = h >= 6 && h < 10 && this.t > this.dur * 0.3 && this.t < this.dur * 0.75 ? 'sit_happy' : 'stand';
        const k = Math.sin(Math.min(1, this.t / this.dur) * Math.PI);
        this.sx = 1 + 0.14 * k;
        this.sy = 1 - 0.12 * k;
        if (this.t > this.dur) this.decide();
        break;
      }
      case 'crouch': {
        // wiggle before a big jump
        this.pose = 'stand';
        this.sx = 1.1 + 0.03 * Math.sin(this.t * 40);
        this.sy = 0.86;
        if (this.t > this.dur) {
          const target = this.plan;
          this.plan = null;
          const l = this.env.ledges().find((q) => q.id === target?.ledge);
          if (!l) {
            this.set('idle', 1);
            break;
          }
          const tx = clamp(target?.toX ?? (l.x0 + l.x1) / 2, l.x0 + this.catW * 0.4, l.x1 - this.catW * 0.4);
          this.jumpTo2(tx, l.h, l.id);
        }
        break;
      }
      case 'peek': {
        this.pose = 'stand';
        this.sx = 1 + 0.03 * Math.sin(this.t * 14);
        this.rot = this.facing * 0.12;
        if (this.t > this.dur) {
          // pick a spot below: the ground, or a lower window
          const S2 = S / 2;
          const lower = this.env
            .ledges()
            .filter((l) => l.id !== this.perch && l.h < this.abs - 30 && this.x + this.facing * 120 * S2 > l.x0 && this.x + this.facing * 120 * S2 < l.x1);
          lower.sort((a, b) => b.h - a.h);
          const tx = clamp(this.x + this.facing * rnd(60, 140) * S2, this.catW, W - this.catW);
          if (lower.length && Math.random() < 0.5) this.jumpTo2(clamp(tx, lower[0].x0 + this.catW * 0.4, lower[0].x1 - this.catW * 0.4), lower[0].h, lower[0].id);
          else this.jumpTo2(tx, 0, null);
        }
        break;
      }
      case 'blinkback': {
        // eyes close slowly, stay shut a moment, open slowly: a cat's kiss
        const k = this.t / this.dur;
        this.pose = 'sit';
        this.look = k < 0.2 ? 'half' : k < 0.75 ? 'closed' : k < 0.9 ? 'half' : 'open';
        if (k > 0.35 && k - dt / this.dur <= 0.35) {
          this.say('love', 1.6);
          this.env.sound('purr');
        }
        if (cur) this.facing = cur.x >= this.x ? 1 : -1;
        if (this.t > this.dur) {
          this.look = null;
          this.set('sit', rnd(3, 6));
        }
        break;
      }
      case 'yawn': {
        const k = this.t / this.dur;
        this.pose = 'sit';
        this.look = k > 0.15 && k < 0.8 ? 'closed' : null;
        this.yawnOpen = k > 0.15 && k < 0.75 ? Math.sin(((k - 0.15) / 0.6) * Math.PI) : 0;
        this.sy = 1 + 0.05 * this.yawnOpen;
        if (this.t > this.dur) {
          this.look = null;
          this.yawnOpen = 0;
          this.set(Math.random() < 0.5 ? 'loaf' : 'sit', rnd(6, 12));
        }
        break;
      }
      case 'beg': {
        this.pose = 'sit';
        this.sy = 1 + 0.03 * Math.sin(this.t * 6);
        if (cur) this.facing = cur.x >= this.x ? 1 : -1;
        if (Math.floor(this.t / 1.6) !== Math.floor((this.t - dt) / 1.6)) this.env.sound('meow-small');
        // someone filled the bowl while it was asking: off it goes
        if (this.toyId?.startsWith('bowl:') && this.t > 0.6) {
          const which = this.toyId.slice(5) as 'food' | 'water';
          const b = this.env.bowls?.()?.[which];
          if (b && b.out !== false && b.level > 3) {
            this.goBowl(which);
            break;
          }
        }
        if (this.t > this.dur) this.set('sit', rnd(3, 6));
        break;
      }
      case 'stalk': {
        // butt wiggle, then pounce at the cursor
        this.pose = 'stand';
        this.sx = 1.12;
        this.sy = 0.84 + 0.03 * Math.sin(this.t * 30);
        if (this.t > this.dur) {
          const c = this.env.cursor();
          const tx = clamp(c ? c.x : this.stalkX, this.catW, W - this.catW);
          // land back on the same surface; a pounce is a hop, not a climb
          this.jump(tx, 0, clamp((c ? c.h : this.stalkH) - this.abs, 30 * S, 120 * S), 0.5);
          this.env.feed({ happiness: 3, energy: -1 }, 1);
          if (c) this.env.pawCursor?.(this.facing);
        }
        break;
      }
      case 'zoomies': {
        const to = this.plan?.toX ?? this.x;
        const dir = Math.sign(to - this.x);
        this.facing = dir >= 0 ? 1 : -1;
        if (this.kitten && this.abs < 2 && Math.abs(to - this.x) > 80 * S && Math.random() < dt * 0.15) {
          this.trip();
          break;
        }
        this.x += dir * Math.min(Math.abs(to - this.x), 190 * S * dt);
        this.pose = WALK[Math.floor(this.animT * 18) % 4];
        this.y = Math.abs(Math.sin(this.animT * 18 * Math.PI * 0.5)) * 4 * S;
        if (Math.random() < dt * 12) this.fx = 'dust';
        if (Math.abs(to - this.x) < 2) {
          this.zoomLeft--;
          if (this.zoomLeft <= 0) {
            this.y = 0;
            this.plan = null;
            this.set('sit', rnd(3, 5));
            this.env.feed({ energy: -6, happiness: 4 }, 2);
          } else {
            this.plan = { mode: 'zoomies', toX: this.x < W / 2 ? rnd(0.65, 0.95) * W : rnd(0.05, 0.35) * W };
            const h = this.hour();
            const wild = h >= 23 || h < 2;
            if (wild && (this.x < W * 0.12 || this.x > W * 0.88)) {
              // leap at the screen edge and kick off it
              this.jump(this.x - this.facing * 70 * S, 0, 110 * S, 0.6);
              this.say('!', 0.6);
            } else if (Math.random() < 0.4) this.jump(this.x + this.facing * 30 * S, 0, 30 * S, 0.35);
          }
        }
        break;
      }
      case 'leave': {
        const run = (this.plan?.dur ?? 0) > 0;
        const speed = (run ? 210 : 30) * S;
        this.facing = this.leaveDir;
        this.x += this.leaveDir * speed * dt;
        const fps = run ? 13 : 7;
        this.pose = WALK[Math.floor(this.animT * fps) % 4];
        this.y = run ? Math.abs(Math.sin(this.animT * fps * Math.PI * 0.5)) * 3 * S : 0;
        if ((this.leaveDir > 0 && this.x > W + this.catW * 0.7) || (this.leaveDir < 0 && this.x < -this.catW * 0.7)) {
          this.gone = true;
          this.plan = null;
          this.y = 0;
          this.set('gone');
        }
        break;
      }
      case 'gone':
        this.pose = 'sit';
        break;
      case 'soap': {
        // not thrilled, but it puts up with it
        this.pose = 'sit';
        this.x += Math.sin(this.t * 30) * 0.25;
        this.sy = 1 - 0.02 * Math.abs(Math.sin(this.t * 6));
        if (this.t > this.dur) {
          this.say('!', 1);
          this.set('shake', 0.8);
        }
        break;
      }
      case 'treat': {
        this.pose = 'sit_happy';
        this.sy = 1 - 0.03 * Math.abs(Math.sin(this.t * 12));
        if (this.t > this.dur) this.set('happy', 1.4);
        break;
      }
      case 'belly': {
        this.pose = 'belly';
        if (this.t > this.dur) {
          this.set('sit', rnd(2, 4));
          this.env.sound('meow-small');
        }
        break;
      }
      case 'grab': {
        this.pose = 'belly';
        this.x += Math.sin(this.t * 40) * 0.6;
        if (this.t > this.dur) {
          this.say('!', 1.2);
          this.set('sit', rnd(1.5, 3));
        }
        break;
      }
      case 'bath': {
        this.pose = 'sit';
        this.sy = 1 - 0.04 * Math.abs(Math.sin(this.t * 5));
        this.x += Math.sin(this.t * 33) * 0.4;
        this.fx = 'bath';
        if (this.t > this.dur) this.set('wet', 1.4);
        break;
      }
      case 'shiver': {
        this.pose = 'sit';
        const k = Math.sin(this.t * 46);
        this.rot = k * 0.025;
        this.sx = 1 - 0.025 * Math.abs(k);
        this.sy = 0.97;
        this.fx = 'shiver';
        if (this.t > this.dur) this.decide();
        break;
      }
      case 'flop': {
        this.pose = 'sleep';
        this.y = 0;
        this.sx = 1.18;
        this.sy = 0.8 + 0.015 * Math.sin(this.t * 1.6);
        this.fx = 'hot';
        if (this.t > this.dur) {
          this.set('stretch', 1.4);
          this.env.sound('meow-small');
        }
        break;
      }
      case 'focus': {
        this.pose = 'sit';
        this.y = 0;
        this.fx = 'focus';
        if (this.t > this.dur) {
          if (this.env.focus?.() && Math.random() < 0.7) this.set(Math.random() < 0.25 ? 'groom' : 'focus', rnd(3, 30));
          else this.decide();
        }
        break;
      }
      case 'present': {
        if (this.t < dt * 1.5) {
          this.say('love', 2.6);
          this.env.sound('meow-happy');
        }
        this.pose = this.t < 1.6 ? 'sit_happy' : 'sit';
        this.y = this.t < 0.35 ? Math.sin((this.t / 0.35) * Math.PI) * 10 * S : 0;
        if (this.t > this.dur) this.decide();
        break;
      }
      case 'purr': {
        // eyes closed, chin up, a fast little rumble
        this.pose = 'sit_happy';
        this.sy = 1 + 0.018 * Math.sin(this.t * (this.clingy ? 30 : 22));
        this.fx = 'purr';
        if (cur) this.facing = cur.x >= this.x ? 1 : -1;
        // leans into the hand
        if (cur) this.rot += (clamp((cur.x - this.x) / this.catW, -1, 1) * 0.07 - this.rot) * Math.min(1, dt * 6);
        if (Math.floor(this.t / 3) !== Math.floor((this.t - dt) / 3)) {
          this.env.feed({ happiness: 3 }, 1);
          this.env.sound('purr');
        }
        if (performance.now() > this.strokeUntil && this.t > this.dur) {
          this.say('love', 1.6);
          this.set('sit', rnd(2, 4));
        }
        break;
      }
      case 'groom': {
        this.pose = 'sit_happy';
        this.fx = 'groom';
        this.rot = Math.sin(this.t * 4) * 0.035;
        if (this.t > this.dur) this.decide();
        break;
      }
      case 'shake': {
        this.pose = 'stand';
        this.x += Math.sin(this.t * 70) * 1.6;
        this.sx = 1 + 0.05 * Math.sin(this.t * 70);
        this.fx = 'shake';
        if (this.t > this.dur) this.walkTo(this.x - this.facing * 140 * S, null);
        break;
      }
      case 'bat': {
        // a quick swipe that sends the toy towards the person
        this.pose = this.t < 0.18 ? 'jump' : 'stand';
        this.sx = this.t < 0.18 ? 0.94 : 1.04;
        if (this.t > 0.18 && this.t - dt <= 0.18 && this.toyId && this.plan?.toX != null) {
          this.env.moveToy(this.toyId, this.plan.toX, true);
          this.env.sound('pop');
        }
        if (this.t > this.dur) {
          const to = this.plan?.toX ?? this.x;
          const t = this.toyId;
          this.plan = null;
          // trot after it and wait to see if you throw it
          this.walkTo(to - this.facing * this.catW * 0.9, { mode: 'wait', dur: 10, toyId: t ?? undefined });
        }
        break;
      }
      case 'wait': {
        this.pose = 'sit';
        const toy = this.env.toys().find((q) => q.id === this.toyId);
        if (this.t < dt * 2 && toy) this.waitToyX = toy.x;
        if (cur) this.facing = cur.x >= this.x ? 1 : -1;
        this.sy = 1 + 0.025 * Math.sin(this.t * 7);
        if (Math.floor(this.t / 2.6) !== Math.floor((this.t - dt) / 2.6)) {
          this.say('!', 0.8);
          this.env.sound('meow-small');
        }
        if (toy && Math.abs(toy.x - this.waitToyX) > 60) {
          // you threw it: chase it down
          this.say('!', 0.8);
          this.walkTo(toy.x + (toy.x > this.x ? -1 : 1) * this.catW * 0.5, { mode: 'play', dur: rnd(4, 7), toyId: toy.id }, true);
          this.bumpDrive('affection', -15);
          break;
        }
        if (!toy || this.t > this.dur) {
          this.say('?', 1.4);
          this.set('sit', rnd(2, 4));
        }
        break;
      }
      case 'edgeout': {
        // slip off the edge until only the front half shows
        const speed = 30 * S;
        this.x += this.leaveDir * speed * dt;
        this.pose = WALK[Math.floor(this.animT * 7) % 4];
        const out = this.leaveDir > 0 ? W + this.catW * 0.1 : -this.catW * 0.1;
        if ((this.leaveDir > 0 && this.x >= out) || (this.leaveDir < 0 && this.x <= out)) {
          this.x = out;
          this.facing = this.leaveDir > 0 ? -1 : 1;
          this.set('edgepeek', rnd(2.5, 5));
        }
        break;
      }
      case 'edgepeek': {
        // half hidden behind the bezel, watching the cursor
        this.entering = true;
        this.pose = 'stand';
        this.rot = this.facing * 0.1 * Math.sin(Math.min(1, this.t * 2) * Math.PI * 0.5);
        if (Math.random() < dt * 0.5) this.say('?', 0.8);
        if (this.t > this.dur) {
          const [a, b] = this.bounds();
          this.walkTo(this.leaveDir > 0 ? b - rnd(40, 160) * S : a + rnd(40, 160) * S, null);
          this.entering = true;
        }
        break;
      }
      case 'wallclimb': {
        // up the side of the monitor, paws on the bezel
        this.x = this.wallDir > 0 ? W - 3 : 3;
        this.facing = this.wallDir;
        this.base = 0;
        this.perch = null;
        this.y = Math.min(this.climbH, this.y + 52 * S * dt);
        this.pose = WALK[Math.floor(this.animT * 9) % 4];
        this.rot = -this.facing * Math.PI / 2;
        if (this.y >= this.climbH) this.set('wallhang', rnd(1.2, 2.6));
        break;
      }
      case 'wallhang': {
        this.x = this.wallDir > 0 ? W - 3 : 3;
        this.pose = 'stand';
        this.rot = -this.facing * Math.PI / 2;
        this.sx = 1 + 0.02 * Math.sin(this.t * 8);
        if (this.t > this.dur) {
          this.vy = 0;
          this.set('wallslide');
          this.say('!', 0.8);
        }
        break;
      }
      case 'wallslide': {
        // claws squeaking down the bezel
        this.x = this.wallDir > 0 ? W - 3 : 3;
        this.vy = Math.max(this.vy - 900 * (S / 2) * dt, -360 * S);
        this.y = Math.max(0, this.y + this.vy * dt);
        this.pose = 'jump';
        this.rot = -this.facing * Math.PI / 2;
        this.sx = 0.96;
        if (Math.random() < dt * 10) this.fx = 'dust';
        if (this.y <= 0) {
          this.y = 0;
          this.vy = 0;
          const [a, b] = this.bounds();
          this.x = this.wallDir > 0 ? b : a;
          this.facing = this.wallDir > 0 ? -1 : 1;
          this.entering = false;
          this.set('land', 0.32);
          this.env.sound('land');
          this.fx = 'dust';
        }
        break;
      }
      case 'dizzy': {
        this.pose = 'sit';
        this.rot = Math.sin(this.t * 7) * 0.08;
        this.fx = 'dizzy';
        if (this.t > this.dur) this.decide();
        break;
      }
      case 'walk':
      case 'run': {
        const chonk = this.env.chonk?.() ?? 0;
        const speed = (this.mode === 'run' ? 100 : 36) * S * (1 - 0.22 * chonk);
        // heading for something: follow it if it is moved, give up if it is taken away
        const goal = this.plan?.then;
        if (goal?.toyId && this.plan && !goal.ledge) {
          const eating = goal.mode === 'eat' || goal.mode === 'drink';
          const tx = this.targetX(goal.toyId, eating);
          if (tx == null) {
            this.plan = null;
            this.toyId = null;
            this.say('?', 1.2);
            this.set('idle', rnd(0.6, 1.2));
            break;
          }
          const off = goal.off ?? 0.45;
          const side = tx > this.x ? -1 : 1;
          const [a, b] = this.bounds();
          const want = clamp(tx + side * this.catW * off, a, Math.max(a, b));
          if (Math.abs(want - (this.plan.toX ?? want)) > 2) this.plan.toX = want;
          // a long way to go now: break into a trot
          if (this.mode === 'walk' && Math.abs(want - this.x) > 420 * (S / 1.4) && eating) this.set('run');
        }
        const to = this.plan?.toX ?? this.x;
        const dir = Math.sign(to - this.x);
        this.facing = dir >= 0 ? 1 : -1;
        this.x += dir * Math.min(Math.abs(to - this.x), speed * dt);
        const fps = this.mode === 'run' ? 13 : 7;
        this.pose = WALK[Math.floor(this.animT * fps) % 4];
        if (this.mode === 'run') this.y = Math.abs(Math.sin(this.animT * fps * Math.PI * 0.5)) * 3 * S;
        else this.y = 0;
        // a well-fed cat waddles
        if (chonk > 0.2) this.rot = chonk * 0.055 * Math.sin(this.animT * fps * Math.PI * 0.5);
        if (Math.abs(to - this.x) < 1) {
          this.y = 0;
          this.arrive();
        } else if (this.kitten && Math.abs(to - this.x) > 60 * S && Math.random() < dt * (this.mode === 'run' ? 0.12 : 0.02)) this.trip();
        break;
      }
      case 'trip': {
        // paws tangle, nose in the floor, a little roll, then up again as if nothing happened
        const k = this.t / this.dur;
        if (k < 0.3) {
          this.pose = 'crouch';
          this.x += this.facing * (1 - k / 0.3) * 60 * S * dt;
          this.rot = this.facing * 0.5 * (k / 0.3);
        } else if (k < 0.6) {
          this.pose = 'belly';
          this.rot = this.facing * 0.5 * (1 - (k - 0.3) / 0.3);
        } else {
          this.pose = 'sit';
          this.rot = Math.sin(this.t * 22) * 0.06 * (1 - k);
        }
        if (k >= 1) {
          this.rot = 0;
          const r = this.tripResume;
          this.tripResume = null;
          if (r && Math.random() < 0.7) this.walkTo(r.toX, r.then ?? null, r.run);
          else this.set(Math.random() < 0.5 ? 'groom' : 'sit', rnd(1.2, 2.5)); // nobody saw that
        }
        break;
      }
      case 'chase': {
        const l = this.env.laser();
        if (!l) {
          if (performance.now() - this.lastLaser > 600) {
            this.set('sit', 2);
            this.say('?', 1.2);
          }
          this.pose = 'stand';
          break;
        }
        const d = l.x - this.x;
        this.facing = d >= 0 ? 1 : -1;
        const near = Math.abs(d) < this.catW * 0.5;
        const reach = Math.min(this.env.groundH() * 0.6, 340 * S);
        if (near && l.y > 18 * S && l.y < reach) {
          this.jump(l.x, 0, l.y, clamp(0.45 + l.y / (900 * S), 0.45, 0.85));
          this.plan = { mode: 'chase' };
          break;
        }
        if (Math.abs(d) > 6) {
          const speed = 120 * S;
          this.x += Math.sign(d) * Math.min(Math.abs(d), speed * dt);
          this.pose = WALK[Math.floor(this.animT * 15) % 4];
          this.y = Math.abs(Math.sin(this.animT * 15 * Math.PI * 0.5)) * 3 * S;
        } else {
          this.pose = 'stand';
          this.y = 0;
          this.sx = 1.06;
          this.sy = 0.94;
          // dot out of reach: stare up and chatter
          if (l.y >= reach && Math.random() < dt * 0.6) this.say('!', 0.6);
        }
        break;
      }
      case 'jump': {
        const k = Math.min(1, this.t / this.dur);
        const e = k; // linear x, parabolic y
        this.x = this.jumpFrom.x + (this.jumpTo.x - this.jumpFrom.x) * e;
        this.y = this.jumpFrom.y + (this.jumpTo.y - this.jumpFrom.y) * k + Math.sin(k * Math.PI) * this.jumpH;
        this.base = 0;
        this.pose = 'jump';
        this.rot = this.catchFlip ? k * Math.PI * 2 * this.facing : (k - 0.5) * 0.35 * this.facing;
        if (k > 0.15 && k < 0.85) this.sy = 1.06;
        if (this.catchId && k >= 0.5) {
          // got it!
          const id = this.catchId;
          this.catchId = null;
          if (this.env.toys().some((q) => q.id === id)) {
            this.env.consumeToy(id);
            this.env.feed({ fullness: 12, happiness: 8 }, 4);
            this.say('love', 1.6);
            if (!this.hushed) this.env.sound('meow-happy');
          }
        }
        if (k >= 1) {
          // the target window may have moved or closed mid-air
          const target = this.jumpLedge ? this.env.ledges().find((q) => q.id === this.jumpLedge && this.x >= q.x0 - 6 && this.x <= q.x1 + 6) : null;
          if (this.jumpLedge && !target) {
            this.jumpLedge = null;
            this.vx = (this.jumpTo.x - this.jumpFrom.x) * 0.6;
            this.vy = 0;
            this.set('fall');
            break;
          }
          this.landOn(target ? target.id : null, target ? target.h : 0);
          this.jumpLedge = null;
          const next = this.plan;
          this.plan = null;
          if (next?.mode === 'leave') {
            this.facing = this.leaveDir;
            this.plan = next;
            this.set('leave');
            break;
          }
          if (next?.mode === 'box') {
            this.set('box', next.dur ?? 10);
            this.toyId = next.toyId ?? null;
            this.env.sound('thud');
          } else {
            this.set('land', 0.28);
            this.env.sound('land');
            if (next?.mode === 'chase') this.plan = { mode: 'chase' };
          }
        }
        break;
      }
      case 'held': {
        // dangling from your hands: it swings the opposite way you move it
        this.pose = this.t > 0.6 && this.drives.affection > 55 ? 'carry_happy' : 'carry';
        // swings from your hand: the legs trail behind the way you move it
        const target = clamp(this.vx * 0.00032, -0.5, 0.5);
        this.vx *= Math.exp(-dt * 6);
        this.heldSpin += (target - this.rot) * dt * 90 - this.heldSpin * dt * 9;
        this.rot += this.heldSpin * dt;
        this.sx = 1 + Math.sin(this.t * 2.2) * 0.012;
        this.sy = 1 - Math.sin(this.t * 2.2) * 0.012;
        break;
      }
      case 'fall': {
        const g = 2600 * (S / 2);
        const prev = this.y;
        this.vy -= g * dt;
        if (this.chute) {
          // drifting down under the leaf, swaying side to side
          this.vy = Math.max(this.vy, -95 * (S / 1.4));
          this.vx = Math.cos(this.t * 2.1) * 55 * (S / 1.4);
          this.spin = 0;
        }
        this.x += this.vx * dt;
        this.y += this.vy * dt;
        this.vx *= 0.995;
        this.base = 0;
        const m = this.catW / 2 + 4;
        const wallHit = (v: number) => {
          if (Math.abs(v) > 500) {
            this.env.sound('thud');
            this.fx = 'dust';
            this.sx = 0.8;
          }
          this.spin = -this.spin * 0.7 + (Math.random() - 0.5) * 3;
        };
        // thrown hard at a side edge with the partner online: it sails right
        // through to their screen
        if (!this.exiting && Math.abs(this.vx) > 1100 && (this.x < m || this.x > W - m) && Math.sign(this.vx) === (this.x < m ? -1 : 1) && this.env.canExit?.()) {
          this.exiting = this.x < m ? -1 : 1;
          this.env.sound('whoosh');
        }
        // flying in from the partner's side: no wall until it is all the way in
        if (this.flyIn && this.x > m && this.x < W - m) this.flyIn = 0;
        if (this.exiting) {
          if ((this.exiting > 0 && this.x > W + this.catW * 0.8) || (this.exiting < 0 && this.x < -this.catW * 0.8)) {
            this.exitHow = 'fling';
            this.exiting = 0;
            this.gone = true;
            this.plan = null;
            this.spin = 0;
            this.rot = 0;
            this.y = 0;
            this.set('gone');
            break;
          }
        } else if (!this.flyIn) {
          if (this.x < m) {
            this.x = m;
            wallHit(this.vx);
            this.vx = Math.abs(this.vx) * 0.62;
          }
          if (this.x > W - m) {
            this.x = W - m;
            wallHit(this.vx);
            this.vx = -Math.abs(this.vx) * 0.62;
          }
        }
        // the top of the screen is a wall too
        const ceil = this.env.groundH() - 50 * S;
        if (this.y > ceil && this.vy > 0) {
          this.y = ceil;
          wallHit(this.vy);
          this.vy = -this.vy * 0.5;
        }
        this.pose = 'jump';
        if (Math.abs(this.vx) > 40) this.facing = this.vx > 0 ? 1 : -1;
        if (this.chute) this.rot = Math.sin(this.t * 2.1) * 0.16;
        else if (this.spin) {
          this.rot += this.spin * dt;
          this.spin *= 1 - dt * 0.6;
        } else this.rot = clamp(this.vx * 0.0004, -0.6, 0.6);
        // land on a window edge on the way down
        if (this.vy < 0 && !this.exiting) {
          for (const l of this.env.ledges()) {
            if (prev >= l.h - 1 && this.y <= l.h && this.x > l.x0 + 6 && this.x < l.x1 - 6) {
              this.landOn(l.id, l.h);
              this.vx = 0;
              this.vy = 0;
              this.set('land', 0.32);
              this.env.sound('land');
              this.fx = 'dust';
              break;
            }
          }
          if (this.mode !== 'fall') break;
        }
        if (this.y <= 0 && this.exiting) {
          // skids along and out, never stopping short of the edge
          this.y = 0;
          this.vy = Math.max(-this.vy * 0.35, 220);
          if (Math.abs(this.vx) < 700 * (S / 2)) this.vx = this.exiting * 700 * (S / 2);
        } else if (this.y <= 0) {
          const impact = -this.vy;
          this.y = 0;
          if (impact > 700 * (S / 2)) {
            // bounce, and keep tumbling a little
            this.vy = impact * 0.42;
            this.vx *= 0.7;
            this.spin = this.spin * 0.6 + this.vx * 0.002;
            this.env.sound('land');
            this.fx = 'dust';
          } else {
            const wasTumbling = Math.abs(this.spin) > 2 || Math.abs(this.vx) > 600;
            this.vy = 0;
            this.vx = 0;
            this.spin = 0;
            this.landOn(null, 0);
            this.env.sound('land');
            this.fx = 'dust';
            if (wasTumbling && this.fearless) {
              // an old hand at being thrown: lands on its feet, pleased
              this.set('land', 0.32);
              this.say('love', 1.2);
            } else if (wasTumbling) {
              this.set('dizzy', 1.8);
              this.say('?', 1.4);
            } else this.set('land', 0.32);
          }
        }
        break;
      }
      case 'land': {
        const k = this.t / this.dur;
        this.pose = 'stand';
        this.sx = 1 + 0.18 * Math.sin(k * Math.PI);
        this.sy = 1 - 0.16 * Math.sin(k * Math.PI);
        if (k >= 1) {
          if (this.plan?.mode === 'chase' && this.env.laser()) {
            this.plan = null;
            this.set('chase');
          } else {
            this.plan = null;
            this.set('idle', rnd(0.8, 2));
          }
        }
        break;
      }
      case 'startled': {
        this.pose = 'jump';
        this.vy -= 2600 * (S / 2) * dt;
        this.y = Math.max(0, this.y + this.vy * dt);
        this.x += (Math.random() - 0.5) * 2;
        // fur puffed out
        this.sx = 1.14;
        this.sy = 1.12;
        if (this.t > this.dur && this.y <= 0) {
          this.y = 0;
          this.vy = 0;
          this.walkTo(this.x + this.facing * W * 0.25, null, true);
        }
        break;
      }
      case 'wet': {
        this.pose = 'sit';
        this.x += Math.sin(this.t * 60) * (this.t % 1.2 < 0.35 ? 1.2 : 0);
        this.fx = 'drip';
        if (this.t > this.dur) this.set('shake', 0.9);
        break;
      }
      case 'eat':
      case 'drink': {
        this.pose = 'eat';
        this.sy = 1 - 0.03 * Math.abs(Math.sin(this.t * 7));
        this.fx = this.mode === 'eat' ? 'crumbs' : 'drops';
        // the bowl was moved or put away mid-meal: follow it, or stop
        if (this.toyId?.startsWith('bowl:')) {
          const bx = this.targetX(this.toyId, false);
          if (bx == null) {
            this.toyId = null;
            this.say('?', 1.4);
            this.set('sit', rnd(1.5, 3));
            break;
          }
          if (Math.abs(bx - this.x) > this.catW * 0.95) {
            const which = this.toyId.slice(5) as 'food' | 'water';
            this.goBowl(which);
            break;
          }
          this.facing = bx >= this.x ? 1 : -1;
        }
        if (Math.floor(this.t / 1.1) !== Math.floor((this.t - dt) / 1.1)) this.env.sound(this.mode === 'eat' ? 'crunch' : 'lap');
        if (this.t > this.dur && this.toyId?.startsWith('bowl:')) {
          const which = this.toyId.slice(5) as 'food' | 'water';
          const n = this.env.needs();
          const need = which === 'food' ? 100 - n.fullness : 100 - n.thirst;
          // one bowl point is worth about one and a half points of tummy
          const got = this.env.eatBowl?.(which, Math.max(8, need / 1.5)) ?? 0;
          if (got > 0) {
            if (which === 'food') {
              this.env.feed({ fullness: got * 1.5, happiness: 4 }, 4);
              this.env.grow?.(got / 40);
              this.env.learn?.('food', 'kibble');
            } else this.env.feed({ thirst: got * 1.5, happiness: 2 }, 2);
            this.say('love', 1.4);
            // licks the bowl clean when it finished it
            if (Math.random() < 0.45) this.set('groom', rnd(2.5, 4));
            else this.set('sit', rnd(2, 4));
          } else {
            this.say('?', 1.6);
            this.set('beg', rnd(3, 5));
          }
          this.toyId = null;
          break;
        }
        if (this.t > this.dur) {
          const toy = this.env.toys().find((x) => x.id === this.toyId);
          // what it gets depends on what was in the bowl, not on how it was eaten
          const kind = toy?.kind ?? (this.mode === 'drink' ? 'milk' : 'fish');
          if (kind === 'milk') this.env.feed({ thirst: 45, happiness: 4 }, 4);
          else if (kind === 'cupcake') this.env.feed({ fullness: 18, energy: 14, happiness: 8 }, 5);
          else this.env.feed({ fullness: 32, happiness: 5 }, 5);
          if (toy && !toy.permanent) this.env.consumeToy(toy.id);
          this.env.learn?.('food', kind);
          this.say('love', 1.6);
          if (Math.random() < 0.45) this.set('groom', rnd(2.5, 4));
          else this.set('sit', rnd(2, 4));
          this.toyId = null;
        }
        break;
      }
      case 'warm': {
        this.pose = 'sit';
        this.fx = 'warm';
        if (Math.floor(this.t / 3) !== Math.floor((this.t - dt) / 3)) this.env.feed({ happiness: 3 }, 1);
        if (this.t > this.dur) this.decide();
        break;
      }
      case 'nap':
      case 'sleep': {
        this.pose = 'sleep';
        this.y = this.mode === 'nap' ? 7 * S : 0;
        this.sy = (this.sunny && this.mode === 'sleep' ? 0.9 : 1) + 0.025 * Math.sin(this.t * 2.2);
        if (this.sunny && this.mode === 'sleep') this.sx = 1.08;
        this.fx = 'zzz';
        // a nap on the pillow really recharges it; any sleep helps a little
        if (Math.floor(this.t / 2) !== Math.floor((this.t - dt) / 2)) this.env.feed(this.mode === 'nap' ? { energy: 1.6, happiness: 0.4 } : { energy: 0.5 }, 0);
        const n = this.env.needs();
        const away = this.env.userIdle() > 300;
        if ((this.t > this.dur && !away) || (n.energy > 96 && this.t > 8 && !away)) {
          this.y = 0;
          this.env.setSleeping(false);
          this.set('stretch', 1.4);
          this.env.sound('meow-small');
        }
        break;
      }
      case 'box': {
        this.pose = 'sit';
        this.y = 0;
        const toy = this.env.toys().find((x) => x.id === this.toyId);
        if (toy) this.x = toy.x;
        if (!toy || this.t > this.dur) {
          this.jump(this.x + this.facing * this.catW * 1.1, 0, 40 * S, 0.5);
          this.toyId = null;
        }
        break;
      }
      case 'sniff': {
        this.pose = 'stand';
        this.bumpDrive('curiosity', -dt * 4);
        this.sx = 1 + 0.03 * Math.sin(this.t * 18);
        if (this.t > this.dur) {
          const toy = this.env.toys().find((x) => x.id === this.toyId);
          const food = toy && ['sushi', 'fish', 'cupcake', 'milk'].includes(toy.kind);
          if (food && toy) {
            // picky: give it a go, or walk off unimpressed
            if (Math.random() < 0.85) {
              this.set(toy.kind === 'milk' ? 'drink' : 'eat', 3.2);
              this.say('?', 1);
            } else {
              this.say('grumpy', 1.6);
              this.walkTo(this.x - this.facing * this.catW * 1.6, null);
            }
            break;
          }
          if (toy?.kind === 'flower' || Math.random() < 0.3) {
            this.set('sneeze', 0.8);
            this.env.sound('sneeze');
          } else this.decide();
        }
        break;
      }
      case 'sneeze': {
        this.pose = 'stand';
        const k = this.t / this.dur;
        if (k > 0.35 && k < 0.6) {
          this.sx = 0.9;
          this.sy = 1.12;
          this.fx = 'puff';
          this.say('!', 0.6);
        }
        if (k >= 1) this.walkTo(this.x - this.facing * this.catW * 1.4, null);
        break;
      }
      case 'play': {
        const toy = this.env.toys().find((x) => x.id === this.toyId);
        if (!toy) {
          this.set('idle', 1);
          break;
        }
        const reach = this.catW * 0.5;
        const d = toy.x - this.x;
        this.facing = d >= 0 ? 1 : -1;
        if (Math.abs(d) > reach * 1.2) {
          this.x += Math.sign(d) * Math.min(Math.abs(d) - reach, 80 * S * dt);
          this.pose = WALK[Math.floor(this.animT * 12) % 4];
        } else {
          const cyc = this.t % 0.9;
          this.pose = cyc < 0.35 ? 'jump' : 'stand';
          this.y = cyc < 0.35 ? Math.sin((cyc / 0.35) * Math.PI) * 10 * S : 0;
          if (cyc < 0.35 && (this.t - dt) % 0.9 > 0.35) {
            this.hits++;
            const m = this.catW / 2 + 4;
            const nx = clamp(toy.x + this.facing * rnd(30, 90) * S, m, W - m);
            this.env.moveToy(toy.id, nx, false);
            this.env.sound('pop');
            this.env.feed({ happiness: 2, energy: -1 }, 1);
          }
        }
        if (this.t > this.dur) {
          if (toy) this.env.moveToy(toy.id, toy.x, true);
          this.say('love', 1.2);
          this.set('sit', rnd(2, 4));
        }
        break;
      }
      case 'pounce': {
        const toy = this.env.toys().find((x) => x.id === this.plan?.toyId);
        this.pose = 'stand';
        this.sx = 1.12;
        this.sy = 0.86;
        if (this.t > this.dur) {
          if (toy) {
            const target = toy.x;
            this.jump(target, 0, 70 * S, 0.6);
            const m = this.catW / 2 + 4;
            this.env.moveToy(toy.id, clamp(target + rnd(-1, 1) * 260 * S, m, W - m), true);
            this.env.feed({ happiness: 5, energy: -2 }, 2);
          } else this.decide();
        }
        break;
      }
      case 'happy': {
        this.pose = 'sit_happy';
        this.sy = 1 + 0.02 * Math.sin(this.t * 9);
        if (this.t > this.dur) this.set('sit', rnd(2, 4));
        break;
      }
      case 'dance': {
        const beat = this.t * 2.2;
        this.pose = Math.floor(beat) % 2 ? 'stand' : 'sit';
        this.sy = 1 - 0.06 * Math.abs(Math.sin(beat * Math.PI));
        this.facing = Math.floor(beat / 2) % 2 ? 1 : -1;
        this.fx = 'notes';
        if (this.t > this.dur || !this.env.musicOn()) this.decide();
        break;
      }
    }

    // keep in bounds while standing on something (but let it walk off or in
    // through the screen edge when travelling to or from the partner)
    if (this.entering) {
      const [lo, hi] = this.bounds();
      if (this.x >= lo && this.x <= hi) this.entering = false;
      else if (!['walk', 'run', 'leave', 'edgeout', 'edgepeek', 'wallclimb', 'wallhang', 'wallslide'].includes(this.mode)) this.entering = false;
    }
    if (['leave', 'gone', 'edgeout', 'edgepeek', 'wallclimb', 'wallhang', 'wallslide'].includes(this.mode) || this.entering) {
      // travelling
    } else if (this.grounded() && this.mode !== 'zoomies') {
      const [lo, hi] = this.bounds();
      if (this.perch && (this.x < lo - this.catW * 0.25 || this.x > hi + this.catW * 0.25)) this.dropFromHere();
      else this.x = clamp(this.x, lo, Math.max(lo, hi));
    } else if (this.mode === 'zoomies') {
      const m = this.catW / 2 + 4;
      this.x = clamp(this.x, m, W - m);
    }

    // riding a window that is being dragged around
    // (no squashing: it leans against the motion and holds on)
    this.rideLean += (this.rideTarget - this.rideLean) * Math.min(1, dt * 8);
    this.rideTarget *= Math.max(0, 1 - dt * 5);
    if (this.grounded() && this.perch && this.rideWobble > 0 && !this.mood) this.say('!', 0.6);

    // blinking
    this.blinkIn -= dt;
    if (this.blinkIn <= 0) {
      this.blinking = 0.13;
      this.blinkIn = rnd(2.5, 6);
    }
    let pose = this.pose;
    // claws in, flat against the window top while it is shaken
    if (this.clingT > 0 && this.grounded() && !['jump', 'fall', 'held'].includes(this.mode)) pose = 'loaf';
    if (this.blinking > 0) {
      this.blinking -= dt;
      if (!pose.includes('_')) pose = `${pose}_blink`;
    }

    const abs = this.abs;
    const G = Math.max(1, this.env.groundH());
    return {
      x: this.x / W,
      y: abs / S, // in sprite pixels, so screens with different cat sizes agree
      yh: abs / G, // as a share of the screen height, for heights that are about windows
      perch: !!this.perch,
      pose,
      frame: 0,
      flip: this.facing < 0,
      rot: this.rot + (this.perch && this.grounded() ? this.rideLean * (this.clingT > 0 ? 2.5 : 1) : 0),
      sx: this.sx,
      sy: this.sy,
      mood: this.mood,
      fx: this.fx || (this.mode === 'box' ? 'box:' + (this.toyId ?? '') : ''),
      mode: this.mode,
      t: Date.now(),
    };
  }
}
