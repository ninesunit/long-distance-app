// The desktop overlay engine: draws the cat, toys, laser and effects on a
// transparent full-screen canvas and handles petting, dragging and throwing.
//
// There is one cat per couple, and it lives on one screen at a time. Whoever
// has it runs it completely locally (it climbs that person's windows). It
// travels by walking off a screen edge and appearing on the partner's screen
// from the other side. The store record couple/cat says where it is.

import type { CatHome, MailKind, Condition, Habits, LiveMsg, PetData, PetSnap, Rec, Toy, ToyKind } from '@shared/types';
import { applyLooks } from '../../lib/looks';
import { ENVELOPE, FILE, PARCEL, randomTrinket, trinketUrl, type Trinket } from '../../lib/trinkets';
import { favouriteOf } from '../../lib/couple';
import { ANCHORS, drawCat, img, toyPath, iconPath, toyDef, accById, type Anchor } from '../../lib/sprites';
import { currentNeeds, bump, level, petXp, DEFAULT_PET } from '../../lib/needs';
import { ld, sendLive } from '../../lib/api';
import { play } from '../../lib/sfx';
import { PetSim, type ToyView, type LedgeView, type CursorView } from './sim';
import { Particles } from './fx';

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
  nudged?: (kind: 'break' | 'letter' | 'arrive') => void;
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
  private view = { x: 300, y: 0 }; // rendered position
  pet: PetData = DEFAULT_PET;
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

  constructor(private canvas: HTMLCanvasElement, private cb: EngineCallbacks) {
    this.ctx = canvas.getContext('2d')!;
    this.offCtx = this.off.getContext('2d')!;
    this.off.width = 96 * SUPER;
    this.off.height = 80 * SUPER;
    this.nat.width = 96;
    this.nat.height = 80;
    this.natCtx = this.nat.getContext('2d', { willReadFrequently: true })!;
    this.sim = new PetSim({
      width: () => this.W,
      scale: () => this.S,
      groundH: () => this.groundY,
      toys: () => this.toyViews(),
      // climbing can be off in settings; a cat you put up there still needs its window
      ledges: () => (this.climb || this.sim?.anchored ? this.ledgeViews() : []),
      cursor: () => this.cursorView(),
      userIdle: () => this.desk.idle + (Date.now() - this.desk.t) / 1000 * (this.desk.idle > 1 ? 1 : 0),
      laser: () => this.laserTarget(),
      needs: () => currentNeeds(this.needs, Date.now(), this.sleeping),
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
      canVisit: () => this.connected && !!this.partnerId && Date.now() > this.refuseUntil,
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
  }

  destroy() {
    cancelAnimationFrame(this.raf);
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
    this.desk = { ...d, t: Date.now() };
  }

  /** Visible window top edges as heights above the taskbar. */
  ledgeViews(): LedgeView[] {
    const out: LedgeView[] = [];
    const min = 70 * this.S;
    for (const l of this.desk.ledges) {
      const h = this.groundY - l.y;
      if (h < min || l.y < 30) continue;
      out.push({ id: l.id, x0: l.x0, x1: l.x1, h, front: l.front });
    }
    return out;
  }

  private cursorView(): CursorView | null {
    const c = this.cursor;
    if (!c || performance.now() - c.t > 30_000) return null;
    return { x: c.x, h: this.groundY - c.y, speed: c.speed, still: (performance.now() - c.movedAt) / 1000 };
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
    if (!this.connected || !this.partnerId || this.focus || this.mailTrip || this.carrying) return 0;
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
    sendLive({ t: 'attn', by: this.me, idle: Math.round(idle) });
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
    this.pet = { ...rec.data, xpBy };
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
    }
    const d = this.sim.drives;
    const drives = { play: Math.round(d.play), affection: Math.round(d.affection), curiosity: Math.round(d.curiosity) };
    const condition = { weight: Math.round(this.cond.weight * 10) / 10, dirt: Math.round(this.cond.dirt * 10) / 10 };
    this.decayBond();
    ld.patch('pet', 'main', { needs, xpBy: this.pet.xpBy, drives, habits: this.habits, condition, bond: this.bond, bondAt: this.bondAt }, DEFAULT_PET);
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
    return this.pet.accessory;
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
    if (now - this.activeSince > 2 * 3_600_000 && now - this.lastBreak > 2 * 3_600_000 && !this.focus) {
      this.lastBreak = now;
      this.nudge('break');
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
    this.trackCursor(x, y);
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
    if (overCat !== this.hoverCat) {
      this.hoverCat = overCat;
      this.cb.catHover(overCat ? { x: this.view.x, y: this.catBox.y, name: this.pet.name } : null);
    }
    return overCat || !!this.hitToy(x, y) || this.hitSign(x, y);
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
    }
  }

  // ---------------------------------------------------------------------------
  // frame
  // ---------------------------------------------------------------------------

  private tick = (now: number) => {
    this.raf = requestAnimationFrame(this.tick);
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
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

    let s: PetSnap = this.snap ?? this.sim.update(0);
    if (this.catVisible) {
      s = this.sim.update(dt);
      this.snap = s;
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

    // toys (behind the cat)
    const boxId = s.fx?.startsWith('box:') ? s.fx.slice(4) : '';
    for (const toy of this.toys.values()) {
      this.drawToy(toy, t);
    }

    this.drawPeek(t);
    if (this.anchorHint && this.drag?.kind === 'cat') this.drawAnchorHint(this.anchorHint, t);

    // cat
    const pose = s.pose;
    const base = pose.split('_')[0];
    const a = this.catVisible ? ANCHORS[base] : undefined;
    if (!a) this.catBox = { x: -999, y: -999, w: 0, h: 0 };
    if (a) {
      const nc = this.natCtx;
      nc.setTransform(1, 0, 0, 1, 0, 0);
      nc.clearRect(0, 0, this.nat.width, this.nat.height);
      drawCat(nc, pose, this.worn(), (c, an) => this.microAnimate(c, an, pose, s, t), this.pet.breed);
      this.offCtx.setTransform(1, 0, 0, 1, 0, 0);
      this.offCtx.clearRect(0, 0, this.off.width, this.off.height);
      this.offCtx.imageSmoothingEnabled = false;
      this.offCtx.drawImage(this.nat, 0, 0, this.nat.width * SUPER, this.nat.height * SUPER);
      const footY = a.foot + 1;
      const cx = this.view.x;
      const gy = this.groundY - this.view.y;
      ctx.save();
      const onWall = Math.abs(s.rot) > 1;
      // breathing while it sits about
      const calm = ['idle', 'sit', 'beg', 'wait', 'peek', 'edgepeek', 'greet', 'groom'].includes(s.mode ?? '');
      const breath = calm ? Math.sin(t * 2.6) : 0;
      const ch = this.chonk;
      const bsx = s.sx * (1 - 0.006 * breath) * (1 + 0.17 * ch);
      const bsy = s.sy * (1 + 0.014 * breath) * (1 - 0.03 * ch);
      // soft shadow on the ground
      const surf = onWall ? -999 : this.surfaceUnder(cx, this.view.y);
      const shadowW = a.w * S * 0.36 * Math.max(0.4, 1 - (this.view.y - surf) / (200 * S));
      if (!onWall) {
        ctx.fillStyle = 'rgba(42, 20, 56, 0.16)';
        ctx.beginPath();
        ctx.ellipse(cx, this.groundY - surf - 1, shadowW, 3 * S * 0.6, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      if (s.mode === 'held') {
        // a carried cat swings from the shoulders, where it is held
        const piv = (footY - 24) * S;
        ctx.translate(cx, gy - piv);
        ctx.rotate(s.rot);
        ctx.translate(0, piv);
      } else {
        ctx.translate(cx, gy);
        ctx.rotate(s.rot);
      }
      ctx.scale((s.flip ? -1 : 1) * S * bsx, S * bsy);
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
      if (s.mode !== 'held' && !onWall) this.drawCarry(a, cx, gy, footY, !!s.flip, bsx, bsy);
      const w = a.w * S * s.sx;
      const h = a.h * S * s.sy;
      if (onWall) {
        // climbing the bezel: the body lies along the wall, back to the screen
        const into = s.rot < 0 ? -1 : 1;
        this.catBox = { x: into < 0 ? cx - h : cx, y: gy - w / 2, w: h, h: w };
      } else this.catBox = { x: cx - w / 2, y: gy - h, w, h };
      if (boxId) {
        const box = this.toys.get(boxId);
        const front = img(toyPath('box_front'));
        if (box && front) {
          ctx.drawImage(front, Math.round(box.x - (front.width * S) / 2), Math.round(this.groundY - front.height * S + S), front.width * S, front.height * S);
        }
      }
      if (!onWall) this.drawProps(s, a, cx, gy, t);
      if (this.edgeHold && this.drag) this.drawTag(`Let go: off to ${this.partnerName || 'them'}`, cx, gy - a.h * S - 14 * S, this.edgeHold);
      else if (this.edgeNote && this.drag) this.drawTag(this.edgeNote, cx, gy - a.h * S - 14 * S, this.edgeNoteDir);
      else if (this.anchorHint && this.drag?.kind === 'cat') this.drawTag('Let go: sit here', cx, gy - a.h * S - 14 * S, 0);
      // wet tint
      if (s.fx === 'drip') {
        ctx.fillStyle = 'rgba(111, 184, 232, 0.18)';
        ctx.fillRect(this.catBox.x, this.catBox.y, this.catBox.w, this.catBox.h);
      }
      this.drawMood(s.mood, cx + (s.flip ? -1 : 1) * 10 * S, gy - h - 6, t);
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

    this.fx.draw(ctx, S / 2);
    this.drawLaser(ctx, t);
  }

  /**
   * Small life signs drawn straight into the sprite pixels: eyes that follow
   * the cursor (or a butterfly), ear twitches, and a paw for grooming.
   */
  private microAnimate(c: CanvasRenderingContext2D, a: Anchor, pose: string, s: PetSnap, t: number) {
    const S = this.S;
    const now = performance.now();
    const flip = s.flip ? -1 : 1;
    const plainEyes = !pose.includes('_') && a.eyes.length === 2;
    const calm = ['idle', 'sit', 'beg', 'wait', 'peek', 'edgepeek', 'walk', 'greet', 'stalk', 'crouch', 'loaf', 'sleep', 'nap'].includes(s.mode ?? '');
    const onWall = Math.abs(s.rot) > 1;

    // -- gaze --
    if (plainEyes && !onWall) {
      const headX = this.view.x + flip * ((a.face?.[0] ?? a.w / 2) - a.w / 2) * S;
      const headY = this.groundY - this.view.y - (a.foot - (a.face?.[1] ?? a.h / 2)) * S;
      let target: { x: number; y: number } | null = null;
      for (const toy of this.toys.values()) {
        if (toy.kind === 'butterfly' && Math.abs(toy.x - headX) < 520) target = { x: toy.x, y: this.toyY(toy) - 10 };
      }
      const c0 = this.cursor;
      if (!target && c0 && now - c0.t < 8000 && Math.hypot(c0.x - headX, c0.y - headY) < 1000) target = { x: c0.x, y: c0.y };
      if (target) {
        const vx = (target.x - headX) * flip;
        const vy = target.y - headY;
        const dx = vx > 40 ? 1 : vx < -40 ? -1 : 0;
        const dy = vy < -70 ? -1 : vy > 60 ? 1 : 0;
        if (dx || dy) this.shiftEyes(c, a, dx, dy);
      }
    }

    // -- how it is looked after shows: sleepy lids, droopy ears, a dusty coat --
    const n = currentNeeds(this.needs, Date.now(), this.sleeping);
    const acc0 = accById(this.worn());
    const hatOn0 = !!acc0 && (acc0.slot === 'hat' || acc0.slot === 'ear');
    applyLooks(c, a, {
      tired: plainEyes && n.energy < 22 && s.mode !== 'sleep',
      droopy: (n.fullness < 25 || n.happiness < 25 || now < this.sim.sadUntil) && !hatOn0 && !onWall,
      dirt: this.cond.dirt,
    });

    // -- ear twitch (not under a hat or bow) --
    const acc = accById(this.worn());
    const hatOn = acc && (acc.slot === 'hat' || acc.slot === 'ear');
    if (now > this.earTwitch.next) {
      if (calm && a.ears.length === 2 && !hatOn) this.earTwitch = { side: Math.random() < 0.5 ? 0 : 1, until: now + 170, next: now + rnd(3500, 9000) };
      else this.earTwitch.next = now + 2000;
    }
    if (now < this.earTwitch.until && a.ears.length === 2 && !hatOn) {
      const [ex, ey] = a.ears[this.earTwitch.side];
      const dir = this.earTwitch.side === 0 ? -1 : 1;
      const rx = ex - 4, ry = Math.max(0, ey - 1), rw = 9, rh = 7;
      const piece = c.getImageData(rx, ry, rw, rh);
      c.clearRect(rx, ry, rw, rh);
      const tmp = this.earTmp ?? (this.earTmp = document.createElement('canvas'));
      tmp.width = rw;
      tmp.height = rh;
      tmp.getContext('2d', { willReadFrequently: true })!.putImageData(piece, 0, 0);
      c.drawImage(tmp, rx + dir, ry + 1);
    }

    // -- grooming paw --
    if (s.mode === 'groom' && a.face) {
      // a raised front paw, licked up and down in front of the mouth
      const bob = Math.round(Math.sin(t * 9) * 1.5);
      const px = Math.round(a.face[0] + 1);
      const py = Math.round(a.face[1] + 4 + bob);
      const PAW = ['.oooo.', 'offffo', 'offffo', 'opfpfo', '.oooo.'];
      const col: Record<string, string> = { o: '#8f84a8', f: '#e9e3f2', p: '#ecb0c5' };
      PAW.forEach((row, j) =>
        [...row].forEach((ch, i) => {
          if (ch === '.') return;
          c.fillStyle = col[ch];
          c.fillRect(px + i, py + j, 1, 1);
        })
      );
      if (bob < 0) {
        // the tongue at work
        c.fillStyle = '#e8879f';
        c.fillRect(px + 2, py - 1, 2, 1);
      }
    }
    void S;
  }
  private earTmp: HTMLCanvasElement | null = null;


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
    const pose = 'carry';
    const a = ANCHORS[pose];
    if (!a) return;
    const nc = this.natCtx;
    nc.setTransform(1, 0, 0, 1, 0, 0);
    nc.clearRect(0, 0, this.nat.width, this.nat.height);
    drawCat(nc, Math.floor(t * 1.3) % 5 === 0 ? 'carry_blink' : 'carry_happy', this.worn(), undefined, this.pet.breed);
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
    ctx.scale((dir < 0 ? -1 : 1) * S, S);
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
