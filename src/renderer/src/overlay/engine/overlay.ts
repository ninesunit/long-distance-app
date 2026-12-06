// The desktop overlay engine: draws the cat, toys, laser and effects on a
// transparent full-screen canvas and handles petting, dragging and throwing.
//
// There is one cat per couple, and it lives on one screen at a time. Whoever
// has it runs it completely locally (it climbs that person's windows). It
// travels by walking off a screen edge and appearing on the partner's screen
// from the other side. The store record couple/cat says where it is.

import type { BowlsRec, CatHome, MailKind, Condition, Habits, LiveMsg, PetData, PetSnap, Rec, Toy, ToyKind } from '@shared/types';
import { Care, type ToolKind } from './care';
import { ENVELOPE, FILE, PARCEL, randomTrinket, trinketUrl, type Trinket } from '../../lib/trinkets';
import { favouriteOf } from '../../lib/couple';
import { drawCat, catFrame, img, toyPath, iconPath, toyDef, accById, type Anchor, type CatLook } from '../../lib/sprites';
import { canvasSize } from '../../lib/catdraw';
import { currentNeeds, bump, level, petXp, growthOf, traitsOf, GROW_PER_MEAL, DEFAULT_PET } from '../../lib/needs';
import { Routine } from './routine';
import { ld, sendLive } from '../../lib/api';
import { play, trollMeow } from '../../lib/sfx';
import { PetSim, type ToyView, type LedgeView, type CursorView } from './sim';
import { Particles } from './fx';
import { ACTIVITY_THOUGHTS, drawBottle, drawLeaf, drawParcel, drawPaw, drawPopcorn } from './life';
import { hourIn } from '../../lib/couple';
import { todayKey } from '../../lib/time';

/** What the computer is doing, from the main process (see main/sense.ts). */
export interface SenseInfo {
  full: boolean;
  fullHere: boolean;
  kind: string;
  mic: boolean;
  cpu: number;
  t: number;
}
export type Activity = 'gaming' | 'watching' | 'call' | null;

interface Parcel {
  name: string;
  path: string;
  x: number;
  h: number; // px above the ground
  at: number;
  landed: boolean;
  box: { x: number; y: number; w: number; h: number } | null;
}

export interface ScreenInfo {
  bounds: { x: number; y: number; width: number; height: number };
  workArea: { x: number; y: number; width: number; height: number };
  scale: number;
}

interface ToyDisplay {
  id: string;
  kind: ToyKind;
  x: number; // px, eased
  tx: number; // px target
  y: number; // drop-in offset (px above ground)
  vy: number;
  pop: number;
  rec: Toy;
  dragging: boolean;
  removing: number; // >0 when animating out
}

export interface DeskInfo {
  ledges: { id: string; x0: number; x1: number; y: number; front: boolean }[];
  idle: number;
  t: number;
}

/** Sprite pixels are drawn this many times larger off-screen, then scaled down smoothly. */
const SUPER = 4;
/** Base cat scale (screen px per sprite px) at 100% size. */
const BASE_SCALE = 1.4;

/** How long the partner can drop out before the cat counts as here for good. */
const OFFLINE_GRACE = 30_000;
/** Modes the cat cannot leave from right away (it goes as soon as they end). */
const BUSY = ['held', 'fall', 'jump', 'land', 'bath', 'wet', 'shake', 'wallclimb', 'wallhang', 'wallslide', 'edgeout'];

/** Letters, parcels and files the cat still has to carry. 'out' = from this person. */
export interface MailItem {
  col: 'notes' | 'gifts';
  id: string;
  kind: MailKind;
  dir: 'in' | 'out';
}

const mailImgs = new Map<MailKind, HTMLImageElement>();
function mailImg(kind: MailKind): HTMLImageElement | null {
  let im = mailImgs.get(kind);
  if (!im) {
    const t: Trinket = kind === 'letter' ? ENVELOPE : kind === 'file' ? FILE : PARCEL;
    im = new Image();
    im.src = trinketUrl(t, 1);
    mailImgs.set(kind, im);
  }
  return im.complete && im.naturalWidth ? im : null;
}

export interface EngineCallbacks {
  toast: (t: { title: string; body?: string; icon?: string; page?: string }) => void;
  catHover: (info: { x: number; y: number; name: string } | null) => void;
  levelUp: (lvl: number) => void;
  /** The cat left for, or came back from, the partner's screen; or refused a call. */
  /** The cat reached a new stage (teen, grown up). */
  grewUp?: (stage: string) => void;
  /** The jumpscare is on screen (block the mouse) or over. */
  scare?: (on: boolean) => void;
  /** A paper plane from the partner was opened. */
  planeOpened?: (text: string) => void;
  catTravel?: (e: 'left' | 'arrived' | 'refused' | 'busy' | 'lost' | 'nocome' | 'flung' | 'flungIn' | 'wandered' | 'wanderIn', secs?: number) => void;
  toyThrown?: (kind: string) => void;
  /** The cat found a trinket and dropped it at x. */
  foundGift?: (item: string, x: number) => void;
  /** The cat set down mail it brought over, at x. */
  mailDrop?: (item: { col: 'notes' | 'gifts'; id: string; kind?: MailKind }, x: number) => void;
  /** The cat picked up outgoing mail and is off with it. */
  mailPicked?: (item: MailItem) => void;
  /** Right-click on the cat: show the little care menu at (x, y). */
  catMenu?: (at: { x: number; y: number }) => void;
  /** The "hug them?" sign was clicked. */
  hugSign?: () => void;
  /** Its favourite person changed (deviceId). */
  favourite?: (who: string) => void;
  /** A nudge happened (for a toast). */
  nudged?: (kind: 'break' | 'letter' | 'arrive' | 'breakBoth' | 'late') => void;
  /** What you are up to changed (only used when sharing it is switched on). */
  activity?: (a: Activity) => void;
  /** A download arrived and the cat brought it (for a toast). */
  download?: (name: string) => void;
}

const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T,>(xs: T[]): T => xs[Math.floor(Math.random() * xs.length)];

export class OverlayEngine {
  private ctx: CanvasRenderingContext2D;
  private off = document.createElement('canvas');
  private offCtx: CanvasRenderingContext2D;
  sim: PetSim;
  fx = new Particles();
  screen: ScreenInfo = {
    bounds: { x: 0, y: 0, width: innerWidth, height: innerHeight },
    workArea: { x: 0, y: 0, width: innerWidth, height: innerHeight - 40 },
    scale: devicePixelRatio,
  };
  catSize = 1;
  climb = true;
  private desk: DeskInfo = { ledges: [], idle: 0, t: Date.now() };
  private cursor: { x: number; y: number; t: number; speed: number; movedAt: number } | null = null;
  me = '';
  partnerId: string | null = null;
  connected = false;
  private catHome: CatHome | null = null;
  /** The cat is drawn and simulated on this screen. */
  catVisible = true;
  /** Times the cat arrived or left here, to notice being called back and forth. */
  private trips: number[] = [];
  private refuseUntil = 0;
  private startedAt = Date.now();
  private snap: PetSnap | null = null; // last frame's pose
  /** What it learns about your day (this computer only). */
  private routine = new Routine(() => this.idleSecs);
  private view = { x: 300, y: 0 }; // rendered position
  pet: PetData = DEFAULT_PET;
  readonly care: Care = OverlayEngine.makeCare(this);
  /** Where its face is on screen (for treats). */
  private faceAt = { x: 0, y: 0 };
  private petRecSeen = false;
  private needs = DEFAULT_PET.needs;
  private sleeping = false;
  private dirtyNeeds = 0;
  private toysLoaded = false;
  /** Toys removed here, kept out even if a stale copy of the record turns up. */
  private goneToys = new Set<string>();
  private lastPersist = 0;
  toys = new Map<string, ToyDisplay>();
  private localLaser: { x: number; y: number } | null = null;
  private remoteLaser: { x: number; y: number; t: number } | null = null;
  private laserTrail: { x: number; y: number; t: number }[] = [];
  private lastLaserSend = 0;
  musicOn = false;
  /** The partner's status flag: the cat dresses and behaves to match. */
  partnerFlag: string | null = null;
  /** This person's own status: the cat joins in with whatever they are doing. */
  myFlag: string | null = null;
  partnerName = '';
  /** Their "Need hugs" was answered from this screen (hide the sign). */
  hugAnswered = false;
  /** What the cat has in its mouth right now (a letter, a parcel). */
  carrying: CatHome['carry'] = null;
  /** Mail still to carry, set by the app. */
  mail: MailItem[] = [];
  private pickup: { item: MailItem; x: number; since: number } | null = null;
  private mailTrip: { item: MailItem; side: 'left' | 'right'; backAt: number } | null = null;
  private enteredAt = 0;
  private leaveAt = 0;
  private signBox: { x: number; y: number; w: number; h: number } | null = null;
  weather: 'cold' | 'rain' | 'hot' | null = null;
  /** A shared focus session is running. */
  focus = false;
  dockSide: 'bottom' | 'right' = 'bottom';
  private giftAt = Number(localStorage.getItem('ld-gift-at')) || Date.now() + rnd(30, 75) * 60_000;
  private lastTrinket = localStorage.getItem('ld-gift-last') ?? undefined;
  private activeSince = Date.now();
  private lastBreak = 0;
  private lastConnectedAt = Date.now() - OFFLINE_GRACE + 8000; // 8 s at start to find the partner
  private callAt = 0;
  private pendingCall = 0;
  private departing: { until: number; run: boolean; dir?: 1 | -1 } | null = null;
  /** Mail it already took over (id -> when), so a slow link does not send it back and forth. */
  private carried = new Map<string, number>();
  /** Held against a side edge, ready to go over (-1 left, 1 right). */
  private edgeHold: 0 | 1 | -1 = 0;
  private edgeNote = '';
  /** The window edge under the cat you are carrying: let go and it sits there. */
  private anchorHint: LedgeView | null = null;
  private edgeNoteDir: 0 | 1 | -1 = 0;
  private lastPeekSend = 0;
  /** The partner is holding the cat (or a toy) against our shared edge. */
  private peek: { side: 'left' | 'right'; y: number; t: number; kind?: string; pose?: string; at0: number } | null = null;
  /** Where the last peek was, so a thrown cat flies in at that height. */
  private lastPeekY = 0.4;
  /** The partner's idle seconds and when we heard it (from their 'attn' pings). */
  private partnerIdle = { idle: Infinity, at: 0 };
  private lastAttnSend = 0;
  private awaitArrive = 0;
  private lastAck = 0;
  myHold = false;
  partnerHold = false;
  private togetherT = 0;
  private lastSnapSend = 0;
  private seq = 0;
  private last = performance.now();
  private raf = 0;
  private hoverCat = false;
  private interactive = false;
  private drag: { kind: 'cat' | 'toy'; id?: string; ox: number; oy: number; sx: number; sy: number; t0: number; moved: boolean; hist: { x: number; y: number; t: number }[] } | null = null;
  private lastDragSend = 0;
  private catBox = { x: 0, y: 0, w: 0, h: 0 };
  /** The cat drawn at native pixel size, where eyes and ears get tweaked. */
  private nat = document.createElement('canvas');
  private natCtx: CanvasRenderingContext2D;
  private earTwitch = { side: 0, until: 0, next: performance.now() + 4000 };
  private habits: Habits = { foods: {}, throws: 0, pets: 0 };
  private stroke = { lastX: 0, dir: 0, flips: [] as number[] };
  private clicks: number[] = [];
  /** How well it is looked after; shows in its build and coat. */
  cond: Condition = { weight: 50, dirt: 10 };
  private condAt = Date.now();
  private bathSeen = -1;
  private bathPending = false;
  private prevMode = '';
  private glowT = 0;
  private boxToyHidden: string | null = null;
  private lastLevel = 1;
  /** What the computer is doing right now. */
  /** Fitting in around the computer (Settings): on unless switched off. */
  deskLife = true;
  sense: SenseInfo = { full: false, fullHere: false, kind: 'other', mic: false, cpu: 0, t: 0 };
  private battery: { level: number; charging: boolean; since: number } | null = null;
  private hotSince = 0;
  private lastQuiet: string | null = null;
  /** The partner has something fullscreen or is in a call (the cat will not wander over). */
  private partnerQuiet = false;
  private partnerBusy = { secs: 0, at: 0 };
  /** What the partner is up to, if they share it. */
  partnerActivity: Activity = null;
  partnerTz: string | undefined;
  private parcels: Parcel[] = [];
  private bottleUntil = 0;
  private lastSharedBreak = Number(localStorage.getItem('ld-shared-break')) || 0;
  private jitter = { dir: 0, flips: [] as number[], lastX: 0 };
  private greeted = false;
  /** Pressed right up against the inside of your screen. */
  private glass: { t0: number; cx0: number; gy0: number; booped: boolean; face: { x: number; y: number; w: number; h: number } | null; nose: { x: number; y: number }; pp: number; paws: { x: number; y: number }[]; tapped: number; meowed: boolean } | null = null;
  private smudges: { x: number; y: number; p: number; at: number; nose?: boolean }[] = [];
  private nextGlass = Number(localStorage.getItem('ld-glass-at')) || Date.now() + rnd(40, 90) * 60_000;
  private longAway = false;
  private lastPaw = 0;
  private lockedAt = 0;

  constructor(private canvas: HTMLCanvasElement, public cb: EngineCallbacks) {
    this.ctx = canvas.getContext('2d')!;
    this.offCtx = this.off.getContext('2d')!;
    this.off.width = 96 * SUPER;
    this.off.height = 80 * SUPER;
    this.nat.width = 128;
    this.nat.height = 96;
    this.natCtx = this.nat.getContext('2d', { willReadFrequently: true })!;
    this.sim = new PetSim({
      width: () => this.W,
      scale: () => this.S,
      size: () => 0.62 + 0.38 * this.growth,
      partnerAway: () => !!this.partnerId && (!this.connected || this.partnerIdle.idle > 600),
      groundH: () => this.groundY,
      toys: () => this.toyViews(),
      // climbing can be off in settings; a cat you put up there still needs its window
      ledges: () => (this.climb || this.sim?.anchored ? this.ledgeViews() : []),
      cursor: () => this.cursorView(),
      userIdle: () => this.desk.idle + (Date.now() - this.desk.t) / 1000 * (this.desk.idle > 1 ? 1 : 0),
      laser: () => this.laserTarget(),
      needs: () => currentNeeds(this.needs, Date.now(), this.sleeping),
      // a bowl that is put away is not there for the cat
      bowls: () => ({
        food: { x: this.care.bowlPos('food'), level: this.care.bowlShown('food') ? this.care.bowls.food : 0, out: this.care.bowlShown('food') },
        water: { x: this.care.bowlPos('water'), level: this.care.bowlShown('water') ? this.care.bowls.water : 0, out: this.care.bowlShown('water') },
      }),
      eatBowl: (which, want) => this.care.eat(which, want),
      traits: () => traitsOf(this.pet),
      routine: () => this.routine.view(),
      busy: () => this.routine.busy(),
      quiet: () => this.quiet(),
      lowPower: () => !!this.battery && !this.battery.charging && this.battery.level < 0.2,
      warmPC: () => !!this.hotSince && Date.now() - this.hotSince > 60_000,
      trust: () => this.trust(),
      pawCursor: (dir) => this.pawCursor(dir),
      grow: (meals) => this.grow(meals),
      musicOn: () => this.musicOn,
      sound: (id) => this.sound(id),
      consumeToy: (id) => {
        const t = this.toys.get(id);
        if (t) this.credit(t.rec.by, ['sushi', 'fish', 'cupcake', 'milk'].includes(t.kind) ? 4 : 2);
        this.removeToy(id, true);
      },
      moveToy: (id, x, final) => this.moveToy(id, x, final),
      feed: (d, xp) => this.feed(d, xp),
      setSleeping: (on) => {
        if (on === this.sleeping) return;
        // settle the time so far at the old rate before switching (or a nap gains nothing)
        this.needs = currentNeeds(this.needs, Date.now(), this.sleeping);
        this.sleeping = on;
        this.dirtyNeeds++;
      },
      canVisit: () => this.connected && !!this.partnerId && Date.now() > this.refuseUntil && !this.quiet() && !this.partnerQuiet,
      habits: () => this.habits,
      learn: (kind, arg) => this.learn(kind, arg),
      spawnToy: (kind, x) => this.spawnToyAt(kind, x),
      canExit: () => this.canSendOver(),
      chonk: () => this.chonk,
      focus: () => this.focus,
      weather: () => this.weather,
      flag: () => this.myFlag,
      wanderWish: () => this.wanderWish(),
      visitBias: () => {
        const f = this.favourite();
        return f === this.me ? 0.4 : f && f === this.partnerId ? 2.5 : 1;
      },
    });
    this.resize();
    this.raf = requestAnimationFrame(this.tick);
    this.watchBattery();
  }

  // ---------------------------------------------------------------------------
  // the computer around it
  // ---------------------------------------------------------------------------

  /** Quiet please: fullscreen on this screen (a film is 'watch'), or a call. */
  quiet(): 'full' | 'watch' | 'call' | null {
    const s = this.sense;
    if (!this.deskLife) return null;
    if (Date.now() - s.t > 30_000 && s.t) return null; // stale: main stopped telling us
    if (s.fullHere) return s.kind === 'video' ? 'watch' : 'full';
    if (s.mic) return 'call';
    return null;
  }

  /** What to tell the partner you are up to (only if sharing is on). */
  activity(): Activity {
    const s = this.sense;
    if (s.mic || s.kind === 'call') return 'call';
    if (s.kind === 'game' || (s.full && s.kind === 'other')) return 'gaming';
    if (s.full && s.kind === 'video') return 'watching';
    return null;
  }

  setSense(s: SenseInfo) {
    const before = this.activity();
    this.sense = s;
    // the computer working hard for a while: somewhere warm to sprawl
    if (s.cpu > 0.7) this.hotSince ||= Date.now();
    else if (s.cpu < 0.5) this.hotSince = 0;
    const q = this.quiet();
    if (q !== this.lastQuiet) {
      this.lastQuiet = q;
      if (q) this.sim.hush();
      this.lastAttnSend = 0; // tell the partner straight away
    }
    const after = this.activity();
    if (after !== before) this.cb.activity?.(after);
  }

  /** How much it trusts you: a new cat is shy, a well-loved one is close. */
  trust(): 0 | 1 | 2 {
    const lvl = level(petXp(this.pet));
    const since = this.pet.adoptedAt ?? this.pet.born ?? Date.now();
    const days = (Date.now() - since) / 86_400_000;
    if (lvl >= 8 || days >= 14) return 2;
    if (lvl >= 3 || days >= 2) return 1;
    return 0;
  }

  private watchBattery() {
    const nav = navigator as any;
    if (typeof nav.getBattery !== 'function') return;
    nav
      .getBattery()
      .then((b: any) => {
        // a desktop reports "charging, full": that is no battery to worry about
        const read = () => {
          const was = this.battery;
          const now = { level: Number(b.level) || 1, charging: !!b.charging, since: was && was.charging === !!b.charging ? was.since : Date.now() };
          this.battery = now;
          // plugged back in after a while on battery: a little spark of energy
          if (was && !was.charging && now.charging && Date.now() - was.since > 120_000) this.spark();
        };
        read();
        b.addEventListener?.('chargingchange', read);
        b.addEventListener?.('levelchange', read);
      })
      .catch(() => {});
  }

  /** Plugged in: zap, and a happy wiggle. */
  private spark() {
    if (!this.hasCat || !this.catVisible || this.sim.gone) return;
    this.fx.emit('sparkle', this.view.x, this.groundY - this.view.y - 24 * this.S, 14, { spread: 1.8 });
    if (!this.quiet()) this.sim.react('boop');
    this.feed({ energy: 6 }, 1);
  }

  /** A new file in Downloads: a parcel floats down and the cat brings it to you. */
  download(d: { name: string; path: string; size: number }) {
    if (!this.deskLife) return;
    if (this.parcels.length >= 3) this.parcels.shift();
    const c = this.cursor;
    const m = 70 * this.S;
    const x = Math.max(m, Math.min(this.W - m, c && performance.now() - c.t < 30_000 ? c.x + rnd(-60, 60) : this.W * rnd(0.3, 0.7)));
    this.parcels.push({ name: d.name, path: d.path, x, h: this.groundY + 40, at: performance.now(), landed: false, box: null });
    if (!this.quiet()) this.cb.download?.(d.name);
  }

  private tickParcels(dt: number) {
    const now = performance.now();
    for (const p of this.parcels) {
      if (!p.landed) {
        p.h -= dt * 150 * (this.S / 1.4);
        const floor = this.surfaceUnder(p.x, p.h);
        if (p.h <= floor) {
          p.h = floor;
          p.landed = true;
          this.fx.emit('dust', p.x, this.groundY - floor - 2, 5);
          // the cat trots over to show you what came
          if (this.hasCat && this.catVisible && !this.quiet()) this.sim.present(p.x + (p.x > this.view.x ? -1 : 1) * 46 * this.S);
        }
      }
    }
    // left alone for a few minutes: it goes away again (the file is still in Downloads)
    this.parcels = this.parcels.filter((p) => now - p.at < 4 * 60_000);
  }

  private parcelAt(x: number, y: number): Parcel | null {
    for (const p of this.parcels) {
      const b = p.box;
      if (b && x > b.x - 4 && x < b.x + b.w + 4 && y > b.y - 4 && y < b.y + b.h + 4) return p;
    }
    return null;
  }

  private drawParcels(t: number) {
    const ctx = this.ctx;
    const px = Math.max(2, Math.round(this.S * 1.2));
    for (const p of this.parcels) {
      const age = (performance.now() - p.at) / 1000;
      const fade = Math.min(1, (4 * 60 - age) / 3);
      ctx.globalAlpha = Math.max(0, fade);
      p.box = drawParcel(ctx, p.x, this.groundY - p.h, px, !p.landed, Math.sin(t * 2.2) * 0.12);
      ctx.globalAlpha = 1;
      if (p.landed && (age < 9 || this.hoverParcel === p)) {
        const name = p.name.length > 26 ? p.name.slice(0, 23) + '...' : p.name;
        this.drawTag(this.hoverParcel === p ? `${name}: click to show it` : name, p.x, p.box.y - 8 * this.S, 0);
      }
    }
  }
  private hoverParcel: Parcel | null = null;

  // ---------------------------------------------------------------------------
  // behind the glass: it comes right up to the screen and presses its face on it
  // ---------------------------------------------------------------------------

  static GLASS_IN = 0.9;
  static GLASS_HOLD = 3.6;
  static GLASS_END = 4.6;

  glassPress(): boolean {
    if (this.glass || !this.hasCat || !this.catVisible || this.sim.gone || this.drag || this.care.tool || this.scareT >= 0 || this.quiet()) return false;
    if (this.sim.perch || this.view.y > 16) return false; // only from the ground (the taskbar), it walks up to the glass from there
    if (!this.sim.holdStill(OverlayEngine.GLASS_END + 0.6)) return false;
    this.glass = { t0: performance.now(), cx0: this.view.x, gy0: this.groundY - this.view.y, booped: false, face: null, nose: { x: 0, y: 0 }, pp: 2, paws: [], tapped: 0, meowed: false };
    this.remember('first:glass', 'Pressed its nose right up against the inside of the screen', 'cat');
    return true;
  }

  private glassK(): number {
    return this.glass ? (performance.now() - this.glass.t0) / 1000 : 0;
  }

  /** Tick the glass press (sounds, paws leaving smudges, the end). */
  private tickGlass() {
    const g = this.glass;
    if (!g) return;
    const k = this.glassK();
    const { GLASS_IN, GLASS_HOLD, GLASS_END } = OverlayEngine;
    // something pulled it away (the laser, a call over): stop drawing it up close
    if (this.sim.mode !== 'sit' || this.sim.gone) {
      this.glass = null;
      return;
    }
    // paws touch the glass: tap, tap
    if (g.tapped === 0 && k > GLASS_IN + 0.05) {
      g.tapped = 1;
      play('boop', 0);
    }
    if (g.tapped === 1 && k > GLASS_IN + 0.22) {
      g.tapped = 2;
      play('boop', 0);
    }
    if (!g.meowed && k > GLASS_IN + 1.6 && !g.booped) {
      g.meowed = true;
      this.meowUntil = performance.now() + 420;
      play('meow', 0, 'small');
    }
    // letting go: the paws (and its nose) leave smudges on the glass
    if (k > GLASS_HOLD && g.paws.length) {
      const p = g.pp;
      for (const q of g.paws) this.smudges.push({ x: q.x, y: q.y, p, at: performance.now() });
      if (g.face) this.smudges.push({ x: g.nose.x, y: g.nose.y, p: p * 0.6, at: performance.now(), nose: true });
      g.paws = [];
      if (this.smudges.length > 12) this.smudges.splice(0, this.smudges.length - 12);
    }
    if (k > GLASS_END) {
      this.glass = null;
      this.sim.holdStill(rnd(1.5, 3));
    }
  }

  /** Clicked its nose through the glass: a startled blink, hearts, and it backs off. */
  private boopGlass(x: number, y: number) {
    const g = this.glass;
    if (!g || g.booped) return;
    g.booped = true;
    this.fx.emit('heart', x, y, 5, { spread: 1.2 });
    play('boop');
    this.feed({ happiness: 6 }, 3);
    this.remember('first:glassboop', 'Got booped on the nose, right through the screen', 'heart');
    const k = this.glassK();
    if (k < OverlayEngine.GLASS_HOLD - 0.5) g.t0 = performance.now() - (OverlayEngine.GLASS_HOLD - 0.5) * 1000;
  }

  private drawSmudges() {
    if (!this.smudges.length) return;
    const ctx = this.ctx;
    const now = performance.now();
    this.smudges = this.smudges.filter((m) => now - m.at < 30_000);
    for (const m of this.smudges) {
      const a = Math.max(0, 1 - (now - m.at) / 30_000);
      ctx.globalAlpha = 0.22 * a;
      if (m.nose) {
        const g = ctx.createRadialGradient(m.x, m.y, 1, m.x, m.y, m.p * 6);
        g.addColorStop(0, 'rgba(255,255,255,1)');
        g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = g;
        ctx.fillRect(m.x - m.p * 6, m.y - m.p * 6, m.p * 12, m.p * 12);
      } else drawPaw(ctx, m.x, m.y, m.p, true);
    }
    ctx.globalAlpha = 1;
  }

  /** The cat up against the glass, drawn instead of the usual one. */
  private drawGlass(s: PetSnap, t: number) {
    const g = this.glass!;
    const k = this.glassK();
    const { GLASS_IN, GLASS_HOLD, GLASS_END } = OverlayEngine;
    const ctx = this.ctx;
    const easeOut = (x: number) => 1 - Math.pow(1 - Math.max(0, Math.min(1, x)), 3);
    const easeIn = (x: number) => Math.pow(Math.max(0, Math.min(1, x)), 2);
    const m = k < GLASS_IN ? easeOut(k / GLASS_IN) : k < GLASS_HOLD ? 1 : 1 - easeIn((k - GLASS_HOLD) / (GLASS_END - GLASS_HOLD));
    const pressed = k >= GLASS_IN && k < GLASS_HOLD;
    // blink once, look happy at the end
    let pose = 'sit';
    if ((k > GLASS_IN + 1.0 && k < GLASS_IN + 1.13) || (g.booped && k < GLASS_HOLD)) pose = 'sit_blink';
    const nc = this.natCtx;
    nc.setTransform(1, 0, 0, 1, 0, 0);
    nc.clearRect(0, 0, this.nat.width, this.nat.height);
    const look = this.catLook(pose, { ...s, mode: 'sit', pose, flip: false, rot: 0 }, t);
    const a = drawCat(nc, pose, this.worn(), this.pet.breed, look);
    const footY = a.foot + 1;
    const small = this.S * (a.scale ?? 1);
    const bodyH = footY - a.box.y0;
    const big = (this.H * 0.56) / bodyH;
    const sc = small + (big - small) * m;
    // from where it sat to the middle of the screen, a little above
    const tx = Math.max(this.W * 0.25, Math.min(this.W * 0.75, g.cx0));
    const ty = this.H * 0.5 + (bodyH * big) * 0.42;
    const cx = g.cx0 + (tx - g.cx0) * m;
    const gy = g.gy0 + (ty - g.gy0) * m;
    // the room dims a touch and a sheen of glass shows, so it reads as "inside"
    if (m > 0.01) {
      ctx.fillStyle = `rgba(24, 10, 34, ${0.16 * m})`;
      ctx.fillRect(0, 0, this.W, this.H);
    }
    // squish against the glass on contact, then stay pressed
    const hit = pressed ? Math.max(0, 1 - (k - GLASS_IN) / 0.3) : 0;
    const sx = 1 + (pressed ? 0.03 + 0.06 * hit : 0);
    const sy = 1 - (pressed ? 0.02 + 0.05 * hit : 0);
    const breathe = 1 + 0.012 * Math.sin(t * 3.2);
    ctx.save();
    ctx.translate(cx, gy);
    ctx.scale(sc * sx * breathe, sc * sy / breathe);
    ctx.imageSmoothingEnabled = false; // crisp big pixels
    ctx.drawImage(this.nat, -Math.round(a.w / 2), -footY);
    ctx.restore();
    const fx = cx + (a.face[0] - a.w / 2) * sc * sx;
    const fy = gy - (footY - a.face[1]) * sc * sy;
    const w = (a.box.x1 - a.box.x0) * sc;
    g.face = { x: cx - w / 2, y: gy - bodyH * sc, w, h: bodyH * sc };
    g.nose = { x: fx, y: fy + sc * 2.2 };
    if (pressed) {
      // a squashed pink nose and a puff of breath fogging the glass
      const pz = sc;
      ctx.fillStyle = 'rgba(246, 168, 191, 0.75)';
      ctx.beginPath();
      ctx.ellipse(fx, fy + pz * 2.2, pz * 2.2, pz * 1.0, 0, 0, Math.PI * 2);
      ctx.fill();
      const fogA = 0.22 + 0.12 * Math.sin(t * 3.2);
      const fog = ctx.createRadialGradient(fx, fy + pz * 4.5, 2, fx, fy + pz * 4.5, pz * 9);
      fog.addColorStop(0, `rgba(255,255,255,${fogA})`);
      fog.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = fog;
      ctx.fillRect(fx - pz * 9, fy - pz * 6, pz * 18, pz * 18);
      // paws up on the glass
      if (k > GLASS_IN + 0.05) {
        const pp = Math.max(2, sc * 0.95);
        const lift = Math.max(0, 1 - (k - GLASS_IN - 0.05) / 0.12);
        const paws = [
          { x: fx - pz * 8, y: fy + pz * 14 + lift * pz * 4 },
          ...(k > GLASS_IN + 0.22 ? [{ x: fx + pz * 8, y: fy + pz * 14 + Math.max(0, 1 - (k - GLASS_IN - 0.22) / 0.12) * pz * 4 }] : []),
        ];
        for (const q of paws) drawPaw(ctx, q.x, q.y, pp);
        g.paws = paws;
        g.pp = pp;
      }
      // glass sheen
      const sh = ctx.createLinearGradient(0, 0, this.W, this.H);
      sh.addColorStop(0.3, 'rgba(255,255,255,0)');
      sh.addColorStop(0.42, 'rgba(255,255,255,0.07)');
      sh.addColorStop(0.5, 'rgba(255,255,255,0)');
      ctx.fillStyle = sh;
      ctx.fillRect(0, 0, this.W, this.H);
    }
    this.catBox = { x: -999, y: -999, w: 0, h: 0 };
  }

  /** It pounced at your pointer: now and then it really does bat it across the screen. */
  private pawCursor(dir: 1 | -1) {
    if (!this.deskLife || this.quiet() || this.drag || this.care.tool || this.glass) return;
    if (Date.now() - this.lastPaw < 12 * 60_000) return;
    const c = this.cursor;
    if (!c || performance.now() - c.movedAt < 2500 || this.idleSecs < 2) return; // only a resting pointer, never mid-use
    if (Math.random() > 0.55) return;
    this.lastPaw = Date.now();
    setTimeout(() => {
      const c2 = this.cursor;
      if (!c2 || performance.now() - c2.movedAt < 2000) return; // you grabbed the mouse in the meantime
      (ld as any).nudgeCursor?.(dir * rnd(30, 46), rnd(-12, 2));
      this.remember('first:paw', 'Batted your mouse pointer across the screen', 'paw');
    }, 430);
  }

  /** The computer was locked or asleep: it naps, and wakes when you are back. */
  power(ev: string) {
    if (ev === 'lock-screen' || ev === 'suspend') {
      this.lockedAt = Date.now();
      if (this.hasCat && this.catVisible && !this.sim.gone) this.sim.napNow();
      return;
    }
    const away = this.lockedAt ? Date.now() - this.lockedAt : 0;
    this.lockedAt = 0;
    if (away < 60_000 || !this.hasCat || !this.catVisible) return;
    // back! a stretch, then right up to the glass to see you
    setTimeout(() => this.glassPress(), 1800);
  }

  /** Late at night for both of you: the cat yawns at both screens. */
  private checkLate() {
    if (!this.partnerId || !this.connected || this.quiet()) return;
    const mine = new Date().getHours();
    const theirs = hourIn(this.partnerTz);
    const late = (h: number) => h >= 0 && h < 4;
    if (!late(mine) || !late(theirs)) return;
    const p = this.partnerIdle;
    if (Date.now() - p.at > 60_000 || p.idle > 120 || this.idleSecs > 120) return;
    const key = todayKey();
    if (localStorage.getItem('ld-late') === key) return;
    localStorage.setItem('ld-late', key);
    if (this.hasCat && this.catVisible) this.sim.nudge('break', this.cursor?.x ?? this.W / 2);
    this.cb.nudged?.('late');
  }

  /** You have both been at it for 90 minutes: a break together. */
  private checkSharedBreak() {
    if (!this.partnerId || !this.connected || this.quiet() || this.focus) return;
    const mine = this.routine.busy();
    const pb = this.partnerBusy;
    if (mine < 90 * 60 || Date.now() - pb.at > 60_000 || pb.secs < 90 * 60) return;
    if (Date.now() - this.lastSharedBreak < 3 * 3_600_000) return;
    this.lastSharedBreak = Date.now();
    this.lastBreak = Date.now();
    localStorage.setItem('ld-shared-break', String(this.lastSharedBreak));
    this.bottleUntil = Date.now() + 25_000;
    if (this.hasCat && this.catVisible) this.sim.nudge('break', this.W / 2);
    this.cb.nudged?.('breakBoth');
  }

  /** Small wiggles of the mouse: something interesting to look at. */
  private trackJitter(x: number) {
    const j = this.jitter;
    const dx = x - j.lastX;
    j.lastX = x;
    if (Math.abs(dx) < 2 || Math.abs(dx) > 60) return;
    const now = performance.now();
    const d = Math.sign(dx);
    if (j.dir && d !== j.dir) j.flips.push(now);
    j.dir = d;
    j.flips = j.flips.filter((t) => now - t < 1100);
    if (j.flips.length >= 6) {
      j.flips = [];
      if (this.hasCat && this.catVisible && Math.abs(x - this.view.x) < 520 * (this.S / 1.4)) this.sim.perk(x);
    }
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    this.routine.dispose();
  }

  // ---------------------------------------------------------------------------
  // geometry
  // ---------------------------------------------------------------------------

  get W() {
    return this.screen.bounds.width;
  }
  get H() {
    return this.screen.bounds.height;
  }
  get groundY() {
    const b = this.screen.bounds;
    const wa = this.screen.workArea;
    return wa.y + wa.height - b.y;
  }
  get S() {
    return BASE_SCALE * this.catSize;
  }

  setDesk(d: DeskInfo) {
    const now = performance.now();
    // how fast each window edge is moving, to glide between the scans
    const prev = new Map(this.desk.ledges.map((l) => [l.id, l]));
    const dtS = Math.max(0.016, (now - this.deskAt) / 1000);
    const vel = new Map<string, { vx: number; vy: number }>();
    for (const l of d.ledges) {
      const p = prev.get(l.id);
      if (!p || dtS > 0.4) continue;
      const vx = (l.x0 - p.x0) / dtS, vy = (l.y - p.y) / dtS;
      // a resize, not a move: do not slide
      if (Math.abs(l.x1 - l.x0 - (p.x1 - p.x0)) > 3) continue;
      if (Math.abs(vx) > 1 || Math.abs(vy) > 1) vel.set(l.id, { vx: Math.max(-6000, Math.min(6000, vx)), vy: Math.max(-6000, Math.min(6000, vy)) });
    }
    this.deskVel = vel;
    this.deskAt = now;
    this.desk = { ...d, t: Date.now() };
  }
  private deskVel = new Map<string, { vx: number; vy: number }>();
  private deskAt = performance.now();

  /** Visible window top edges as heights above the taskbar. */
  ledgeViews(): LedgeView[] {
    const out: LedgeView[] = [];
    const min = 70 * this.S;
    // between scans, a moving window keeps gliding for a moment (no stepping)
    const ahead = Math.min(0.05, (performance.now() - this.deskAt) / 1000);
    for (const l of this.desk.ledges) {
      const v = this.deskVel.get(l.id);
      const dx = v ? v.vx * ahead : 0;
      const y = v ? l.y + v.vy * ahead : l.y;
      const h = this.groundY - y;
      if (h < min || y < 30) continue;
      out.push({ id: l.id, x0: l.x0 + dx, x1: l.x1 + dx, h, front: l.front });
    }
    return out;
  }

  private cursorView(): CursorView | null {
    const c = this.cursor;
    if (!c || performance.now() - c.t > 30_000) return null;
    return { x: c.x, h: this.groundY - c.y, speed: c.speed, still: (performance.now() - c.movedAt) / 1000 };
  }

  /** The mouse left this screen (onto another monitor): it is not resting on an edge. */
  cursorLeft() {
    this.cursor = null;
  }

  private trackCursor(x: number, y: number) {
    const now = performance.now();
    const c = this.cursor;
    if (!c) {
      this.cursor = { x, y, t: now, speed: 0, movedAt: now };
      return;
    }
    const dt = Math.max(0.001, (now - c.t) / 1000);
    const v = Math.hypot(x - c.x, y - c.y) / dt;
    c.speed = c.speed * 0.7 + Math.min(v, 6000) * 0.3;
    if (Math.abs(x - c.x) + Math.abs(y - c.y) > 1) c.movedAt = now;
    c.x = x;
    c.y = y;
    c.t = now;
  }

  setScreen(s: ScreenInfo) {
    this.screen = s;
    this.resize();
  }

  resize() {
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.round(this.W * dpr);
    this.canvas.height = Math.round(this.H * dpr);
    this.canvas.style.width = `${this.W}px`;
    this.canvas.style.height = `${this.H}px`;
  }

  /** Should the cat be on this screen? Alone, offline or not yet decided: yes. */
  get hasCat(): boolean {
    if (!this.partnerId) return true;
    // offline for a while: the cat is always here. A short dropout keeps it
    // where it was, so a flaky connection does not make it pop up on both.
    if (!this.connected && Date.now() - this.lastConnectedAt > OFFLINE_GRACE) return true;
    if (this.catHome && (this.catHome.home === this.me || this.catHome.home === this.partnerId)) return this.catHome.home === this.me;
    return this.me < this.partnerId;
  }

  /** Kept for tests: the screen running the cat. */
  get authority(): boolean {
    return this.hasCat;
  }

  setCatHome(rec: Rec<CatHome> | undefined) {
    this.catHome = rec && !rec.deleted ? rec.data : null;
    // tell the other screen the cat got here, so it does not send a search party
    const h = this.catHome;
    if (h && h.home === this.me && h.by !== this.me && h.at !== this.lastAck && this.connected) {
      this.lastAck = h.at;
      sendLive({ t: 'cat-arrived', by: this.me, at: h.at });
    }
  }

  /**
   * How much the cat wants to wander over to the partner: only while they are
   * at their computer, and more the longer it has been left alone here.
   */
  private wanderWish(): number {
    if (!this.connected || !this.partnerId || this.focus || this.mailTrip || this.carrying || this.partnerQuiet || this.quiet()) return 0;
    const p = this.partnerIdle;
    const theirIdle = Date.now() - p.at < 60_000 ? p.idle + (Date.now() - p.at) / 1000 : Infinity;
    if (theirIdle > 180) return 0; // nobody there either: it stays and naps
    const myIdle = this.idleSecs;
    const neglect = this.sim.attentionAgo;
    const fav = this.favourite();
    const pull = fav === this.partnerId ? 1.4 : fav === this.me ? 0.7 : 1;
    if (myIdle > 300) return 24 * pull; // you are away, they are there
    if (neglect > 15 * 60) return (5 + Math.min(14, (neglect - 900) / 120)) * pull; // you are here but ignoring it
    return 0;
  }

  /** Tell the partner whether we are at the computer (for the cat's wandering). */
  private sendAttn() {
    const now = Date.now();
    if (!this.connected || !this.partnerId || now - this.lastAttnSend < 15_000) return;
    this.lastAttnSend = now;
    const idle = this.idleSecs;
    sendLive({ t: 'attn', by: this.me, idle: Math.round(idle), q: !!this.quiet(), busy: Math.round(this.routine.busy()) });
  }

  /** A window top edge right under the carried cat's feet (or a little below). */
  private ledgeUnder(x: number, feet: number): LedgeView | null {
    const S = this.S;
    let best: LedgeView | null = null;
    for (const l of this.ledgeViews()) {
      if (x < l.x0 + 12 * S || x > l.x1 - 12 * S) continue;
      const d = feet - l.h;
      if (d < -24 * S || d > 70 * S) continue;
      if (!best || Math.abs(d) < Math.abs(feet - best.h)) best = l;
    }
    return best;
  }

  /** Can the cat (or a toy) be sent across to the partner right now? */
  private canSendOver() {
    return this.connected && !!this.partnerId && this.hasCat && this.catVisible && !this.mailTrip && Date.now() >= this.refuseUntil;
  }

  /** Which side edge (if any) the pointer is pressed up against. */
  private edgeAt(x: number): 0 | 1 | -1 {
    const m = Math.max(26, 30 * (this.S / 1.4));
    return x < m ? -1 : x > this.W - m ? 1 : 0;
  }

  private sendPeek(kind: 'cat' | 'toy', on: boolean, dir: 0 | 1 | -1, y: number, toyKind = '') {
    const now = performance.now();
    if (on && now - this.lastPeekSend < 100) return;
    this.lastPeekSend = now;
    // our right edge is their left edge
    const side = dir > 0 ? 'left' : 'right';
    this.lastEdge = dir > 0 ? 'right' : 'left';
    const fy = Math.max(0, Math.min(1, (this.groundY - y) / Math.max(1, this.groundY)));
    if (kind === 'cat') sendLive({ t: 'cat-peek', by: this.me, on, side, y: fy });
    else sendLive({ t: 'toy-peek', by: this.me, on, side, y: fy, kind: toyKind });
  }

  /** Ask the cat to come over from the partner's screen. */
  callCat() {
    if (this.hasCat || !this.connected) return;
    this.callAt = Date.now();
    sendLive({ t: 'cat-call', by: this.me });
  }

  private sendCatAway(run: boolean, dir?: 1 | -1) {
    this.sim.leave(dir, run);
    // keep at it until it is really off the screen: nothing on the way (a tap,
    // a toy, a pat) gets to cancel the trip
    this.departing = { until: Date.now() + 20_000, run, dir };
  }

  private recentTrips() {
    const now = Date.now();
    this.trips = this.trips.filter((t) => now - t < 30_000);
    return this.trips.length;
  }

  // ---------------------------------------------------------------------------
  // data in
  // ---------------------------------------------------------------------------

  setPet(rec: Rec<PetData> | undefined) {
    if (!rec) return;
    const prevAcc = this.pet.accessory;
    // keep XP earned here that is not saved yet
    const mine = this.pet.xpBy ?? {};
    const xpBy = { ...(rec.data.xpBy ?? {}) };
    for (const [k, v] of Object.entries(mine)) xpBy[k] = Math.max(xpBy[k] ?? 0, v);
    const grow = rec.data.grow != null || this.pet.grow != null ? { grow: Math.max(rec.data.grow ?? 0, this.pet.grow ?? 0) } : {};
    const fedBy = { ...(rec.data.fedBy ?? {}) };
    for (const [k, v] of Object.entries(this.pet.fedBy ?? {})) fedBy[k] = Math.max(fedBy[k] ?? 0, v);
    this.pet = { ...rec.data, xpBy, ...grow, fedBy };
    if (!this.petRecSeen || rec.origin !== this.me || !this.hasCat) {
      // take the stored needs as truth (partner's write or first load)
      this.needs = currentNeeds(rec.data.needs, Date.now(), false);
      if (rec.data.drives) this.sim.drives = { ...rec.data.drives };
      if (rec.data.habits) this.habits = { foods: { ...rec.data.habits.foods }, throws: rec.data.habits.throws ?? 0, pets: rec.data.habits.pets ?? 0 };
      if (rec.data.condition) this.cond = { ...rec.data.condition };
      if (rec.data.bond) {
        this.bond = { ...rec.data.bond };
        this.bondAt = rec.data.bondAt ?? Date.now();
      }
      if (this.lastFav === undefined) this.lastFav = this.favourite();
    }
    // care done on the other computer (merged into the record) is newer than ours
    else if ((rec.data.needs?.cared ?? 0) > (this.needs.cared ?? 0)) this.needs = currentNeeds(rec.data.needs, Date.now(), this.sleeping);
    // a bath from either computer: whoever has the cat does the washing
    const bathAt = rec.data.bathAt ?? 0;
    if (this.bathSeen < 0) this.bathSeen = bathAt;
    else if (bathAt > this.bathSeen) {
      this.bathSeen = bathAt;
      if (this.hasCat) {
        // mid-jump or up on a window: it gets its bath once it is down
        this.bathPending = this.catVisible;
        this.credit(rec.data.bathBy, 6);
        this.cond.dirt = 0;
        this.dirtyNeeds++;
      }
    }
    if (this.petRecSeen && prevAcc !== rec.data.accessory) {
      this.fx.emit('sparkle', this.view.x, this.groundY - 40 * this.S, 10, { spread: 3 });
      play('sparkle');
    }
    this.petRecSeen = true;
    this.lastLevel = Math.max(this.lastLevel, level(petXp(this.pet)));
  }

  setToys(recs: Rec<Toy>[]) {
    const now = Date.now();
    const seen = new Set<string>();
    for (const r of recs) {
      // food and toys stay on the screen they were put down on
      // everything on the desktop belongs to the screen it was put down on
      // (old records without a screen belong to whoever put them there)
      if (this.me && (r.data.screen ?? r.data.by) !== this.me && r.data.by !== 'cat') continue;
      if (this.goneToys.has(r.id)) continue;
      seen.add(r.id);
      const ex = this.toys.get(r.id);
      const tx = r.data.x * this.W;
      if (ex) {
        ex.rec = r.data;
        if (!ex.dragging) ex.tx = tx;
        ex.removing = 0;
      } else {
        // new since the last update (clock-skew safe: the partner's PC may run fast or slow)
        const fresh = this.toysLoaded ? Math.abs(now - r.data.at) < 10 * 60_000 : now - r.data.at < 5000;
        this.toys.set(r.id, {
          id: r.id,
          kind: r.data.kind,
          x: tx,
          tx,
          y: fresh ? this.groundY + 40 : 0,
          vy: 0,
          pop: fresh ? 0 : 1,
          rec: r.data,
          dragging: false,
          removing: 0,
        });
        if (fresh) {
          play('pop');
          if (r.data.by === this.me) this.sim?.noteAttention(); // food and toys count as attention
          // a beat later, so the toy has landed before the cat turns to it
          setTimeout(() => this.offerToy(r.id, 0), 450);
        }
      }
    }
    this.toysLoaded = true;
    for (const [id, t] of this.toys) {
      if (!seen.has(id) && !t.removing) {
        t.removing = 0.001;
        this.fx.emit('dust', t.x, this.groundY - 6, 8, { speed: 1.4 });
      }
    }
  }

  /**
   * Point the cat at something just put down. When it is busy (carried, mid-air,
   * still eating, walking in from the edge) it tries again for a while.
   */
  private offerToy(id: string, tries: number) {
    const t = this.toys.get(id);
    if (!t || t.removing || tries > 24) return;
    if (!this.hasCat) return;
    let ok = false;
    if (this.catVisible) {
      if (this.sim.favouriteFood() === t.kind) {
        ok = this.sim.excited(t.x, id);
        if (ok) this.fx.emit('heart', this.view.x, this.groundY - this.view.y - 40 * this.S, 8, { spread: 2 });
      } else ok = this.sim.noticeToy(id);
    }
    if (!ok) setTimeout(() => this.offerToy(id, tries + 1), 1200);
  }

  private toyViews(): ToyView[] {
    const out: ToyView[] = [];
    for (const t of this.toys.values()) if (!t.removing && !t.dragging) out.push({ id: t.id, kind: t.kind, x: t.x, permanent: t.rec.permanent });
    return out;
  }

  // ---------------------------------------------------------------------------
  // authority-side effects
  // ---------------------------------------------------------------------------

  /** 0 = normal build, 1 = very chonky. */
  get growth() {
    return Math.max(0.04, growthOf(this.pet).growth);
  }

  get elder() {
    return growthOf(this.pet).elder;
  }

  get chonk() {
    return Math.max(0, Math.min(1, (this.cond.weight - 62) / 28));
  }

  private clampCond() {
    this.cond.weight = Math.max(0, Math.min(100, this.cond.weight));
    this.cond.dirt = Math.max(0, Math.min(100, this.cond.dirt));
  }

  /** Slow changes over time: dirt builds up, weight settles back to normal. */
  private tickCondition() {
    const now = Date.now();
    const h = (now - this.condAt) / 3_600_000;
    if (h < 1 / 360) return; // every 10 s is plenty
    this.condAt = now;
    const n = currentNeeds(this.needs, now, this.sleeping);
    this.cond.dirt += 1.4 * h;
    if (n.fullness < 85) this.cond.weight += (50 - this.cond.weight) * Math.min(1, 0.06 * h);
    if (n.fullness < 15) this.cond.weight -= 1 * h;
    this.clampCond();
  }

  private feed(d: { fullness?: number; thirst?: number; energy?: number; happiness?: number }, xp: number) {
    // eating when already full piles on the pounds; running about works it off and gets mucky
    const before = currentNeeds(this.needs, Date.now(), this.sleeping).fullness;
    if ((d.fullness ?? 0) > 0 && before > 72) this.cond.weight += (d.fullness ?? 0) * 0.16;
    if ((d.energy ?? 0) < 0) {
      this.cond.weight += (d.energy ?? 0) * 0.2;
      this.cond.dirt -= (d.energy ?? 0) * 0.35;
    }
    this.clampCond();
    // `cared` marks these numbers as really changed (not just time passing),
    // so they beat an older copy when the two computers compare notes
    this.needs = { ...bump(currentNeeds(this.needs, Date.now(), this.sleeping), d), cared: Date.now() };
    if (xp > 0) {
      // each computer only adds to its own counter, so XP earned on both
      // sides while apart adds up instead of one overwriting the other
      const by = { ...(this.pet.xpBy ?? {}) };
      const k = this.me || 'solo';
      by[k] = (by[k] ?? 0) + xp;
      this.pet = { ...this.pet, xpBy: by };
    }
    this.dirtyNeeds++;
  }

  private persistPet(force = false) {
    if (!this.hasCat || !this.catVisible) return;
    // never save before the real record has loaded (that once reset the level
    // to 0 after an update), and give the partner a moment to send theirs first
    if (!this.petRecSeen || (!this.connected && Date.now() - this.startedAt < 25_000)) return;
    const now = Date.now();
    if (!force && now - this.lastPersist < 60_000 && this.dirtyNeeds === 0) return;
    if (!force && this.dirtyNeeds > 0 && now - this.lastPersist < 4000) return;
    this.lastPersist = now;
    this.dirtyNeeds = 0;
    const needs = currentNeeds(this.needs, now, this.sleeping);
    this.needs = needs;
    const lvl = level(petXp(this.pet));
    if (lvl > this.lastLevel) {
      this.lastLevel = lvl;
      this.cb.levelUp(lvl);
      if (lvl % 5 === 0 || lvl <= 3) this.remember(`level:${lvl}`, `Reached level ${lvl}`, 'star');
    }
    const d = this.sim.drives;
    const drives = { play: Math.round(d.play), affection: Math.round(d.affection), curiosity: Math.round(d.curiosity) };
    const condition = { weight: Math.round(this.cond.weight * 10) / 10, dirt: Math.round(this.cond.dirt * 10) / 10 };
    this.decayBond();
    ld.patch('pet', 'main', { ...(this.pet.grow != null ? { grow: this.pet.grow } : {}), ...(this.pet.fedBy ? { fedBy: this.pet.fedBy } : {}), needs, xpBy: this.pet.xpBy, drives, habits: this.habits, condition, bond: this.bond, bondAt: this.bondAt }, DEFAULT_PET);
  }

  private learn(kind: 'food' | 'throw' | 'pet', arg?: string) {
    const h = this.habits;
    if (kind === 'food' && arg) h.foods[arg] = (h.foods[arg] ?? 0) + 1;
    if (kind === 'throw') h.throws++;
    if (kind === 'pet') {
      h.pets++;
      this.credit(this.me, 2);
    }
    this.dirtyNeeds++;
  }

  // ---------------------------------------------------------------------------
  // favourite person: care points that fade, whoever has more is its favourite
  // ---------------------------------------------------------------------------

  bond: Record<string, number> = {};
  private bondAt = Date.now();
  private lastFav: string | null | undefined = undefined;

  private decayBond() {
    const days = (Date.now() - this.bondAt) / 86_400_000;
    if (days < 0.01) return;
    const k = Math.pow(0.5, days / 10); // half-life of ten days: keep caring to stay on top
    for (const id of Object.keys(this.bond)) this.bond[id] = Math.round(this.bond[id] * k * 10) / 10;
    this.bondAt = Date.now();
  }

  /** Who it likes best right now, once there is a clear lead. */
  favourite(): string | null {
    return favouriteOf(this.bond, this.me, this.partnerId);
  }

  /** Only the computer with the cat keeps the score (it persists the pet). */
  credit(who: string | undefined, pts: number) {
    if (!who || who === 'cat' || !this.hasCat) return;
    this.decayBond();
    this.bond[who] = Math.min(9999, (this.bond[who] ?? 0) + pts);
    this.dirtyNeeds++;
    const f = this.favourite();
    if (this.lastFav !== undefined && f && f !== this.lastFav) this.cb.favourite?.(f);
    this.lastFav = f;
  }

  private spawnToyAt(kind: ToyKind, x: number): string {
    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const rec: Toy = { kind, x: Math.min(0.95, Math.max(0.05, x / this.W)), y: 0, permanent: false, by: this.me || 'cat', at: Date.now(), screen: this.me || undefined };
    ld.put('toys', id, rec);
    // show it straight away, rolling out from the dock
    this.toys.set(id, { id, kind, x, tx: x, y: 30 * this.S, vy: 200, pop: 0, rec, dragging: false, removing: 0 });
    play('pop');
    return id;
  }

  private removeToy(id: string, eaten: boolean) {
    const t = this.toys.get(id);
    if (t && eaten) this.fx.emit('crumb', t.x, this.groundY - 8, 12);
    // gone at once here; the store catches up
    if (t && !t.removing) t.removing = 0.001;
    this.goneToys.add(id);
    ld.del('toys', id);
  }

  private moveToy(id: string, x: number, final: boolean) {
    const t = this.toys.get(id);
    if (!t) return;
    t.tx = x;
    sendLive({ t: 'toy-move', id, x: x / this.W, y: 0, by: this.me });
    if (final) ld.patch('toys', id, { x: x / this.W });
  }

  private sound(id: string) {
    if (this.quiet()) return; // not a peep during a game, a film or a call
    switch (id) {
      case 'meow':
        return play('meow', 300);
      case 'meow-small':
        return play('meow', 300, 'small');
      case 'meow-happy':
        return play('meow', 300, 'happy');
      case 'purr':
        return play('purr', 1500, 2);
      default:
        return play(id as any, 60);
    }
  }

  private laserTarget(): { x: number; y: number } | null {
    const w = this.care?.wandTarget();
    if (w) return { x: w.x, y: Math.max(0, this.groundY - w.y) };
    const l = this.localLaser ?? (this.remoteLaser && performance.now() - this.remoteLaser.t < 900 ? this.remoteLaser : null);
    if (!l) return null;
    return { x: l.x, y: Math.max(0, this.groundY - l.y) };
  }

  // ---------------------------------------------------------------------------
  // live + bus
  // ---------------------------------------------------------------------------

  onLive(m: LiveMsg) {
    switch (m.t) {
      case 'cat-call': {
        if (!this.hasCat || this.sim.isLeaving) break;
        // out fetching the mail: it goes once it is back
        if (!this.catVisible || this.sim.gone) {
          this.pendingCall = Date.now();
          break;
        }
        // being carried, mid-jump or in the bath: it comes as soon as it can
        if (BUSY.includes(this.sim.mode)) {
          this.pendingCall = Date.now();
          break;
        }
        const now = Date.now();
        if (now < this.refuseUntil || this.recentTrips() >= 3) {
          // called back and forth: the cat has had enough for a bit
          if (now >= this.refuseUntil) {
            this.refuseUntil = now + 30_000;
            this.sim.refuse();
            this.cb.catTravel?.('busy');
          }
          sendLive({ t: 'cat-refuse', by: this.me, secs: Math.ceil((this.refuseUntil - now) / 1000) });
          break;
        }
        this.sendCatAway(true);
        break;
      }
      case 'cat-refuse':
        this.callAt = 0;
        this.cb.catTravel?.('refused', m.secs);
        break;
      case 'cat-peek':
      case 'toy-peek':
        if (!m.on) {
          if (this.peek && (m.t === 'cat-peek') === !this.peek.kind) this.peek = null;
          break;
        }
        if (m.t === 'cat-peek') this.lastPeekY = m.y;
        this.peek = { side: m.side, y: m.y, t: performance.now(), kind: m.t === 'toy-peek' ? m.kind : undefined, at0: this.peek && this.peek.side === m.side ? this.peek.at0 : performance.now() };
        break;
      case 'attn':
        this.partnerIdle = { idle: m.idle, at: Date.now() };
        this.partnerQuiet = !!m.q;
        this.partnerBusy = { secs: m.busy ?? 0, at: Date.now() };
        break;
      case 'blink':
        if (m.by !== this.me) this.blinkFrom();
        break;
      case 'scare':
        if (m.by !== this.me) this.scare();
        break;
      case 'plane':
        if (m.by !== this.me) this.planeIn(m.text);
        break;
      case 'edge-hand':
        if (m.by === this.me) break;
        this.partnerHand = m.on ? { side: m.side, y: m.y * this.H, at: performance.now(), shown: this.partnerHand?.shown ?? performance.now() } : null;
        break;
      case 'knock':
        if (m.by !== this.me) this.knockIn(m.side, m.y);
        break;
      case 'cat-arrived':
        if (this.catHome && this.catHome.at === m.at) this.awaitArrive = 0;
        break;
      case 'laser':
        // their dot only matters where the cat is
        if (m.on && this.hasCat) {
          this.remoteLaser = { x: m.x * this.W, y: m.y * this.H, t: performance.now() };
          this.laserTrail.push({ x: this.remoteLaser.x, y: this.remoteLaser.y, t: performance.now() });
        } else this.remoteLaser = null;
        break;
      case 'tap':
        this.credit(m.by, 1);
        this.applyTap(m.kind);
        // their boop reaches the cat here: it comes up to the glass, looking for them
        if (m.kind === 'boop' && Math.random() < 0.4) setTimeout(() => this.glassPress(), 900);
        break;
      case 'hold':
        this.partnerHold = m.on;
        break;
      case 'toy-move': {
        const t = this.toys.get(m.id);
        if (t && !t.dragging) t.tx = m.x * this.W;
        break;
      }
      case 'goodnight':
        this.applyTap('goodnight');
        break;
    }
  }

  /** Brushed by you: a little cleaner, very happy, purring. */
  brush() {
    if (!this.hasCat || !this.catVisible) return;
    this.cond.dirt = Math.max(0, this.cond.dirt - 18);
    this.clampCond();
    this.sim.stroke();
    this.feed({ happiness: 6 }, 3);
    this.credit(this.me, 2);
    for (let i = 0; i < 3; i++) setTimeout(() => this.fx.emit('sparkle', this.view.x + rnd(-24, 24) * this.S, this.groundY - this.view.y - rnd(10, 40) * this.S, 4, { spread: 1 }), i * 220);
    play('purr', 600, 1.6);
    this.persistPet(true);
  }

  /** Called from the care menu. */
  petCat() {
    if (!this.hasCat || !this.catVisible) return;
    this.sim.pet();
    this.burst('heart', 6);
    play('heart', 200);
  }

  trick() {
    if (!this.hasCat || !this.catVisible) return;
    this.sim.trick();
    this.burst('sparkle', 8);
  }

  nap() {
    if (!this.hasCat || !this.catVisible) return;
    this.sim.napNow();
  }

  // ---------------------------------------------------------------------------
  // the cat as the postie
  // ---------------------------------------------------------------------------

  setMail(items: MailItem[]) {
    this.mail = items;
    if (this.pickup && !items.some((i) => i.id === this.pickup!.item.id)) this.pickup = null;
  }

  private mailFor(c: { col: string; id: string } | null | undefined) {
    return c ? this.mail.find((i) => i.col === c.col && i.id === c.id) : undefined;
  }

  private tickMail() {
    const now = Date.now();
    // coming back from fetching the mail
    if (this.mailTrip?.backAt && now > this.mailTrip.backAt) {
      const t = this.mailTrip;
      this.mailTrip = null;
      if (this.hasCat) {
        this.sim.enter(t.side);
        this.catVisible = true;
        this.enteredAt = now;
        this.carrying = { col: t.item.col, id: t.item.id, kind: t.item.kind };
        play('paw');
      }
      return;
    }
    if (!this.hasCat || !this.catVisible || this.sim.gone || this.mailTrip) return;
    const m = this.sim.mode;
    const free = !BUSY.includes(m) && m !== 'leave' && !this.sim.isEntering && m !== 'chase';
    if (this.leaveAt && now > this.leaveAt && free) {
      this.leaveAt = 0;
      if (this.connected && this.partnerId) this.sendCatAway(true);
      return;
    }
    if (this.carrying) {
      const it = this.mailFor(this.carrying);
      if (!it) {
        // already delivered some other way: nothing to carry any more
        if (now - this.enteredAt > 1500) this.carrying = null;
        return;
      }
      if (it.dir === 'in' && free && (m === 'greet' || now - this.enteredAt > 3500)) return this.dropMail();
      if (it.dir === 'out' && free && !this.leaveAt && this.connected && this.partnerId && now > this.refuseUntil) this.leaveAt = now + 400;
      return;
    }
    // picking up outgoing mail
    if (this.pickup) {
      const p = this.pickup;
      const near = Math.abs(this.sim.x - p.x) < this.sim.catW * 0.7;
      if ((near && (m === 'sniff' || m === 'idle' || m === 'sit')) || now - p.since > 12_000) {
        this.pickup = null;
        this.carrying = { col: p.item.col, id: p.item.id, kind: p.item.kind };
        play('paper');
        this.fx.emit('sparkle', p.x, this.groundY - 10 * this.S, 6, { spread: 1.2 });
        this.cb.mailPicked?.(p.item);
        this.leaveAt = now + 700;
      } else if (free && m !== 'walk' && m !== 'run' && m !== 'sniff' && now - p.since > 1200) this.sim.goSniff(p.x);
      return;
    }
    if (!free || now - this.enteredAt < 2500) return;
    const out = this.connected && this.partnerId && now > this.refuseUntil ? this.mail.find((i) => i.dir === 'out' && now - (this.carried.get(i.id) ?? 0) > 180_000) : undefined;
    if (out) {
      const dir = this.sim.x > this.W / 2 ? -1 : 1;
      const x = Math.max(60, Math.min(this.W - 60, this.view.x + dir * 150 * this.S));
      this.pickup = { item: out, x, since: now };
      play('pop');
      setTimeout(() => this.pickup?.item === out && this.sim.goSniff(x), 500);
      return;
    }
    const inc = this.mail.find((i) => i.dir === 'in');
    if (inc && !['sleep', 'nap', 'eat', 'drink'].includes(m)) {
      // trot off the edge, and come back with it
      const right = this.sim.x > this.W / 2;
      this.mailTrip = { item: inc, side: right ? 'right' : 'left', backAt: 0 };
      this.sim.leave(right ? 1 : -1, true);
    }
  }

  private dropMail() {
    const c = this.carrying;
    if (!c) return;
    this.carrying = null;
    const S = this.S;
    const x = Math.max(80, Math.min(this.W - 80, this.view.x + this.sim.facing * 46 * S));
    play('deliver');
    this.fx.emit('sparkle', x, this.groundY - 14 * S, 10, { spread: 1.6 });
    this.sim.react('kiss');
    this.cb.mailDrop?.(c, x);
  }

  private drawMail(t: number) {
    const ctx = this.ctx;
    const S = this.S;
    if (this.pickup) {
      const im = mailImg(this.pickup.item.kind);
      if (im) {
        const age = (Date.now() - this.pickup.since) / 1000;
        const fall = Math.max(0, 1 - age / 0.45);
        const w = im.width * S * 1.25;
        const h = im.height * S * 1.25;
        const y = this.groundY - h - fall * fall * 160 * S + Math.sin(t * 3) * 1.5;
        ctx.drawImage(im, Math.round(this.pickup.x - w / 2), Math.round(y), w, h);
      }
    }
  }

  /** The mail drawn in the cat's mouth, after the cat itself. */
  private drawCarry(a: Anchor, cx: number, gy: number, footY: number, flip: boolean, bsx: number, bsy: number) {
    const c = this.carrying;
    if (!c) return;
    const im = mailImg(c.kind ?? this.mailFor(c)?.kind ?? 'letter');
    if (!im) return;
    const S = this.S;
    const face = a.face ?? [a.w * 0.7, a.h * 0.35];
    const fx = (face[0] - Math.round(a.w / 2) + 8) * (flip ? -1 : 1);
    const mx = cx + fx * S * bsx;
    const my = gy - (footY - face[1] - 9) * S * bsy;
    const w = im.width * S * 0.62;
    const h = im.height * S * 0.62;
    this.ctx.save();
    this.ctx.translate(mx, my);
    this.ctx.rotate((flip ? -1 : 1) * 0.18);
    this.ctx.drawImage(im, -w * 0.3, -h * 0.3, w, h);
    this.ctx.restore();
  }

  applyTap(kind: 'think' | 'kiss' | 'hug' | 'boop' | 'goodnight') {
    if (this.hasCat && this.catVisible) this.sim.react(kind);
    const cx = this.view.x;
    const cy = this.groundY - 30 * this.S;
    if (kind === 'think' || kind === 'kiss') this.burst('heart', kind === 'kiss' ? 16 : 10);
    if (kind === 'hug') {
      this.glowT = 3;
      this.burst('heart', 8);
    }
    if (kind === 'boop') this.fx.emit('sparkle', cx, cy, 8, { spread: 2 });
    if (kind === 'goodnight') {
      for (let i = 0; i < 40; i++) this.fx.emit('star', rnd(0, this.W), rnd(-40, this.H * 0.3), 1);
    }
  }

  private burst(kind: 'heart' | 'sparkle' | 'confetti', n: number) {
    this.fx.emit(kind, this.view.x, this.groundY - 40 * this.S, n, { spread: 2.2 });
  }

  setLocalLaser(on: boolean) {
    if (!on) {
      this.localLaser = null;
      this.laserRemoteOn = false;
      sendLive({ t: 'laser', on: false, x: 0, y: 0, by: this.me });
    }
  }

  laserCursor(p: { x: number; y: number }) {
    this.localLaser = { x: p.x, y: p.y };
    this.laserTrail.push({ x: p.x, y: p.y, t: performance.now() });
    // the dot only shows on the partner's screen while the cat is over there
    const remote = !this.hasCat && this.connected;
    const now = performance.now();
    if (remote && now - this.lastLaserSend > 33) {
      this.lastLaserSend = now;
      this.laserRemoteOn = true;
      sendLive({ t: 'laser', on: true, x: p.x / this.W, y: p.y / this.H, by: this.me });
    } else if (!remote && this.laserRemoteOn) {
      this.laserRemoteOn = false;
      sendLive({ t: 'laser', on: false, x: 0, y: 0, by: this.me });
    }
  }
  private laserRemoteOn = false;
  /** True when this laser is steering the cat on the partner's screen. */
  get laserIsRemote() {
    return this.laserRemoteOn;
  }

  private flashT = 0;
  laserFlash() {
    this.flashT = 0.25;
    if (this.localLaser) this.fx.emit('sparkle', this.localLaser.x, this.localLaser.y, 6, { spread: 1.5 });
  }

  partnerCame() {
    this.nudge('arrive');
    this.burst('heart', 8);
    this.prints = { side: this.partnerEdge(), t: performance.now() };
    this.wave = null;
  }

  /** The partner went away: a little wave from the shared edge. */
  partnerLeft() {
    this.wave = { side: this.partnerEdge(), t: performance.now() };
  }

  partnerSide() {
    return this.partnerEdge();
  }

  /** The edge your partner's screen sits beyond: where the cat last went. */
  private partnerEdge(): 'left' | 'right' {
    return this.mailTrip?.side ?? (this.lastEdge || 'right');
  }
  lastEdge: 'left' | 'right' | '' = '';
  private prints: { side: 'left' | 'right'; t: number } | null = null;
  private wave: { side: 'left' | 'right'; t: number } | null = null;

  /** Paw prints trotting in from your partner's side, fading as they go. */
  private drawArrivals(ctx: CanvasRenderingContext2D) {
    const now = performance.now();
    const p = Math.max(2, Math.round(this.S));
    if (this.prints) {
      const age = (now - this.prints.t) / 1000;
      if (age > 9) this.prints = null;
      else {
        const dir = this.prints.side === 'right' ? -1 : 1;
        const x0 = this.prints.side === 'right' ? this.W : 0;
        const gy = this.groundY;
        const steps = 14;
        for (let i = 0; i < steps; i++) {
          const appear = i * 0.22;
          if (age < appear) break;
          const a = Math.max(0, Math.min(1, (age - appear) * 4) * (1 - (age - appear) / 5.5));
          if (a <= 0) continue;
          const x = x0 + dir * (40 + i * 26) * (this.S / 1.4) * 1.2;
          const y = gy - 6 * p - (i % 2) * 5 * p;
          ctx.globalAlpha = a * 0.7;
          ctx.fillStyle = '#2a1438';
          const px = Math.round(x);
          const py = Math.round(y);
          ctx.fillRect(px - p, py, 3 * p, 2 * p); // pad
          ctx.fillRect(px - 2 * p, py - 2 * p, p, p); // toes
          ctx.fillRect(px, py - 3 * p, p, p);
          ctx.fillRect(px + 2 * p, py - 2 * p, p, p);
        }
        ctx.globalAlpha = 1;
      }
    }
    if (this.wave) {
      const age = (now - this.wave.t) / 1000;
      if (age > 4.2) this.wave = null;
      else {
        const a = Math.min(1, age * 3, (4.2 - age) * 2);
        const right = this.wave.side === 'right';
        const slide = Math.min(1, age * 2.5, (4.2 - age) * 2.5);
        const hx = right ? this.W - slide * 14 * p : slide * 14 * p;
        const hy = this.groundY - 40 * p;
        const rot = Math.sin(age * 9) * 0.45;
        ctx.save();
        ctx.globalAlpha = a;
        ctx.translate(Math.round(hx), Math.round(hy));
        ctx.rotate(right ? -0.35 + rot : 0.35 - rot);
        // a pixel paw-hand: arm, palm, fingers
        const HAND = ['.o.o.o.', 'ofofofo', 'offffo.', 'offffo.', '.offo..', '.offo..', '.offo..'];
        const pal: Record<string, string> = { o: '#2a1438', f: '#fff3e6' };
        for (let r = 0; r < HAND.length; r++)
          for (let c = 0; c < HAND[r].length; c++) {
            const k = HAND[r][c];
            if (k === '.') continue;
            ctx.fillStyle = pal[k];
            ctx.fillRect((c - 3) * p, (r - 2) * p, p, p);
          }
        ctx.restore();
      }
    }
  }

  private get dockX() {
    return this.dockSide === 'right' ? this.W - 110 * this.S : this.W / 2 + rnd(-80, 80);
  }

  /** Rule-based nudges (see PetSim.nudge). */
  nudge(kind: 'arrive' | 'letter' | 'break') {
    if (this.hasCat && this.catVisible) this.sim.nudge(kind, this.dockX);
    if (kind !== 'arrive') this.cb.nudged?.(kind);
  }

  /** Every few hours the cat finds something and brings it over. */
  findGift() {
    this.giftAt = Date.now() + rnd(2, 4) * 3_600_000;
    localStorage.setItem('ld-gift-at', String(this.giftAt));
    const t = randomTrinket(this.lastTrinket);
    this.lastTrinket = t.id;
    localStorage.setItem('ld-gift-last', t.id);
    const c = this.cursor;
    const m = 90 * this.S;
    let x = c && Date.now() - c.t < 20_000 ? c.x + rnd(-50, 50) : this.view.x + (Math.random() < 0.5 ? -1 : 1) * rnd(90, 200);
    x = Math.max(m, Math.min(this.W - m, x));
    this.sim.present(x + (x > this.view.x ? -1 : 1) * 40 * this.S);
    setTimeout(() => this.cb.foundGift?.(t.id, x), 1700);
  }

  /** Carry a parcel over: the cat runs off towards the partner's screen. */
  deliver(): boolean {
    if (!this.hasCat || !this.catVisible || !this.connected || !this.partnerId || this.sim.gone || this.sim.mode === 'leave') return false;
    this.sendCatAway(true);
    return true;
  }

  /** A countdown reached zero: confetti everywhere and a very happy cat. */
  celebrate() {
    for (let i = 0; i < 9; i++) this.fx.emit('confetti', (this.W * (i + 0.5)) / 9, this.H * 0.45, 22, { spread: 4 });
    if (this.hasCat && this.catVisible) {
      this.sim.react('hug');
      this.burst('heart', 10);
    }
    play('levelUp');
  }

  /** Both stayed for the whole focus session. */
  focusReward() {
    if (this.hasCat) this.feed({ happiness: 25 }, 40);
    this.burst('heart', 12);
    this.fx.emit('confetti', this.view.x, this.groundY - 60, 50, { spread: 3 });
  }

  /** What it wears right now: status flags and focus sessions win over the outfit. */
  private worn(): string | null {
    const f = this.myFlag ?? this.partnerFlag;
    if (this.focus || f === 'studying') return 'glasses';
    if (f === 'gaming') return 'headphones';
    if (this.pet.accessory) return this.pet.accessory;
    // dressed for what you are doing: reading glasses while you code or read,
    // a nightcap for a nap in the small hours
    const m = this.sim.mode;
    const h = new Date().getHours();
    if ((m === 'sleep' || m === 'nap') && h >= 0 && h < 5) return 'beanie';
    if (this.deskLife && ['code', 'read', 'office'].includes(this.sense.kind) && this.idleSecs < 120 && ['sit', 'loaf', 'idle', 'groom', 'focus'].includes(m)) return 'glasses';
    return null;
  }

  /** The cursor resting still near its face is a slow blink from you: it may blink back. */
  private checkSlowBlink() {
    const c = this.cursor;
    if (!c || !this.hasCat || !this.catVisible || this.drag || this.care.tool || this.scareT >= 0) return;
    const now = performance.now();
    if (now - c.movedAt < 1600 || now - c.t > 6000) return;
    const f = this.faceAt;
    if (!f || Math.hypot(c.x - f.x, c.y - f.y) > 46 * this.S) return;
    if (!this.sim.slowBlink()) return;
    this.fx.emit('heart', f.x, f.y - 14 * this.S, 3, { spread: 0.8 });
    // the love goes over to the other screen too
    if (this.connected && this.partnerId) sendLive({ t: 'blink', by: this.me });
    this.remember('first:blink', 'Slow-blinked back at you (that is cat for I love you)', 'heart');
    this.feed({ happiness: 5 }, 2);
  }

  /** They slow-blinked at the cat over there: a few hearts drift in from their side. */
  private blinkFrom() {
    const side = this.partnerEdge();
    const x = side === 'left' ? 24 * this.S : this.W - 24 * this.S;
    const y = this.groundY - 120 * this.S;
    for (let i = 0; i < 4; i++) setTimeout(() => this.fx.emit('heart', x, y - i * 22 * this.S, 2, { spread: 1.2 }), i * 260);
  }

  private get idleSecs() {
    return this.desk.idle + ((Date.now() - this.desk.t) / 1000) * (this.desk.idle > 1 ? 1 : 0);
  }

  /** Slow timers: presents, and a break after hours at the computer. */
  private tickLife() {
    const now = Date.now();
    const idle = this.idleSecs;
    if (idle > 300) this.activeSince = now;
    const mode = this.sim.mode;
    if (this.hasCat && this.catVisible && !this.sim.gone && idle < 60 && now > this.giftAt && !['sleep', 'nap', 'loaf', 'held', 'fall', 'jump', 'leave', 'focus'].includes(mode))
      this.findGift();
    if (now - this.activeSince > 90 * 60_000 && now - this.lastBreak > 90 * 60_000 && !this.focus && !this.quiet()) {
      this.lastBreak = now;
      this.bottleUntil = now + 25_000;
      this.nudge('break');
    }
    if (Math.floor(now / 30_000) !== Math.floor((now - 1000) / 30_000)) {
      this.checkLate();
      this.checkSharedBreak();
    }
    // back after a good while away: it comes right up to the glass to see you
    if (idle > 600) this.longAway = true;
    else if (this.longAway && idle < 2) {
      this.longAway = false;
      if (this.trust() > 0 && Math.random() < 0.6) setTimeout(() => this.glassPress(), 1600);
    }
    // and every few hours, just because
    if (now > this.nextGlass && idle < 20 && this.cursor && performance.now() - this.cursor.movedAt < 15_000) {
      this.nextGlass = now + (this.glassPress() ? rnd(2, 4) * 3_600_000 : 5 * 60_000);
      localStorage.setItem('ld-glass-at', String(this.nextGlass));
    }
    // a cat that knows you well comes to say hello when the computer starts
    if (!this.greeted && this.petRecSeen && now - this.startedAt > 4000) {
      this.greeted = true;
      if (this.trust() === 2 && idle < 30 && !this.quiet() && !this.sim.gone) this.sim.greet();
    }
  }

  // ---------------------------------------------------------------------------
  // pointer
  // ---------------------------------------------------------------------------

  private hitToy(x: number, y: number): ToyDisplay | null {
    const S = this.S;
    for (const t of [...this.toys.values()].reverse()) {
      if (t.removing) continue;
      const im = img(toyPath(t.kind));
      if (!im) continue;
      const w = im.width * S;
      const h = im.height * S;
      const ty = this.toyY(t);
      if (x > t.x - w / 2 - 4 && x < t.x + w / 2 + 4 && y > ty - h - 4 && y < ty + 4) return t;
    }
    return null;
  }

  private hitCat(x: number, y: number) {
    if (!this.catVisible || this.sim.gone) return false;
    const b = this.catBox;
    return x > b.x && x < b.x + b.w && y > b.y && y < b.y + b.h;
  }

  /** Returns true if the overlay should capture the mouse at this point. */
  pointerMove(x: number, y: number): boolean {
    if (this.scareT >= 0) return true; // the scare swallows the mouse
    if (this.planeAt(x, y)) return true;
    this.trackCursor(x, y);
    this.trackJitter(x);
    const pc = this.parcelAt(x, y);
    this.hoverParcel = pc;
    if (pc) return true;
    const gf = this.glass?.face;
    if (gf && x > gf.x && x < gf.x + gf.w && y > gf.y && y < gf.y + gf.h && this.glassK() > OverlayEngine.GLASS_IN) return true;
    this.care.pointerMove(x, y);
    if (this.care.capturing) return true;
    if (this.drag) {
      const d = this.drag;
      const now = performance.now();
      d.hist.push({ x, y, t: now });
      if (d.hist.length > 12) d.hist.shift();
      if (Math.hypot(x - d.sx, y - d.sy) > 5) d.moved = true;
      if (d.kind === 'cat' && d.moved) {
        if (this.sim.mode !== 'held') this.startCatDrag();
        const cx = x - d.ox;
        const cy = this.groundY - (y - d.oy);
        const v = this.velocity();
        this.sim.drag(cx, cy, v.vx);
        this.anchorHint = this.ledgeUnder(cx, cy);
        // pressed up against a side edge: it pokes out on the partner's screen
        const raw = this.edgeAt(x);
        const e = raw && this.canSendOver() ? raw : 0;
        // at the edge but it cannot go: say why instead of failing quietly
        this.edgeNote = raw && !e && this.partnerId ? (!this.connected ? `${this.partnerName || 'They'} is offline` : Date.now() < this.refuseUntil ? 'Too dizzy to travel' : '') : '';
        this.edgeNoteDir = raw;
        if (e) this.sendPeek('cat', true, e, y);
        else if (this.edgeHold) this.sendPeek('cat', false, this.edgeHold, y);
        if (e && !this.edgeHold) play('pop');
        this.edgeHold = e;
      }
      if (d.kind === 'toy' && d.moved) {
        const t = this.toys.get(d.id!);
        if (t) {
          t.dragging = true;
          t.tx = t.x = x;
          t.y = Math.max(0, this.groundY - y - 8);
          if (now - this.lastDragSend > 50) {
            this.lastDragSend = now;
            sendLive({ t: 'toy-move', id: t.id, x: x / this.W, y: 0, by: this.me });
          }
          const e = this.connected && this.partnerId ? this.edgeAt(x) : 0;
          if (e) this.sendPeek('toy', true, e, y, t.kind);
          else if (this.edgeHold) this.sendPeek('toy', false, this.edgeHold, y, t.kind);
          this.edgeHold = e;
        }
      }
      return true;
    }
    const overCat = this.hitCat(x, y);
    if (overCat) this.trackStroke(x, y);
    // rolled over: a rub is lovely... or a trap
    if (overCat && this.sim.mode === 'belly' && (this.cursor?.speed ?? 0) > 60 && performance.now() - this.lastRub > 450) {
      this.lastRub = performance.now();
      const r = this.sim.rubBelly();
      if (r === 'purr') this.fx.emit('heart', x, y - 10 * this.S, 1, { spread: 0.6 });
      if (r === 'grab') {
        this.fx.emit('sparkle', x, y, 6, { spread: 1.2 });
        this.remember('first:grab', 'Caught someone with the belly trap', 'paw');
      }
    }
    if (overCat !== this.hoverCat) {
      this.hoverCat = overCat;
      this.cb.catHover(overCat ? { x: this.view.x, y: this.catBox.y, name: this.pet.name } : null);
    }
    // a fullscreen game or film: never catch the mouse by accident
    if (this.sense.fullHere && !this.care.tool) return false;
    return overCat || !!this.hitToy(x, y) || this.hitSign(x, y) || !!this.care.overBowl(x, y);
  }

  /** Slow back-and-forth over the head is a stroke; it makes the cat purr. */
  private trackStroke(x: number, y: number) {
    const st = this.stroke;
    const b = this.catBox;
    const now = performance.now();
    const onHead = y < b.y + b.h * 0.6;
    const slow = (this.cursor?.speed ?? 0) < 1100;
    const dx = x - st.lastX;
    st.lastX = x;
    // a fast scrub back and forth: ruffled fur
    if (!slow && Math.abs(dx) > 4) {
      const d = Math.sign(dx);
      if (this.scrub.dir && d !== this.scrub.dir) this.scrub.flips.push(now);
      this.scrub.dir = d;
      this.scrub.flips = this.scrub.flips.filter((t) => now - t < 1200);
      if (this.scrub.flips.length >= 4) {
        this.scrub.flips = [];
        this.sim.ruffle();
        for (let i = 0; i < 6; i++) this.fx.emit('dust', b.x + Math.random() * b.w, b.y + Math.random() * b.h * 0.6, 1, { spread: 1.4 });
      }
      return;
    }
    if (!onHead || !slow || Math.abs(dx) < 1) return;
    const dir = Math.sign(dx);
    if (st.dir && dir !== st.dir) st.flips.push(now);
    st.dir = dir;
    st.flips = st.flips.filter((t) => now - t < 2600);
    if (st.flips.length >= 3) {
      this.sim.stroke();
      if (Math.random() < 0.3) this.fx.emit('heart', this.view.x + rnd(-14, 14) * this.S, b.y + 4, 1, { spread: 0.6 });
    }
  }

  private scrub = { dir: 0, flips: [] as number[] };

  /** Throw speed from the drag's recent pointer samples (pass them in once the drag has ended). */
  private velocity(hist?: { x: number; y: number; t: number }[]) {
    const now = performance.now();
    const all = hist ?? this.drag?.hist ?? [];
    if (all.length < 2) return { vx: 0, vy: 0 };
    // the movement just before the last sample...
    const last = all[all.length - 1];
    const h = all.filter((p) => last.t - p.t < 120);
    if (h.length < 2) return { vx: 0, vy: 0 };
    const a = h[0];
    const dt = Math.max(0.016, (last.t - a.t) / 1000);
    // ...fading out if the mouse was held still before letting go
    const k = Math.max(0, Math.min(1, 1 - (now - last.t - 60) / 150));
    return { vx: ((last.x - a.x) / dt) * k, vy: (-(last.y - a.y) / dt) * k };
  }

  /** Send a toy or treat over to the partner's screen. */
  private throwToy(t: ToyDisplay, dir: 1 | -1) {
    if (!this.partnerId) return;
    this.fx.emit('sparkle', t.x, this.groundY - t.y - 10 * this.S, 8, { spread: 2 });
    play('whoosh');
    this.goneToys.add(t.id);
    t.removing = 0.001;
    ld.patch('toys', t.id, { screen: this.partnerId, x: dir > 0 ? 0.06 : 0.94, at: Date.now(), permanent: false });
    this.cb.toyThrown?.(t.kind);
  }

  private startCatDrag() {
    // picked up on the way out: whoever holds it decides
    this.departing = null;
    this.sim.grab();
  }

  pointerDown(x: number, y: number, button: number) {
    if (this.care.pointerDown(x, y, button)) return;
    const gf = this.glass?.face;
    if (gf && x > gf.x && x < gf.x + gf.w && y > gf.y && y < gf.y + gf.h) {
      this.boopGlass(x, y);
      return;
    }
    const pc = this.parcelAt(x, y);
    if (pc) {
      this.parcels = this.parcels.filter((q) => q !== pc);
      this.hoverParcel = null;
      this.fx.emit('sparkle', pc.x, this.groundY - pc.h - 10 * this.S, 8, { spread: 1.4 });
      play('pop');
      if (button !== 2) ld.showDownload(pc.path);
      return;
    }
    const pl = this.planeAt(x, y);
    if (pl) {
      pl.open = true;
      play('paper');
      this.remember('first:plane', 'Caught the first paper plane', 'letter');
      this.fx.emit('sparkle', pl.x, pl.y, 8);
      this.cb.planeOpened?.(pl.text);
      return;
    }
    if (button === 2) {
      if (this.hitCat(x, y)) {
        this.cb.catMenu?.({ x: this.view.x, y: this.catBox.y });
        return;
      }
      const t = this.hitToy(x, y);
      if (t) {
        play('pop');
        this.removeToy(t.id, false);
      }
      return;
    }
    if (this.hitSign(x, y)) {
      this.hugAnswered = true;
      this.signBox = null;
      this.cb.hugSign?.();
      if (this.hasCat && this.catVisible) this.sim.react('hug');
      this.burst('heart', 12);
      return;
    }
    if (this.hitCat(x, y)) {
      const groundPt = this.groundY - this.view.y;
      this.drag = { kind: 'cat', ox: x - this.view.x, oy: y - groundPt, sx: x, sy: y, t0: performance.now(), moved: false, hist: [{ x, y, t: performance.now() }] };
      return;
    }
    const t = this.hitToy(x, y);
    if (t) this.drag = { kind: 'toy', id: t.id, ox: 0, oy: 0, sx: x, sy: y, t0: performance.now(), moved: false, hist: [] };
  }

  pointerUp(x: number, y: number) {
    const wasCare = this.care.capturing;
    this.care.pointerUp();
    if (wasCare && !this.drag) return;
    const d = this.drag;
    this.drag = null;
    if (!d) return;
    if (d.kind === 'cat') {
      if (!d.moved) {
        // a click is a pet; a double click is a trick; a flurry gets swatted at
        const now = performance.now();
        const last = this.clicks[this.clicks.length - 1] ?? 0;
        if (now - last < 320 && this.clicks.length < 3) {
          this.clicks.push(now);
          this.sim.trick();
          this.burst('sparkle', 8);
          return;
        }
        this.clicks = this.clicks.filter((t) => now - t < 1600);
        this.clicks.push(now);
        if (this.clicks.length >= 4) {
          this.clicks = [];
          this.sim.batCursor(x);
          return;
        }
        // right on the nose: a sneeze, or a nibble
        const f = this.faceAt;
        if (f && Math.hypot(x - f.x, y - f.y) < 9 * this.S) {
          const r = this.sim.poke();
          if (r) {
            if (r === 'nibble') this.fx.emit('heart', f.x, f.y - 6 * this.S, 1, { spread: 0.5 });
            this.remember('first:boop', 'Got booped on the nose', 'paw');
            return;
          }
        }
        this.sim.pet();
        this.burst('heart', 6);
        play('heart', 200);
        return;
      }
      const v = this.velocity(d.hist);
      const e = this.edgeHold;
      this.edgeHold = 0;
      this.edgeNote = '';
      if (e) this.sendPeek('cat', false, e, y);
      if (e && this.canSendOver()) {
        // let go at the shared edge: over it goes
        this.anchorHint = null;
        this.sim.flingOut(e, v.vy);
        return;
      }
      // set down on a window edge (not thrown): it sits up there
      const hint = this.anchorHint;
      this.anchorHint = null;
      if (hint && Math.hypot(v.vx, v.vy) < 900) {
        this.sim.anchorOn(hint);
        this.fx.emit('sparkle', this.view.x, this.groundY - hint.h - 6 * this.S, 8, { spread: 1.6 });
        play('pop');
        return;
      }
      this.sim.release(v.vx, v.vy);
      // a real throw towards the nearer side edge: it goes all the way over
      const dir: 0 | 1 | -1 = Math.abs(v.vx) > 1200 ? (v.vx > 0 ? 1 : -1) : 0;
      if (dir && (dir > 0 ? x > this.W * 0.45 : x < this.W * 0.55) && this.canSendOver()) this.sim.aimOut(dir);
      return;
    }
    if (d.kind === 'toy') {
      const t = this.toys.get(d.id!);
      if (!t) return;
      if (!d.moved) {
        // click a toy: the cat comes over to look
        t.pop = 0.6;
        play('boop');
        if (this.hasCat && this.catVisible && !this.sim.noticeToy(t.id)) this.sim.react('boop');
        return;
      }
      t.dragging = false;
      t.vy = 0;
      const e = this.edgeHold;
      this.edgeHold = 0;
      if (e) this.sendPeek('toy', false, e, y, t.kind);
      // dropped at a side edge, or thrown hard towards the nearer one: it goes over
      const v = this.velocity(d.hist);
      const toward: 0 | 1 | -1 = Math.abs(v.vx) > 1500 && (v.vx > 0 ? x > this.W * 0.7 : x < this.W * 0.3) ? (v.vx > 0 ? 1 : -1) : 0;
      const dir = e || toward;
      if (dir && this.connected && this.partnerId) {
        this.throwToy(t, dir);
        return;
      }
      ld.patch('toys', t.id, { x: Math.min(0.98, Math.max(0.02, x / this.W)) });
      // a treat tossed up near the cat: it leaps and snatches it out of the air
      if (['sushi', 'fish', 'cupcake'].includes(t.kind) && t.y > 40 * this.S && this.hasCat && this.catVisible && !this.quiet()) {
        const speed = Math.hypot(v.vx, v.vy);
        if (this.sim.catchToy(t.id, t.x, t.y, speed > 900)) this.remember('first:catch', 'Caught a treat in mid-air', 'star');
      }
    }
  }

  // ---------------------------------------------------------------------------
  // frame
  // ---------------------------------------------------------------------------

  private tick = (now: number) => {
    this.raf = requestAnimationFrame(this.tick);
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    this.voiceLevel *= Math.exp(-dt * 9);
    this.tickHands(now);
    // A partner who vanished mid-hug must not leave it stuck.
    if (!this.connected) this.partnerHold = false;

    // The partner has been offline for a while: the cat is ours now, so it
    // stays here when they come back instead of walking straight off.
    const nowMs = Date.now();
    if (this.connected) this.lastConnectedAt = nowMs;
    else if (this.partnerId && this.catHome && this.catHome.home !== this.me && nowMs - this.lastConnectedAt > OFFLINE_GRACE) {
      const rec: CatHome = { home: this.me, from: this.catHome.from, at: nowMs, by: this.me, carry: this.catHome.carry ?? null };
      this.catHome = rec;
      ld.put('couple', 'cat', rec);
    }
    // We sent the cat over, but the other screen never said it arrived: bring it back.
    // (generous: on a slow link the record can take a while to get there)
    if (this.awaitArrive && nowMs - this.awaitArrive > 30_000) {
      this.awaitArrive = 0;
      if (this.connected && this.catHome && this.catHome.home === this.partnerId) {
        const rec: CatHome = { home: this.me, from: this.catHome.from === 'left' ? 'right' : 'left', at: nowMs, by: this.me, carry: this.catHome.carry ?? null };
        this.catHome = rec;
        ld.put('couple', 'cat', rec);
        this.cb.catTravel?.('lost');
      }
    }
    // A call we made: tell the person if the cat never came.
    if (this.callAt && this.hasCat) this.callAt = 0;
    if (this.callAt && nowMs - this.callAt > 30_000) {
      this.callAt = 0;
      this.cb.catTravel?.('nocome');
    }
    // A call that came while it was busy (carried, jumping, bathing).
    if (this.pendingCall) {
      if (nowMs - this.pendingCall > 15_000 || !this.hasCat) this.pendingCall = 0;
      else if (this.catVisible && !this.sim.gone && !BUSY.includes(this.sim.mode) && !this.sim.isLeaving && !this.mailTrip) {
        this.pendingCall = 0;
        this.sendCatAway(true);
      }
    }
    // On its way over: if something knocked it out of the walk, set off again.
    if (this.departing) {
      if (nowMs > this.departing.until || this.sim.gone || !this.catVisible || !this.connected || !this.partnerId) this.departing = null;
      else if (!this.sim.isLeaving && !BUSY.includes(this.sim.mode)) this.sim.leave(this.departing.dir, this.departing.run);
    }

    const want = this.hasCat;
    if (want && (!this.catVisible || this.sim.gone) && !this.mailTrip) {
      // The cat comes in from the edge the partner's screen is on. On first
      // start it is simply here already.
      if (Date.now() - this.startedAt < 1500 && !this.catHome) this.sim.gone = false;
      else {
        const h = this.catHome?.home === this.me ? this.catHome : null;
        // thrown over: it comes flying in, at the height it was held at
        if (h?.how === 'fling' && Math.abs(Date.now() - h.at) < 20_000) this.sim.enterFlung(h.from, this.lastPeekY);
        else this.sim.enter(h ? h.from : 'left');
      }
      this.peek = null;
      // whatever it carried over comes in with it
      this.carrying = this.catHome?.home === this.me ? this.catHome.carry ?? null : null;
      this.enteredAt = Date.now();
      this.catVisible = true;
      if (this.catHome?.how !== 'fling') this.trips.push(Date.now()); // being thrown over is not being called
      if (this.connected && Date.now() - this.startedAt > 1500) {
        const how = this.catHome?.home === this.me ? this.catHome.how : undefined;
        this.cb.catTravel?.(how === 'fling' ? 'flungIn' : how === 'wander' ? 'wanderIn' : 'arrived');
        setTimeout(() => play('chirp'), 700);
      }
    } else if (!want && this.catVisible && !this.sim.gone && this.sim.mode !== 'leave' && this.sim.mode !== 'held') {
      // The record says the cat is over there (we just reconnected): off it goes.
      this.sim.leave(undefined, true);
    }

    this.care.update(dt);
    let s: PetSnap = this.snap ?? this.sim.update(0);
    if (this.catVisible) {
      s = this.sim.update(dt);
      this.snap = s;
      this.checkSlowBlink();
      if (s.mode !== this.prevMode) {
        if (s.mode === 'wet' && this.prevMode !== 'bath') this.cond.dirt -= 45;
        this.prevMode = s.mode ?? '';
        this.clampCond();
      }
      if (s.mode === 'warm') this.cond.dirt += dt * 0.08;
      this.tickCondition();
      this.tickLife();
      if (this.bathPending && !this.sim.gone && this.sim.bath()) this.bathPending = false;
      this.view.x = s.x * this.W;
      this.view.y = this.sim.abs;
      if (this.sim.gone && this.mailTrip) {
        // popped out to fetch the mail: back in a moment, with it
        this.catVisible = false;
        if (!this.mailTrip.backAt) this.mailTrip.backAt = Date.now() + 2600;
      } else if (this.sim.gone) {
        // walked fully off the screen edge
        this.catVisible = false;
        if (this.sim.exitHow !== 'fling') this.trips.push(Date.now());
        if (want && this.connected && this.partnerId) {
          const side = this.view.x > this.W / 2 ? 'left' : 'right';
          const rec: CatHome = { home: this.partnerId, from: side, at: Date.now(), by: this.me, carry: this.carrying, how: this.sim.exitHow };
          if (this.carrying) this.carried.set(this.carrying.id, Date.now());
          this.catHome = rec;
          this.awaitArrive = rec.at;
          this.persistPet(true);
          ld.put('couple', 'cat', rec);
          this.cb.catTravel?.(rec.how === 'fling' ? 'flung' : rec.how === 'wander' ? 'wandered' : 'left');
          if (rec.how === 'fling') this.remember('first:fling', 'Flew all the way to the other screen', 'star');
          else if (rec.how === 'wander') this.remember('first:wander', 'Wandered off to see the other one by itself', 'cat');
          else this.remember('first:visit', 'First trip to the other screen', 'cat');
        } else if (want) {
          // nowhere to go (partner went offline on the way): come straight back
          this.sim.enter(this.view.x > this.W / 2 ? 'right' : 'left');
          this.catVisible = true;
        }
      }
      this.persistPet();
    }

    if (this.catVisible && this.sim.isExiting && Math.random() < 0.5) this.fx.emit('sparkle', this.view.x, this.groundY - this.view.y - 20 * this.S, 1, { spread: 1 });
    this.sendAttn();
    this.tickMail();
    this.updateToys(dt);
    this.tickParcels(dt);
    this.tickGlass();
    this.emitPoseFx(s, dt);
    this.fx.update(dt);
    this.draw(s, dt);
  };

  private updateToys(dt: number) {
    for (const t of this.toys.values()) {
      if (t.removing) {
        t.removing += dt;
        if (t.removing > 0.35) this.toys.delete(t.id);
        continue;
      }
      t.x += (t.tx - t.x) * (1 - Math.exp(-dt * (t.kind === 'butterfly' ? 2.5 : 9)));
      t.pop = Math.min(1, t.pop + dt * 3);
      if (!t.dragging && t.y > 0) {
        t.vy -= 2400 * dt;
        t.y += t.vy * dt;
        if (t.y <= 0) {
          t.y = 0;
          if (t.vy < -300) {
            t.vy = -t.vy * 0.35;
            this.fx.emit('dust', t.x, this.groundY - 2, 5);
          } else t.vy = 0;
        }
      }
      if (t.rec.kind === 'campfire' && Math.random() < dt * 6) this.fx.emit('ember', t.x + rnd(-6, 6) * this.S, this.groundY - 16 * this.S, 1);
    }
  }

  private emitPoseFx(s: PetSnap, dt: number) {
    const S = this.S;
    const head = { x: this.view.x + (s.flip ? -1 : 1) * 16 * S, y: this.groundY - this.view.y - 32 * S };
    const r = Math.random();
    switch (s.fx) {
      case 'crumbs':
        if (r < dt * 10) this.fx.emit('crumb', head.x, this.groundY - 6 * S, 1);
        break;
      case 'drops':
        if (r < dt * 8) this.fx.emit('drop', head.x, this.groundY - 6 * S, 1);
        break;
      case 'zzz':
        if (r < dt * 0.9) this.fx.emit('zzz', this.view.x + (s.flip ? -1 : 1) * 10 * S, this.groundY - this.view.y - 30 * S, 1);
        break;
      case 'warm':
        if (r < dt * 3) this.fx.emit('sparkle', this.view.x + rnd(-20, 20) * S, this.groundY - rnd(10, 40) * S, 1);
        break;
      case 'drip':
        if (r < dt * 14) this.fx.emit('drop', this.view.x + rnd(-22, 22) * S, this.groundY - rnd(8, 40) * S, 1, { vy: 20 });
        break;
      case 'puff':
        if (r < dt * 40) this.fx.emit('dust', head.x + (s.flip ? -1 : 1) * 10 * S, head.y + 8 * S, 2, { speed: 1.5 });
        break;
      case 'notes':
        if (r < dt * 2.5) this.fx.emit('note', this.view.x + rnd(-20, 20) * S, this.groundY - 50 * S, 1);
        break;
      case 'dust':
        this.fx.emit('dust', this.view.x, this.groundY - this.view.y - 2, 10, { speed: 1.6 });
        break;
      case 'shiver':
        if (this.weather === 'rain' && r < dt * 14)
          this.fx.emit('drop', this.view.x + rnd(-26, 26) * S, this.groundY - this.view.y - rnd(60, 80) * S, 1, { vy: rnd(40, 90), vx: 0 });
        break;
      case 'bath':
        if (r < dt * 26) this.fx.emit('sparkle', this.view.x + rnd(-24, 24) * S, this.groundY - this.view.y - rnd(4, 44) * S, 1, { color: pick(['#ffffff', '#cfe9ff', '#a8d8ff']), vy: -rnd(20, 60), max: rnd(0.6, 1.2) });
        break;
      case 'purr':
        if (r < dt * 2.2) this.fx.emit('heart', head.x + rnd(-6, 6) * S, head.y - 4 * S, 1, { spread: 0.4, speed: 0.5 });
        break;
      case 'shake':
        if (r < dt * 30) this.fx.emit('drop', this.view.x + rnd(-1, 1) * 26 * S, this.groundY - this.view.y - rnd(10, 36) * S, 1, { vy: -rnd(40, 140), vx: rnd(-1, 1) * 260 });
        break;
      case 'dizzy':
        if (r < dt * 7) this.fx.emit('star', head.x + Math.cos(performance.now() / 160) * 14 * S, head.y - 6 * S, 1, { vy: -12, vx: rnd(-20, 20), max: 0.7 });
        break;
    }
    if (s.mood === 'love' && r < dt * 4) this.fx.emit('heart', head.x, head.y, 1);
    // a very dirty cat gets wavy stink lines
    if (this.cond.dirt > 75 && r < dt * 1.3) this.fx.emit('dust', this.view.x + rnd(-18, 18) * S, this.groundY - this.view.y - rnd(30, 46) * S, 1, { color: '#9fb07e', vy: -rnd(18, 30), vx: rnd(-6, 6), max: 1.6, size: 1.6 });
    if (this.musicOn && s.fx !== 'notes' && r < dt * 0.4) this.fx.emit('note', this.view.x + rnd(-30, 30) * S, this.groundY - 45 * S, 1);
  }

  /** Height of the highest surface at or below `h` under x (for the shadow). */
  private surfaceUnder(x: number, h: number): number {
    let best = 0;
    for (const l of this.ledgeViews()) if (x >= l.x0 && x <= l.x1 && l.h <= h + 2 && l.h > best) best = l.h;
    return best;
  }

  private toyY(t: ToyDisplay) {
    const bob = t.kind === 'butterfly' ? 34 * this.S + Math.sin(performance.now() / 380 + t.x) * 6 * this.S : 0;
    return this.groundY - t.y - bob;
  }

  private draw(s: PetSnap, dt: number) {
    const ctx = this.ctx;
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, this.W, this.H);
    ctx.imageSmoothingEnabled = false;
    const S = this.S;
    const t = performance.now() / 1000;

    // hug glow
    this.glowT = Math.max(0, this.glowT - dt);
    const glow = Math.max(this.glowT > 0 ? Math.min(1, this.glowT) * 0.5 : 0, this.togetherT > 0 ? 0.45 : 0);
    if (glow > 0.01) {
      const g = ctx.createRadialGradient(this.view.x, this.groundY, 10, this.view.x, this.groundY, Math.max(this.W, this.H) * 0.7);
      g.addColorStop(0, `rgba(255, 196, 120, ${0.42 * glow})`);
      g.addColorStop(0.45, `rgba(255, 170, 110, ${0.16 * glow})`);
      g.addColorStop(1, 'rgba(255, 160, 100, 0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, this.W, this.H);
    }

    this.drawMail(t);
    if (this.parcels.length) this.drawParcels(t);

    // toys (behind the cat)
    const boxId = s.fx?.startsWith('box:') ? s.fx.slice(4) : '';
    this.care.drawBowls(ctx, t);
    for (const toy of this.toys.values()) {
      this.drawToy(toy, t);
    }

    this.drawPeek(t);
    if (this.anchorHint && this.drag?.kind === 'cat') this.drawAnchorHint(this.anchorHint, t);

    // cat
    let pose = s.pose;
    if (s.mode === 'zoomies' || s.mode === 'run') pose = pose.replace(/^walk\d?/, 'run');
    this.advanceWalk(pose, dt);
    if (!this.catVisible) this.catBox = { x: -999, y: -999, w: 0, h: 0 };
    if (this.glass && this.catVisible) this.drawGlass(s, t);
    else if (this.catVisible) {
      const nc = this.natCtx;
      nc.setTransform(1, 0, 0, 1, 0, 0);
      nc.clearRect(0, 0, this.nat.width, this.nat.height);
      const a = drawCat(nc, pose, this.worn(), this.pet.breed, this.catLook(pose, s, t));
      // the hand-drawn cat comes at native size: kittens and round cats are scaled here
      const SK = S * (a.scale ?? 1);
      const KX = a.scaleX ?? 1;
      this.offCtx.setTransform(1, 0, 0, 1, 0, 0);
      this.offCtx.clearRect(0, 0, this.off.width, this.off.height);
      this.offCtx.imageSmoothingEnabled = false;
      this.offCtx.drawImage(this.nat, 0, 0, this.nat.width * SUPER, this.nat.height * SUPER);
      const footY = a.foot + 1;
      const cx = this.view.x;
      const gy = this.groundY - this.view.y;
      ctx.save();
      // a fullscreen game: it keeps out of the way, faded
      const faded = this.quiet() === 'full';
      if (faded) ctx.globalAlpha = 0.55;
      const onWall = Math.abs(s.rot) > 1 && !this.sim.catchingFlip;
      // breathing while it sits about
      // (breathing and body weight are drawn by the renderer itself)
      const bsx = s.sx;
      const bsy = s.sy;
      // soft shadow on the ground
      const surf = onWall ? -999 : this.surfaceUnder(cx, this.view.y);
      const shadowW = (a.box.x1 - a.box.x0) * SK * KX * 0.4 * Math.max(0.4, 1 - (this.view.y - surf) / (200 * S));
      if (!onWall) {
        ctx.fillStyle = 'rgba(42, 20, 56, 0.16)';
        ctx.beginPath();
        ctx.ellipse(cx, this.groundY - surf - 1, shadowW, 3 * S * 0.6, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      if (s.mode === 'held') {
        // a carried cat swings from the shoulders, where it is held
        const piv = (footY - 24) * SK;
        ctx.translate(cx, gy - piv);
        ctx.rotate(s.rot);
        ctx.translate(0, piv);
      } else {
        ctx.translate(cx, gy);
        ctx.rotate(s.rot);
      }
      ctx.scale((s.flip ? -1 : 1) * SK * KX * bsx, SK * bsy);
      if (boxId) {
        // sitting inside the box: only the top half shows
        ctx.beginPath();
        ctx.rect(-a.w, -footY - 10, a.w * 2, footY - 4);
        ctx.clip();
      }
      // crisp pixel art at any size: big nearest-neighbour copy, smoothly scaled down
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(this.off, -Math.round(a.w / 2), -footY, this.off.width / SUPER, this.off.height / SUPER);
      ctx.imageSmoothingEnabled = false;
      ctx.restore();
      if (this.sim.chute) drawLeaf(ctx, cx, gy - (footY - a.box.y0) * SK - 2 * S, Math.max(2, Math.round(S * 1.3)), s.rot * 0.6);
      if (s.mode !== 'held' && !onWall) this.drawCarry(a, cx, gy, footY, !!s.flip, bsx * (SK / S) * KX, bsy * (SK / S));
      this.faceAt = { x: cx + (a.face[0] - a.w / 2) * SK * KX * (s.flip ? -1 : 1), y: gy - (footY - a.face[1]) * SK };
      // clicks land on the cat itself, not its whole canvas
      const fl = s.flip ? -1 : 1;
      const bxa = (a.box.x0 - a.w / 2) * fl, bxb = (a.box.x1 - a.w / 2) * fl;
      const w = (a.box.x1 - a.box.x0) * SK * KX * s.sx + 6 * S;
      const h = (footY - a.box.y0) * SK * s.sy + 3 * S;
      if (onWall) {
        // climbing the bezel: the body lies along the wall, back to the screen
        const into = s.rot < 0 ? -1 : 1;
        this.catBox = { x: into < 0 ? cx - h : cx, y: gy - w / 2, w: h, h: w };
      } else this.catBox = { x: cx + Math.min(bxa, bxb) * SK * KX * s.sx - 3 * S, y: gy - h, w, h };
      if (boxId) {
        const box = this.toys.get(boxId);
        const front = img(toyPath('box_front'));
        if (box && front) {
          ctx.drawImage(front, Math.round(box.x - (front.width * S) / 2), Math.round(this.groundY - front.height * S + S), front.width * S, front.height * S);
        }
      }
      if (!onWall) this.drawProps(s, a, cx, gy, t);
      if (this.edgeHold && this.drag) this.drawTag(`Let go: off to ${this.partnerName || 'them'}`, cx, gy - a.h * SK - 14 * S, this.edgeHold);
      else if (this.edgeNote && this.drag) this.drawTag(this.edgeNote, cx, gy - a.h * SK - 14 * S, this.edgeNoteDir);
      else if (this.anchorHint && this.drag?.kind === 'cat') this.drawTag('Let go: sit here', cx, gy - a.h * SK - 14 * S, 0);
      // wet tint
      if (s.fx === 'drip') {
        ctx.fillStyle = 'rgba(111, 184, 232, 0.18)';
        ctx.fillRect(this.catBox.x, this.catBox.y, this.catBox.w, this.catBox.h);
      }
      this.drawMood(s.mood, cx + (s.flip ? -1 : 1) * 10 * S, gy - h - 6, t);
      // what the partner is up to (if they share it), now and then
      const act = this.partnerActivity;
      if (act && !s.mood && !this.drag && t % 40 < 6 && this.partnerId) {
        this.drawThought(act === 'gaming' ? 'game' : act === 'watching' ? 'film' : 'call', cx + (s.flip ? -1 : 1) * 10 * S, gy - h - 6, t);
      }
    }

    // holding hands
    if (this.myHold && this.partnerHold) {
      if (this.togetherT === 0) {
        this.burst('confetti', 40);
        play('hug');
        play('purr', 0, 3);
      }
      this.togetherT += dt;
      const hi = img(iconPath('heart'));
      if (hi) {
        const pulse = 1 + 0.12 * Math.sin(this.togetherT * 6);
        const sz = 22 * S * pulse;
        ctx.globalAlpha = Math.min(1, this.togetherT * 2);
        ctx.drawImage(hi, this.view.x - sz / 2, this.catBox.y - sz - 18, sz, (hi.height / hi.width) * sz);
        ctx.globalAlpha = 1;
      }
      if (Math.random() < dt * 5) this.burst('heart', 1);
    } else this.togetherT = 0;

    if (this.prints || this.wave) this.drawArrivals(ctx);
    if (this.myHand || this.partnerHand) this.drawHands(ctx, t);
    if (this.planes.length) this.drawPlanes(ctx, dt);
    if (this.knocks.length) this.drawKnocks(ctx);
    this.care.drawOnCat(ctx);
    this.care.drawBits(ctx);
    this.fx.draw(ctx, S / 2);
    this.drawSmudges();
    this.drawLaser(ctx, t);
    this.care.drawTool(ctx, t);
    if (this.scareT >= 0) this.drawScare(ctx, dt);
  }

  // ---- the diary -----------------------------------------------------------

  /**
   * Note a moment in the cat's diary. The id makes "firsts" happen once: a
   * record that already exists is left alone.
   */
  private remembered = new Set<string>();
  remember(id: string, text: string, icon = 'heart') {
    if (this.remembered.has(id)) return;
    this.remembered.add(id);
    const at = Date.now();
    ld.get('moments', id)
      .then((r: Rec | null) => {
        if (!r || r.deleted) ld.put('moments', id, { text, icon, at, ...(this.me ? { by: this.me } : {}) });
      })
      .catch(() => {});
  }

  // ---- holding hands at the shared edge -------------------------------------

  /** Your cursor resting on a side edge: a hand reaches over to your partner. */
  myHand: { side: 'left' | 'right'; y: number; since: number } | null = null;
  partnerHand: { side: 'left' | 'right'; y: number; at: number; shown: number } | null = null;
  private edgeSince = 0;
  private edgeSide: 'left' | 'right' | null = null;
  private handSent = { on: false, y: 0, at: 0 };
  private clasped = 0; // since when both hands meet (0 = not)
  private lastClaspFx = 0;

  get holdingHands() {
    return this.clasped > 0;
  }

  private tickHands(now: number) {
    const c = this.cursor;
    const busy = !!this.drag || !!this.care.tool || this.scareT >= 0 || this.localLaser != null;
    const side = c && !busy ? (c.x <= 3 ? 'left' : c.x >= this.W - 4 ? 'right' : null) : null;
    if (side !== this.edgeSide) {
      this.edgeSide = side;
      this.edgeSince = now;
    }
    const want = !!side && this.connected && !!this.partnerId && now - this.edgeSince > 700;
    if (want && c) this.myHand = { side: side!, y: c.y, since: this.myHand?.since ?? now };
    else this.myHand = null;
    // tell the partner (their left edge is our right edge), with a keepalive
    const on = !!this.myHand;
    const y = this.myHand?.y ?? 0;
    const s = this.handSent;
    if (on !== s.on || (on && (Math.abs(y - s.y) > 12 || now - s.at > 2000) && now - s.at > 90)) {
      s.on = on;
      s.y = y;
      s.at = now;
      if (this.connected && this.partnerId) sendLive({ t: 'edge-hand', by: this.me, on, side: this.myHand?.side === 'right' ? 'left' : 'right', y: Math.max(0, Math.min(1, y / this.H)) });
    }
    if (this.partnerHand && now - this.partnerHand.at > 5000) this.partnerHand = null;
    // both reaching across the same edge: the hands meet
    const meet = !!this.myHand && !!this.partnerHand && this.myHand.side === this.partnerHand.side;
    if (meet && !this.clasped) {
      this.clasped = now;
      play('heart');
      this.remember('first:hands', 'Saw you two holding hands across the screens', 'heart');
      // the cat trots over to see what the fuss is about
      if (this.hasCat && this.catVisible && !this.sim.gone && Math.random() < 0.7) this.sim.goSniff(this.myHand!.side === 'right' ? this.W - 60 * this.S : 60 * this.S);
    } else if (!meet) this.clasped = 0;
  }

  private drawHands(ctx: CanvasRenderingContext2D, t: number) {
    const now = performance.now();
    const p = Math.max(2, Math.round(this.S * 1.6));
    // a hand reaching in from the right edge: thumb on top, three fingertips, wrist off screen
    const HAND = [
      '.....oooo.......',
      '...oofffoooooooo',
      '.oooffffffffffff',
      'offfofffffffffff',
      '.ooooffffffffff',
      'offffofffffffff',
      '.oooofffffffffff',
      'offfoffffffffff',
      '.oooffffffffffff',
      '...ooooooooooooo',
    ].map((r) => r.padEnd(16, 'f'));
    const draw = (side: 'left' | 'right', y: number, col: string, reach: number, alpha: number) => {
      const w = HAND[0].length;
      const right = side === 'right';
      const x0 = right ? this.W - reach * w * p : -(1 - reach) * w * p;
      ctx.globalAlpha = alpha;
      for (let r = 0; r < HAND.length; r++)
        for (let c = 0; c < w; c++) {
          const k = HAND[r][right ? c : w - 1 - c];
          if (k === '.') continue;
          ctx.fillStyle = k === 'o' ? '#2a1438' : col;
          ctx.fillRect(Math.round(x0 + c * p), Math.round(y - (HAND.length / 2) * p + r * p), p, p);
        }
      ctx.globalAlpha = 1;
    };
    const mine = this.myHand;
    const theirs = this.partnerHand;
    if (this.clasped && mine && theirs) {
      // the two hands side by side at the edge, gently squeezing
      const squeeze = Math.sin(t * 3) > 0.92 ? 1 : 0;
      const y = (mine.y + theirs.y) / 2;
      draw(theirs.side, y + 3 * p + squeeze * p, '#ffd6bf', 1, 1);
      draw(mine.side, y - 3 * p - squeeze * p, '#d8c6f2', 0.92, 1);
      if (now - this.lastClaspFx > 900) {
        this.lastClaspFx = now;
        const x = mine.side === 'right' ? this.W - 14 * p : 14 * p;
        this.fx.emit('heart', x, y - 10 * p, 2);
      }
      return;
    }
    if (theirs) {
      const reach = Math.min(1, (now - theirs.shown) / 350);
      draw(theirs.side, theirs.y, '#ffd6bf', 0.25 + 0.75 * reach, 1);
    }
    if (mine) {
      const reach = Math.min(1, (now - mine.since) / 350);
      draw(mine.side, mine.y, '#d8c6f2', 0.25 + 0.75 * reach, 0.55);
    }
  }

  // ---- paper planes and knocks ---------------------------------------------

  private planes: { text: string; x0: number; y0: number; x1: number; y1: number; u: number; secs: number; out: boolean; open: boolean; x: number; y: number; rot: number; dir: number; rest: number }[] = [];
  private knocks: { side: 'left' | 'right'; y: number; t: number }[] = [];

  /** A note folded into a plane, gliding in from the partner's side. */
  planeIn(text: string) {
    const side = this.partnerEdge();
    const dir = side === 'right' ? -1 : 1;
    const x0 = side === 'right' ? this.W + 30 : -30;
    this.planes.push({ text, x0, y0: this.H * rnd(0.18, 0.32), x1: this.W * rnd(0.3, 0.7), y1: this.groundY - 6 * this.S, u: 0, secs: rnd(3, 3.6), out: false, open: false, x: x0, y: 0, rot: 0, dir, rest: 0 });
    play('whoosh');
  }

  /** Our own plane leaving towards the partner. */
  planeOut() {
    const side = this.partnerEdge();
    const dir = side === 'right' ? 1 : -1;
    const x0 = this.dockX;
    this.planes.push({ text: '', x0, y0: this.groundY - 50 * this.S, x1: side === 'right' ? this.W + 60 : -60, y1: this.H * 0.2, u: 0, secs: 1.7, out: true, open: false, x: x0, y: 0, rot: 0, dir, rest: 0 });
  }

  private planeAt(x: number, y: number) {
    const r = 18 * this.S;
    return this.planes.find((p) => !p.out && !p.open && p.u >= 1 && Math.abs(p.x - x) < r && Math.abs(p.y - 4 * this.S - y) < r) ?? null;
  }

  private drawPlanes(ctx: CanvasRenderingContext2D, dt: number) {
    const px = Math.max(3, Math.round(this.S * 1.8));
    const PLANE = ['oo..............', 'owoo............', 'owwwoo..........', 'owwwwwoo........', 'owwwwwwwoooo....', 'osswwwwwwwwwoo..', '.osssssoooooo...', '..oooo..........'];
    const pal: Record<string, string> = { o: '#2a1438', w: '#fffaf0', s: '#d9cfe6' };
    for (const p of this.planes) {
      if (p.u < 1) p.u = Math.min(1, p.u + dt / p.secs);
      else p.rest += dt;
      const u = p.u;
      const e = 1 - Math.pow(1 - u, 2.2);
      p.x = p.x0 + (p.x1 - p.x0) * e;
      const wob = Math.sin(u * 11) * (p.out ? 14 : 26) * (1 - u);
      p.y = p.y0 + (p.y1 - p.y0) * (p.out ? u : Math.pow(u, 1.5)) + wob;
      p.rot = u < 1 ? Math.cos(u * 11) * 0.28 * (1 - u) + (p.out ? -0.25 : 0.12) : 0;
      // unopened for a long time: it lifts off and glides away again
      if (!p.out && p.rest > 120 && !p.open) {
        p.out = true;
        p.x0 = p.x;
        p.y0 = p.y;
        p.x1 = p.dir < 0 ? this.W + 60 : -60;
        p.y1 = this.H * 0.2;
        p.u = 0;
        p.secs = 2;
        p.dir = -p.dir;
      }
      ctx.save();
      ctx.translate(Math.round(p.x), Math.round(p.y));
      ctx.rotate(p.rot * (p.dir < 0 ? -1 : 1));
      if (p.dir < 0) ctx.scale(-1, 1);
      const bob = !p.out && u >= 1 ? 0 : 0;
      for (let r = 0; r < PLANE.length; r++)
        for (let c = 0; c < PLANE[r].length; c++) {
          const k = PLANE[r][c];
          if (k === '.') continue;
          ctx.fillStyle = pal[k];
          ctx.fillRect((c - 8) * px, (r - 7) * px + bob, px, px);
        }
      ctx.restore();
      // landed and waiting: a gentle sparkle so it gets noticed
      if (!p.out && u >= 1 && !p.open && Math.random() < dt * 0.8) this.fx.emit('sparkle', p.x, p.y - 8 * this.S, 1);
    }
    this.planes = this.planes.filter((p) => !p.open && !(p.out && p.u >= 1));
  }

  /** Knock on the shared edge: it thumps on their side too. */
  knockHere(side: 'left' | 'right', y: number) {
    if (!this.connected || !this.partnerId) return;
    const fy = Math.max(0, Math.min(1, y / this.H));
    sendLive({ t: 'knock', by: this.me, side: side === 'right' ? 'left' : 'right', y: fy });
    this.knocks.push({ side, y, t: performance.now() });
    play('thud');
  }

  knockIn(side: 'left' | 'right', fy: number) {
    this.knocks.push({ side, y: fy * this.H, t: performance.now() });
    play('thud');
    setTimeout(() => play('thud'), 160);
    // the cat looks over
    if (this.hasCat && this.catVisible && !this.sim.gone) this.sim.sniff(side === 'right' ? this.W : 0);
  }

  private drawKnocks(ctx: CanvasRenderingContext2D) {
    const now = performance.now();
    this.knocks = this.knocks.filter((k) => now - k.t < 700);
    ctx.save();
    for (const k of this.knocks) {
      const a = (now - k.t) / 700;
      const x = k.side === 'right' ? this.W : 0;
      ctx.globalAlpha = (1 - a) * 0.8;
      ctx.strokeStyle = '#2a1438';
      ctx.lineWidth = Math.max(2, Math.round(this.S));
      for (let i = 0; i < 2; i++) {
        const r = (10 + a * 46 + i * 14) * this.S * 0.6;
        ctx.beginPath();
        ctx.arc(x, k.y, r, k.side === 'right' ? Math.PI * 0.6 : -Math.PI * 0.4, k.side === 'right' ? Math.PI * 1.4 : Math.PI * 0.4);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  // ---- the surprise -------------------------------------------------------

  private scareT = -1;
  private scareImg: { open: HTMLCanvasElement; blep: HTMLCanvasElement; cx: number; cy: number; size: number; from: { x: number; y: number; k: number } } | null = null;
  private static SCARE_SECS = 2.9;

  /** The surprise plays on whichever screen the cat is on right now. */
  sendScare(): 'here' | 'there' | false {
    if (this.hasCat) {
      this.scare();
      return 'here';
    }
    if (!this.connected || !this.partnerId) return false;
    sendLive({ t: 'scare', by: this.me });
    return 'there';
  }

  /** A silly surprise: the cat's face boings up to fill the screen and meows at you, loud and goofy. */
  scare() {
    const face = (eyes: 'wide' | 'happy', mouth: number, tongue: boolean) => {
      const c = document.createElement('canvas');
      const cs = canvasSize(1, 0);
      c.width = cs.w;
      c.height = cs.h;
      const x = c.getContext('2d')!;
      const a = drawCat(x, 'sit', this.worn(), this.pet.breed, { growth: 1, eyes, mouth, puff: 0, earDroop: 0, faceTurn: 0, gazeX: 0, gazeY: 0, time: 0 });
      // rosy cheeks
      const g = Math.max(4, a.eyeGap);
      x.fillStyle = 'rgba(255,120,160,0.55)';
      for (const e of a.eyes) x.fillRect(Math.round(e.x + (e.x < a.face[0] ? -2 : 1)), Math.round(e.y + 3), 2, 1);
      if (tongue) {
        // a cheeky blep under the nose
        const tx = Math.round(a.face[0]), ty = Math.round(a.face[1] + g * 0.45 + 2);
        x.fillStyle = '#2a1438';
        x.fillRect(tx - 1, ty, 3, 3);
        x.fillStyle = '#ff8fb1';
        x.fillRect(tx, ty, 1, 2);
        x.fillStyle = '#ffc2d4';
        x.fillRect(tx - 1 + 1, ty, 1, 1);
      }
      return { c, a };
    };
    const open = face('wide', 1, false);
    const blep = face('happy', 0, true);
    const a = open.a;
    const size = Math.max(10, a.earGap * 3.1);
    // it boings out of the cat itself (or the middle of the screen if it is not here)
    const b = this.catBox;
    const seen = this.hasCat && this.catVisible && !this.sim.gone && b.w > 0;
    const k0 = seen ? b.w / Math.max(1, a.box.x1 - a.box.x0) : 0.5;
    const from = seen ? { x: b.x + b.w / 2, y: b.y + b.h * 0.3, k: k0 } : { x: this.W / 2, y: this.H, k: 0.5 };
    this.scareImg = { open: open.c, blep: blep.c, cx: a.face[0], cy: a.face[1] + a.eyeGap * 0.2, size, from };
    this.scareT = 0;
    this.cb.scare?.(true);
    trollMeow().catch(() => {});
  }

  private drawScare(ctx: CanvasRenderingContext2D, dt: number) {
    const im = this.scareImg;
    const T = OverlayEngine.SCARE_SECS;
    this.scareT += dt;
    const t = this.scareT;
    if (!im || t > T) {
      this.scareT = -1;
      this.scareImg = null;
      this.cb.scare?.(false);
      return;
    }
    const W = this.W;
    const H = this.H;
    const IN = 0.42, OUT = 0.32;
    // springy pop in (overshoots and settles), then a quick shrink back into the cat
    const springy = (u: number) => 1 - Math.exp(-6 * u) * Math.cos(u * 11);
    const pin = t < IN ? springy(t / IN) : springy(1) + (1 - springy(1)) * Math.min(1, (t - IN) * 4);
    const pout = t > T - OUT ? Math.pow((T - t) / OUT, 2) : 1;
    const p = Math.min(pin, 1.25) * pout;
    ctx.save();
    // a soft pink wash, never dark
    ctx.globalAlpha = Math.min(1, t / 0.2) * pout * 0.55;
    const bg = ctx.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, Math.max(W, H) * 0.7);
    bg.addColorStop(0, '#fff3f8');
    bg.addColorStop(1, '#ffc6dc');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = 1;
    // squash and stretch on each meow, a cheeky wobble the whole time
    const meowing = t > 0.25 && t < 1.25;
    const beat = meowing ? Math.sin((t - 0.25) * Math.PI * 2 * 2.2) : 0;
    const sx = 1 + 0.08 * beat;
    const sy = 1 - 0.07 * beat;
    const rot = Math.sin(t * 9) * 0.07 * Math.min(1, t * 2);
    const full = (Math.min(W, H) * 1.05) / im.size;
    const k = im.from.k + (full - im.from.k) * p;
    const ccx = im.from.x + (W / 2 - im.from.x) * Math.min(1, p);
    const ccy = im.from.y + (H * 0.54 - im.from.y) * Math.min(1, p);
    const pic = meowing || t < 0.25 ? im.open : im.blep;
    ctx.translate(ccx, ccy);
    ctx.rotate(rot);
    ctx.scale(k * sx, k * sy);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(pic, -im.cx, -im.cy);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    // a big bouncy MEOW!
    if (t > 0.2 && pout > 0.2) {
      const word = t < 1.4 ? 'MEOW!' : 'mrrp?';
      const fs = Math.round(Math.min(W, H) * (t < 1.4 ? 0.13 : 0.08));
      ctx.font = `700 ${fs}px 'Pixelify Sans', ui-monospace, monospace`;
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      const total = ctx.measureText(word).width;
      let x0 = W / 2 - total / 2;
      const pop = Math.min(1, (t - 0.2) * 6) * pout;
      ctx.globalAlpha = pop;
      for (let i = 0; i < word.length; i++) {
        const ch = word[i];
        const w = ctx.measureText(ch).width;
        const y = H * 0.12 + Math.sin(t * 10 + i * 0.9) * fs * 0.12;
        ctx.lineWidth = Math.max(4, fs * 0.14);
        ctx.strokeStyle = '#2a1438';
        ctx.strokeText(ch, x0, y);
        ctx.fillStyle = ['#ff7fae', '#ffd166', '#7fd3ff', '#b49bff', '#ff9f7f'][i % 5];
        ctx.fillText(ch, x0, y);
        x0 += w;
      }
      ctx.globalAlpha = 1;
    }
    // little hearts puffing out around it
    for (let i = 0; i < 10; i++) {
      const ang = i * 0.63 + t * 0.6;
      const r = Math.min(W, H) * (0.36 + 0.1 * Math.sin(t * 3 + i)) * Math.min(1, p);
      const hx = W / 2 + Math.cos(ang) * r * 1.3, hy = H * 0.54 + Math.sin(ang) * r;
      const hs = Math.max(3, Math.round(Math.min(W, H) / 160));
      ctx.globalAlpha = 0.85 * pout * Math.min(1, t * 3);
      ctx.fillStyle = '#ff6f9f';
      for (const [px, py] of [[1, 0], [3, 0], [0, 1], [1, 1], [2, 1], [3, 1], [4, 1], [1, 2], [2, 2], [3, 2], [2, 3]]) ctx.fillRect(Math.round(hx + px * hs), Math.round(hy + py * hs), hs, hs);
    }
    ctx.restore();
  }

  // ---- care ---------------------------------------------------------------

  setTool(k: ToolKind | null) {
    if ((k === 'treat' || k === 'wand') && this.hasCat && this.catVisible && this.cursor) this.sim.perk(this.cursor.x);
    this.care.setTool(this.care.tool === k ? null : k);
  }

  setBowls(rec: Rec<BowlsRec> | undefined) {
    this.care.setBowls(rec && !rec.deleted ? rec.data : undefined);
  }

  /** A proper meal: it grows a little (kittens), and we note who fed it. */
  private grow(meals: number) {
    const by = { ...(this.pet.fedBy ?? {}) };
    const who = this.care.bowls.by || this.me || 'solo';
    by[who] = Math.round(((by[who] ?? 0) + meals) * 100) / 100;
    const next: PetData = { ...this.pet, fedBy: by };
    this.remember('first:bowl', 'First meal from the bowl', 'paw');
    if (next.grow != null || next.growBase != null) {
      const before = growthOf(next).stage;
      next.grow = Math.round(((next.grow ?? 0) + meals * GROW_PER_MEAL) * 10000) / 10000;
      const after = growthOf(next).stage;
      if (after !== before) {
        this.cb.grewUp?.(after);
        this.remember(`grew:${after}:${next.adoptedAt ?? 0}`, after === 'teen' ? 'Grew into a gangly teen' : after === 'adult' ? 'All grown up' : 'Became a wise old elder', 'cat');
      }
    }
    this.pet = next;
    this.dirtyNeeds++;
  }

  private lastRub = 0;
  private careReact(what: string, arg?: number) {
    const sim = this.sim;
    switch (what) {
      case 'soap':
        return sim.soap();
      case 'shower':
        this.remember('first:bath', 'First bath. Not impressed', 'star');
        return sim.shower();
      case 'brush':
        this.remember('first:brush', 'First brushing', 'heart');
        return sim.brushed();
      case 'enough':
        return sim.enough();
      case 'treat':
        this.remember('first:treat', 'First treat from your hand', 'heart');
        this.meowUntil = performance.now() + 900;
        return sim.takeTreat();
      case 'sniff':
        return sim.sniff(this.cursor?.x ?? sim.x);
      case 'no-treat':
        return sim.refuseTreat();
      case 'see-bowl': {
        if (!this.hasCat || !this.catVisible || BUSY.includes(sim.mode)) return;
        const n = currentNeeds(this.needs, Date.now(), this.sleeping);
        const which = arg === 1 ? 'water' : 'food';
        if ((which === 'food' ? n.fullness : n.thirst) < 85 && !['eat', 'drink'].includes(sim.mode)) {
          this.sound(which === 'food' ? 'meow-happy' : 'chirp');
          sim.goBowl(which);
        }
        return;
      }
    }
  }

  private static makeCare(eng: OverlayEngine): Care {
    return new Care({
    get S() {
      return eng.S;
    },
    get W() {
      return eng.W;
    },
    get groundY() {
      return eng.groundY;
    },
    get me() {
      return eng.me || 'solo';
    },
    catBox: () => eng.catBox,
    catFace: () => (eng.catVisible ? eng.faceAt : null),
    catHere: () => eng.hasCat && eng.catVisible && !eng.sim.gone,
    catMode: () => eng.sim.mode,
    catDo: (what, arg) => eng.careReact(what, arg),
    feed: (d, xp) => eng.feed(d, xp),
    sound: (id, gap) => play(id as any, gap ?? 40),
    sparkle: (x, y, n) => eng.fx.emit('sparkle', x, y, n, { spread: 1.5 }),
    hearts: (x, y, n) => eng.fx.emit('heart', x, y, n, { spread: 0.8 }),
    saveBowls: (p) => ld.patch('couple', 'bowls', p, { food: 40, water: 50, at: 0 } satisfies BowlsRec),
    washed: () => {
      eng.cond.dirt = 0;
      eng.credit(eng.me, 6);
      eng.dirtyNeeds++;
    },
    brushed: () => {
      eng.credit(eng.me, 3);
      eng.dirtyNeeds++;
    },
  });
  }

  /** Kitten to elder, and how well fed: the same on every pose. */
  private growLook(): CatLook {
    return { growth: this.growth, elder: this.elder, chonk: this.chonk };
  }

  /** Which way along the walk cycle: feet stay planted as it moves. */
  private walkPhase = 0;
  private lastViewX = 0;
  private advanceWalk(pose: string, dt: number) {
    const dx = Math.abs(this.view.x - this.lastViewX);
    this.lastViewX = this.view.x;
    if (!/^(walk|run)/.test(pose)) return;
    const s = 0.62 + 0.38 * this.growth;
    const stride = (pose.startsWith('run') ? 7 : 4.6) * s * this.S;
    // keep stepping even when pushed against something
    this.walkPhase += dx > 0.01 ? (dx * Math.PI) / (2 * stride) : dt * 4;
  }

  /**
   * Life signs: eyes that follow the cursor (or a butterfly), sleepy lids,
   * droopy ears when it is sad, ear twitches, the mouth when it meows or
   * talks with your voice. All are settings of the drawn cat.
   */
  private catLook(pose: string, s: PetSnap, t: number): CatLook {
    const now = performance.now();
    const look: CatLook = { ...this.growLook(), time: t, phase: this.walkPhase, dirt: this.cond.dirt };
    const flip = s.flip ? -1 : 1;
    const onWall = Math.abs(s.rot) > 1;
    const calm = ['idle', 'sit', 'beg', 'wait', 'peek', 'edgepeek', 'walk', 'greet', 'stalk', 'crouch', 'loaf'].includes(s.mode ?? '');
    const plain = !pose.includes('_');
    // gaze
    if (plain && !onWall) {
      const cs = catFrame(this.growth, this.chonk, this.pet.breed);
      const headX = this.view.x + flip * cs.w * 0.25 * this.S;
      const headY = this.groundY - this.view.y - cs.h * 0.62 * this.S;
      let target: { x: number; y: number } | null = null;
      for (const toy of this.toys.values()) if (toy.kind === 'butterfly' && Math.abs(toy.x - headX) < 520) target = { x: toy.x, y: this.toyY(toy) - 10 };
      const c0 = this.cursor;
      if (!target && c0 && now - c0.t < 8000 && Math.hypot(c0.x - headX, c0.y - headY) < 1000) target = { x: c0.x, y: c0.y };
      if (target) {
        const vx = (target.x - headX) * flip;
        const vy = target.y - headY;
        look.gazeX = vx > 40 ? 1 : vx < -40 ? -1 : 0;
        look.gazeY = vy < -70 ? 1 : vy > 60 ? -1 : 0;
      }
    }
    const n = currentNeeds(this.needs, Date.now(), this.sleeping);
    if (plain && n.energy < 22 && s.mode !== 'sleep') look.eyes = 'half';
    if (s.mode === 'startle' || s.mode === 'fall') look.eyes = 'wide';
    const acc = accById(this.worn());
    const hatOn = !!acc && (acc.slot === 'hat' || acc.slot === 'ear');
    if (!hatOn && !onWall) {
      if (n.fullness < 25 || n.happiness < 25 || now < this.sim.sadUntil) look.earDroop = 0.6;
      if (s.fx === 'drip' || s.mode === 'wet' || s.mode === 'bath') look.earDroop = 1;
    }
    if (now > this.earTwitch.next) {
      if (calm && !hatOn) this.earTwitch = { side: Math.random() < 0.5 ? 0 : 1, until: now + 170, next: now + rnd(3500, 9000) };
      else this.earTwitch.next = now + 2000;
    }
    if (now < this.earTwitch.until && !hatOn) look.earTwitch = this.earTwitch.side === 0 ? -1 : 1;
    look.mouth = this.mouthOpen(now);
    if (s.mode === 'shake') look.puff = 1;
    if (s.mode === 'soap') {
      look.eyes = 'closed';
      look.earDroop = 0.85;
    }
    if (s.mode === 'grab') look.eyes = 'angry';
    if (s.mode === 'belly' || s.mode === 'purr') look.eyes = 'happy';
    if (s.mode === 'beg') look.eyes = 'wide';
    if (s.mode === 'groom') look.paw = 1;
    // what the brain asks for (slow blink, yawn) wins
    if (this.sim.look) look.eyes = this.sim.look;
    if (this.sim.yawnOpen > 0.1) look.mouth = Math.max(look.mouth ?? 0, this.sim.yawnOpen);
    return look;
  }

  /** Mouth: a meow, or your partner's voice on the walkie. */
  private meowUntil = 0;
  voiceLevel = 0;
  private mouthOpen(now: number): number {
    if (now < this.meowUntil) return 0.4 + 0.6 * Math.abs(Math.sin((this.meowUntil - now) / 90));
    return this.voiceLevel > 0.08 ? Math.min(1, this.voiceLevel * 1.6) : 0;
  }



  /**
   * Move both pupils one pixel towards where the cat is looking. The eye boxes
   * stored with the sprites can be a pixel off, so find the dark pupil pixels
   * around each one and move exactly those.
   */
  private shiftEyes(c: CanvasRenderingContext2D, a: Anchor, dx: number, dy: number) {
    for (const e of a.eyes as any[]) {
      if (e.x0 == null) continue;
      const rx = e.x0 - 2, ry = e.y0 - 2, rw = e.x1 - e.x0 + 5, rh = e.y1 - e.y0 + 5;
      const region = c.getImageData(rx, ry, rw, rh);
      const d = region.data;
      let x0 = 99, y0 = 99, x1 = -1, y1 = -1;
      for (let j = 0; j < rh; j++)
        for (let i = 0; i < rw; i++) {
          const k = (j * rw + i) * 4;
          if (d[k + 3] > 200 && d[k] === 0x2a && d[k + 1] === 0x14 && d[k + 2] === 0x38) {
            x0 = Math.min(x0, i); x1 = Math.max(x1, i);
            y0 = Math.min(y0, j); y1 = Math.max(y1, j);
          }
        }
      if (x1 < 0 || x1 - x0 > 4 || y1 - y0 > 6) continue;
      const w = x1 - x0 + 1, h = y1 - y0 + 1;
      // fur colour from just above the eye
      const fk = (Math.max(0, y0 - 1) * rw + x0 + 1) * 4;
      const eye = c.getImageData(rx + x0, ry + y0, w, h);
      c.fillStyle = `rgb(${d[fk]},${d[fk + 1]},${d[fk + 2]})`;
      c.fillRect(rx + x0, ry + y0, w, h);
      const tmp = this.eyeTmp ?? (this.eyeTmp = document.createElement('canvas'));
      tmp.width = w;
      tmp.height = h;
      tmp.getContext('2d', { willReadFrequently: true })!.putImageData(eye, 0, 0);
      c.drawImage(tmp, rx + x0 + dx, ry + y0 + dy);
    }
  }
  private eyeTmp: HTMLCanvasElement | null = null;

  private drawToy(toy: ToyDisplay, t: number) {
    const ctx = this.ctx;
    const S = this.S;
    let im = img(toyPath(toy.kind));
    if (toy.kind === 'butterfly') im = img(toyPath(Math.floor(t * 7 + toy.x) % 2 ? 'butterfly1' : 'butterfly0')) ?? im;
    if (!im) return;
    const pop = toy.removing ? Math.max(0, 1 - toy.removing / 0.35) : easeOutBack(toy.pop);
    const w = im.width * S;
    const h = im.height * S;
    const y = this.toyY(toy);
    ctx.save();
    ctx.translate(Math.round(toy.x), Math.round(y));
    let sx = pop;
    let sy = pop;
    if (toy.kind === 'heart') {
      const b = 1 + 0.06 * Math.sin(t * 4 + toy.x);
      sx *= b;
      sy *= b;
    }
    if (toy.dragging) {
      ctx.rotate(Math.sin(t * 10) * 0.05);
    }
    ctx.scale(sx, sy);
    if (toy.kind === 'campfire' || toy.kind === 'lamp') {
      const g = ctx.createRadialGradient(0, -h * 0.6, 4, 0, -h * 0.6, 70 * S);
      const flick = 0.85 + 0.15 * Math.sin(t * 13) * Math.sin(t * 7.3);
      g.addColorStop(0, `rgba(255, 200, 110, ${0.35 * flick})`);
      g.addColorStop(1, 'rgba(255, 200, 110, 0)');
      ctx.fillStyle = g;
      ctx.fillRect(-80 * S, -h - 70 * S, 160 * S, h + 80 * S);
    }
    ctx.drawImage(im, -Math.round(w / 2), -h, w, h);
    if (toy.kind === 'campfire') {
      const f = img(toyPath(`flame${Math.floor(t * 9) % 4}`));
      if (f) ctx.drawImage(f, -Math.round((f.width * S) / 2), -h - f.height * S + 7 * S, f.width * S, f.height * S);
    }
    if (toy.rec.permanent && toyDef(toy.kind)?.consumable) {
      ctx.fillStyle = '#f4c24f';
      ctx.fillRect(w / 2 - 3 * S, -h - 2 * S, 3 * S, 3 * S);
    }
    ctx.restore();
  }

  private drawMood(mood: string, x: number, y: number, t: number) {
    if (!mood || mood === 'zzz') return;
    if (mood.startsWith('think:')) return this.drawThought(mood.slice(6), x, y, t);
    const ctx = this.ctx;
    const S = this.S / 2;
    const bob = Math.sin(t * 5) * 2;
    const w = 22 * S;
    const h = 18 * S;
    const bx = Math.round(x - w / 2);
    const by = Math.round(y - h + bob);
    ctx.fillStyle = '#2a1438';
    ctx.fillRect(bx - 2, by - 2, w + 4, h + 4);
    ctx.fillStyle = '#fffaf0';
    ctx.fillRect(bx, by, w, h);
    ctx.fillStyle = '#2a1438';
    ctx.fillRect(bx + w / 2 - 3 * S, by + h + 2, 6 * S, 2 * S);
    ctx.fillStyle = '#fffaf0';
    ctx.fillRect(bx + w / 2 - 2 * S, by + h, 4 * S, 2 * S);
    const icon = mood === 'love' ? 'heart' : mood === 'note' ? 'music' : mood === 'yum' ? 'star' : mood === 'warm' ? 'lamp' : mood === 'letter' ? 'letter' : null;
    if (icon) {
      const im = img(iconPath(icon));
      if (im) {
        const iw = 13 * S;
        ctx.drawImage(im, bx + (w - iw) / 2, by + (h - (im.height / im.width) * iw) / 2, iw, (im.height / im.width) * iw);
      }
    } else {
      ctx.fillStyle = mood === '!' ? '#e0525e' : '#2a1438';
      ctx.font = `${Math.round(13 * S)}px "Pixelify Sans"`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(mood === 'grumpy' ? '#!' : mood, bx + w / 2, by + h / 2 + S);
      ctx.textAlign = 'start';
      ctx.textBaseline = 'alphabetic';
    }
  }

  /** A soft thought cloud with a tiny picture: what the cat is dreaming about. */
  private drawThought(what: string, x: number, y: number, t: number) {
    const bm = THOUGHTS[what] ?? ACTIVITY_THOUGHTS[what];
    if (!bm) return;
    const ctx = this.ctx;
    const p = Math.max(2, Math.round(this.S)); // one art pixel
    const bob = Math.round(Math.sin(t * 2.2) * p * 0.6);
    const w = 15 * p;
    const h = 12 * p;
    const bx = Math.round(x - w / 2 + 4 * p);
    const by = Math.round(y - h - 6 * p + bob);
    // trailing puffs back down to the head
    const puff = (cx: number, cy: number, r: number) => {
      ctx.fillStyle = '#2a1438';
      ctx.fillRect(cx - r - p, cy - r, 2 * r + 2 * p, 2 * r);
      ctx.fillRect(cx - r, cy - r - p, 2 * r, 2 * r + 2 * p);
      ctx.fillStyle = '#fffaf0';
      ctx.fillRect(cx - r, cy - r, 2 * r, 2 * r);
    };
    puff(Math.round(x - p), Math.round(y - p + bob / 2), p);
    puff(Math.round(x + 2 * p), Math.round(y - 4 * p + bob), Math.round(1.5 * p));
    // the cloud: a rounded box with bumps
    ctx.fillStyle = '#2a1438';
    ctx.fillRect(bx - p, by + p, w + 2 * p, h - 2 * p);
    ctx.fillRect(bx + p, by - p, w - 2 * p, h + 2 * p);
    ctx.fillRect(bx, by, w, h);
    ctx.fillStyle = '#fffaf0';
    ctx.fillRect(bx, by + p, w, h - 2 * p);
    ctx.fillRect(bx + p, by, w - 2 * p, h);
    const rows = bm.px;
    const ox = bx + Math.round((w - rows[0].length * p) / 2);
    const oy = by + Math.round((h - rows.length * p) / 2);
    for (let r = 0; r < rows.length; r++)
      for (let c = 0; c < rows[r].length; c++) {
        const k = rows[r][c];
        if (k === '.') continue;
        ctx.fillStyle = bm.pal[k];
        ctx.fillRect(ox + c * p, oy + r * p, p, p);
      }
  }

  /**
   * Things beside the cat: a lamp during focus, a little sign or a snack for the
   * partner's status flag. They stay planted while it sits, and go when it moves.
   */
  private drawProps(s: PetSnap, a: Anchor, cx: number, gy: number, t: number) {
    this.signBox = null;
    const settled = ['sit', 'idle', 'loaf', 'sleep', 'nap', 'beg', 'focus', 'groom', 'purr', 'shiver', 'flop', 'happy', 'wait', 'stand'].includes(s.mode ?? '');
    if (!settled || this.view.y > 4) return;
    const ctx = this.ctx;
    const S = this.S;
    const back = s.flip ? 1 : -1; // behind the cat
    const pp = Math.max(2, Math.round(S * 1.1));
    // break time: it brought you a little bottle of water
    if (Date.now() < this.bottleUntil) drawBottle(ctx, cx - back * a.w * S * 0.48, gy, pp);
    // film night
    if (this.quiet() === 'watch' && s.mode === 'loaf') drawPopcorn(ctx, cx - back * a.w * S * 0.5, gy, pp);
    if (s.mode === 'focus' || (this.focus && s.mode === 'groom')) {
      const im = img(toyPath('lamp'));
      if (im) {
        const w = im.width * S * 0.75;
        const h = im.height * S * 0.75;
        const lx = cx - back * a.w * S * 0.5;
        const g = ctx.createRadialGradient(lx, gy - h * 0.7, 2, lx, gy - h * 0.7, 120 * S * 0.6);
        const flick = 0.85 + 0.15 * Math.sin(t * 7) * Math.sin(t * 3.1);
        g.addColorStop(0, `rgba(255, 210, 130, ${0.34 * flick})`);
        g.addColorStop(1, 'rgba(255, 190, 110, 0)');
        ctx.fillStyle = g;
        ctx.fillRect(lx - 120 * S, gy - h - 120 * S, 240 * S, 240 * S);
        ctx.drawImage(im, Math.round(lx - w / 2), Math.round(gy - h), w, h);
      }
      return;
    }
    if (this.myFlag === 'eating' || this.partnerFlag === 'eating') {
      const im = img(toyPath('sushi'));
      if (im) {
        const w = im.width * S * 0.6;
        const h = im.height * S * 0.6;
        ctx.drawImage(im, Math.round(cx - back * a.w * S * 0.55 - w / 2), Math.round(gy - h), w, h);
      }
    }
    // their "Need hugs": a sign that stays on one side (it used to flip with the
    // cat's facing) until it is clicked to send them a hug
    if (this.partnerFlag === 'hugs' && !this.hugAnswered) {
      const side = cx > this.W - 200 * S ? -1 : 1;
      const name = (this.partnerName || 'them').split(' ')[0].slice(0, 10);
      this.signBox = this.drawSign(`hug ${name}?`, cx + side * a.w * S * 0.32, side, gy, true, t);
    }
  }

  /** A little wooden sign planted just beside `edge`, on the `dir` side. */
  /**
   * The partner is holding the cat (or a toy) against our shared edge: it pokes
   * in from that side, wriggling, so you can see it is about to come over.
   */
  private drawPeek(t: number) {
    const p = this.peek;
    if (!p) return;
    const now = performance.now();
    if (now - p.t > 1500) {
      this.peek = null;
      return;
    }
    const ctx = this.ctx;
    const S = this.S;
    const k = Math.min(1, (now - p.at0) / 220); // slides in
    const dir = p.side === 'left' ? 1 : -1;
    const gy = this.groundY - p.y * this.groundY;
    if (p.kind) {
      const im = img(toyPath(p.kind));
      if (!im) return;
      const w = im.width * S;
      const h = im.height * S;
      const x = p.side === 'left' ? -w + w * 0.55 * k : this.W - w * 0.55 * k;
      ctx.drawImage(im, Math.round(x), Math.round(gy - h + Math.sin(t * 9) * 2), w, h);
      return;
    }
    if (this.hasCat && this.catVisible) return; // only one cat on screen
    const nc = this.natCtx;
    nc.setTransform(1, 0, 0, 1, 0, 0);
    nc.clearRect(0, 0, this.nat.width, this.nat.height);
    const a = drawCat(nc, Math.floor(t * 1.3) % 5 === 0 ? 'carry_blink' : 'carry_happy', this.worn(), this.pet.breed, { ...this.growLook(), time: t });
    this.offCtx.setTransform(1, 0, 0, 1, 0, 0);
    this.offCtx.clearRect(0, 0, this.off.width, this.off.height);
    this.offCtx.imageSmoothingEnabled = false;
    this.offCtx.drawImage(this.nat, 0, 0, this.nat.width * SUPER, this.nat.height * SUPER);
    const w = a.w * S;
    // about half of it shows, leaning in and wriggling
    const cx = p.side === 'left' ? -w * 0.5 + w * 0.7 * k : this.W + w * 0.5 - w * 0.7 * k;
    const footY = a.foot + 1;
    const piv = (footY - 24) * S;
    ctx.save();
    ctx.translate(cx, gy - piv);
    ctx.rotate(dir * (0.18 + Math.sin(t * 7) * 0.08));
    ctx.translate(0, piv);
    ctx.scale((dir < 0 ? -1 : 1) * S * (a.scale ?? 1) * (a.scaleX ?? 1), S * (a.scale ?? 1));
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(this.off, -Math.round(a.w / 2), -footY, this.off.width / SUPER, this.off.height / SUPER);
    ctx.imageSmoothingEnabled = false;
    ctx.restore();
    if (Math.random() < 0.04) this.fx.emit('heart', p.side === 'left' ? w * 0.4 : this.W - w * 0.4, gy - 40 * S, 1, { spread: 0.6 });
  }

  /** The window edge the carried cat would sit on: a soft, pulsing line. */
  private drawAnchorHint(l: LedgeView, t: number) {
    const ctx = this.ctx;
    const S = this.S;
    const y = Math.round(this.groundY - l.h);
    const a = 0.55 + 0.25 * Math.sin(t * 6);
    ctx.fillStyle = `rgba(242, 124, 154, ${a * 0.35})`;
    ctx.fillRect(Math.round(l.x0), y - Math.round(5 * S), Math.round(l.x1 - l.x0), Math.round(5 * S));
    ctx.fillStyle = `rgba(242, 124, 154, ${a})`;
    const dash = Math.round(8 * S);
    const off = Math.floor(t * 30) % (dash * 2);
    for (let x = l.x0 - off; x < l.x1; x += dash * 2) {
      const x0 = Math.max(l.x0, x);
      const x1 = Math.min(l.x1, x + dash);
      if (x1 > x0) ctx.fillRect(Math.round(x0), y - Math.round(2 * S), Math.round(x1 - x0), Math.round(2 * S));
    }
  }

  /** A little floating label, kept on screen. */
  private drawTag(text: string, x: number, y: number, edge: number) {
    const ctx = this.ctx;
    const k = this.S / 1.4;
    ctx.font = `${Math.round(12 * k)}px "Pixelify Sans"`;
    const bw = Math.round(ctx.measureText(text).width + 14 * k);
    const bh = Math.round(19 * k);
    let bx = Math.round(x - bw / 2 - edge * bw * 0.4);
    bx = Math.max(4, Math.min(this.W - bw - 4, bx));
    const by = Math.max(4, Math.round(y - bh));
    ctx.fillStyle = '#2a1438';
    ctx.fillRect(bx - 2, by - 2, bw + 4, bh + 4);
    ctx.fillStyle = '#ffe9f0';
    ctx.fillRect(bx, by, bw, bh);
    ctx.fillStyle = '#2a1438';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, bx + 7 * k, by + bh / 2 + k);
    ctx.textBaseline = 'alphabetic';
  }

  private drawSign(text: string, edge: number, dir: number, gy: number, heart: boolean, t = 0): { x: number; y: number; w: number; h: number } {
    const ctx = this.ctx;
    const k = this.S / 1.4;
    ctx.font = `${Math.round(12 * k)}px "Pixelify Sans"`;
    const tw = ctx.measureText(text).width + (heart ? 13 * k : 0);
    const bw = Math.round(tw + 12 * k);
    const bh = Math.round(19 * k);
    const x = edge + dir * (bw / 2 + 6 * k);
    const postH = Math.round(30 * k);
    const bx = Math.round(x - bw / 2);
    // a gentle sway, so it reads as something to click
    const by = Math.round(gy - postH - bh + 4 * k + Math.sin(t * 2.4) * 1.5 * k);
    ctx.fillStyle = '#2a1438';
    ctx.fillRect(Math.round(x - 3 * k), by + bh - 2, Math.round(6 * k), postH);
    ctx.fillStyle = '#9a6a3f';
    ctx.fillRect(Math.round(x - 1.5 * k), by + bh - 2, Math.round(3 * k), postH - 2);
    ctx.fillStyle = '#2a1438';
    ctx.fillRect(bx - 2, by - 2, bw + 4, bh + 4);
    ctx.fillStyle = '#f2d7a4';
    ctx.fillRect(bx, by, bw, bh);
    ctx.fillStyle = '#e6c486';
    ctx.fillRect(bx, by + bh - Math.round(3 * k), bw, Math.round(3 * k));
    ctx.fillStyle = '#2a1438';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, bx + 6 * k, by + bh / 2 + k);
    ctx.textBaseline = 'alphabetic';
    if (heart) {
      const hi = img(iconPath('heart'));
      if (hi) ctx.drawImage(hi, bx + bw - 6 * k - 11 * k, by + (bh - 10 * k) / 2, 11 * k, (hi.height / hi.width) * 11 * k);
    }
    return { x: bx - 4, y: by - 4, w: bw + 8, h: postH + bh + 4 };
  }

  private hitSign(x: number, y: number) {
    const b = this.signBox;
    return !!b && x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h;
  }

  private drawLaser(ctx: CanvasRenderingContext2D, t: number) {
    const now = performance.now();
    this.laserTrail = this.laserTrail.filter((p) => now - p.t < 140);
    const dots: { x: number; y: number }[] = [];
    if (this.localLaser) dots.push(this.localLaser);
    if (this.remoteLaser && now - this.remoteLaser.t < 900) dots.push(this.remoteLaser);
    for (const p of this.laserTrail) {
      const a = 1 - (now - p.t) / 140;
      ctx.fillStyle = `rgba(255, 60, 70, ${0.35 * a})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 4 * a + 1, 0, Math.PI * 2);
      ctx.fill();
    }
    this.flashT = Math.max(0, this.flashT - 1 / 60);
    for (const d of dots) {
      const pulse = 1 + 0.15 * Math.sin(t * 20) + (d === this.localLaser ? this.flashT * 3 : 0);
      const g = ctx.createRadialGradient(d.x, d.y, 0, d.x, d.y, 18 * pulse);
      g.addColorStop(0, 'rgba(255, 80, 80, 0.9)');
      g.addColorStop(0.35, 'rgba(255, 40, 60, 0.45)');
      g.addColorStop(1, 'rgba(255, 40, 60, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(d.x, d.y, 18 * pulse, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fff2f2';
      ctx.beginPath();
      ctx.arc(d.x, d.y, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  get catScreen() {
    return { x: this.view.x, top: this.catBox.y, ground: this.groundY };
  }
}

function easeOutBack(x: number) {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
}

/** Tiny pictures for thought bubbles (9 wide), one letter per palette colour. */
const THOUGHTS: Record<string, { pal: Record<string, string>; px: string[] }> = {
  food: {
    pal: { o: '#2a1438', a: '#ffb98f', b: '#e88a5c', w: '#fff3e6' },
    px: ['..aabaa..', '.abaabba.', 'oooooooo.', '.owwwwwo.', '..owwwo..', '...ooo...'].map((r) => r.padEnd(9, '.')),
  },
  water: {
    pal: { o: '#2a1438', a: '#9fd2f5', w: '#ffffff' },
    px: ['....o....', '...oao...', '..oaaao..', '.oawaaao.', '.oawaaao.', '.oaaaaao.', '..oaaao..', '...ooo...'],
  },
  sleep: {
    pal: { o: '#2a1438', y: '#ffd97d' },
    px: ['...yyy...', '..yyo....', '.yyo.....', '.yyo.....', '.yyo.....', '..yyo..o.', '...yyyy..'],
  },
  heart: {
    pal: { o: '#2a1438', r: '#f27c9a', w: '#ffd3df' },
    px: ['.oo...oo.', 'orwo.orro', 'orrrorrro', 'orrrrrrro', '.orrrrro.', '..orrro..', '...oro...', '....o....'],
  },
  yarn: {
    pal: { o: '#2a1438', l: '#c9a2f0', d: '#9a6fd0' },
    px: ['...ooo...', '..olddo..', '.oldlldo.', '.odlldlo.', '.olddllo.', '..olldo..', '...ooo.o.', '.......o.'],
  },
  fish: {
    pal: { o: '#2a1438', b: '#8fb8de', w: '#e8f4ff' },
    px: ['.........', '..ooo..o.', '.obbbo.oo', 'obowbbobo', 'obbbbbbo.', '.obbbo.oo', '..ooo..o.'],
  },
  fly: {
    pal: { o: '#2a1438', p: '#ffb3c7', y: '#ffd97d' },
    px: ['.oo...oo.', 'oppo.oppo', 'opppoppo.', '.oppypo..', '..oyyo...', '.oppoppo.', '.oo...oo.'],
  },
};
