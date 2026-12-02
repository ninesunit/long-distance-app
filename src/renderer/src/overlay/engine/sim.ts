// The cat's brain and body. Only the "authority" computer runs this (whoever
// has the lower device id while both are online, or each computer on its own
// while apart, or whoever is currently holding the cat). The other computer
// just renders the snapshots this produces, so both screens always agree.

import type { PetSnap, ToyKind } from '@shared/types';
import { ANCHORS } from '../../lib/sprites';

export type Mode =
  | 'idle'
  | 'sit'
  | 'stretch'
  | 'walk'
  | 'run'
  | 'sleep'
  | 'jump'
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
  | 'startled'
  | 'wet'
  | 'chase'
  | 'happy'
  | 'greet'
  | 'dance';

export interface ToyView {
  id: string;
  kind: ToyKind;
  x: number; // px centre
  permanent: boolean;
}

export interface SimEnv {
  width: () => number;
  scale: () => number;
  toys: () => ToyView[];
  laser: () => { x: number; y: number } | null; // y = px above ground
  needs: () => { fullness: number; thirst: number; energy: number; happiness: number };
  musicOn: () => boolean;
  sound: (id: string) => void;
  consumeToy: (id: string) => void;
  moveToy: (id: string, x: number, final: boolean) => void;
  feed: (d: { fullness?: number; thirst?: number; energy?: number; happiness?: number }, xp: number) => void;
  setSleeping: (on: boolean) => void;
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
  then?: Plan; // what to do on arrival
}

export class PetSim {
  x = 300;
  y = 0; // height above ground (px)
  vx = 0;
  vy = 0;
  facing: 1 | -1 = 1;
  mode: Mode = 'sit';
  t = 0; // time in mode
  dur = 3;
  plan: Plan | null = null;
  pose = 'sit';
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
  private toyId: string | null = null;
  private wetCooldown = 0;
  private startleCooldown = 0;
  private hits = 0;
  private lastLaser = 0;

  constructor(private env: SimEnv) {
    this.x = env.width() * rnd(0.3, 0.7);
  }

  get catW() {
    return 62 * this.env.scale();
  }

  private say(mood: string, secs = 1.6) {
    this.mood = mood;
    this.moodT = secs;
  }

  private set(mode: Mode, dur = 0) {
    this.mode = mode;
    this.t = 0;
    this.dur = dur;
    this.sx = 1;
    this.sy = 1;
    this.rot = 0;
    if (mode !== 'sleep' && mode !== 'nap') this.env.setSleeping(false);
  }

  private bounds() {
    const m = this.catW / 2 + 4;
    return [m, this.env.width() - m];
  }

  private walkTo(x: number, then: Plan | null, run = false) {
    const [a, b] = this.bounds();
    const to = clamp(x, a, b);
    this.plan = { mode: run ? 'run' : 'walk', toX: to, then: then ?? undefined };
    this.facing = to >= this.x ? 1 : -1;
    this.set(run ? 'run' : 'walk');
  }

  private jump(toX: number, toY: number, h: number, dur: number) {
    this.jumpFrom = { x: this.x, y: this.y };
    this.jumpTo = { x: toX, y: toY };
    this.jumpH = h;
    if (Math.abs(toX - this.x) > 2) this.facing = toX > this.x ? 1 : -1;
    this.set('jump', dur);
    this.env.sound('jump');
  }

  // ---------------------------------------------------------------------------
  // External events
  // ---------------------------------------------------------------------------

  grab() {
    this.plan = null;
    this.set('held');
    this.toyId = null;
    this.env.sound('meow');
  }

  drag(x: number, y: number, vx: number) {
    if (this.mode !== 'held') this.grab();
    this.x = x;
    this.y = Math.max(0, y);
    this.vx = vx;
    this.rot = clamp(-vx * 0.0009, -0.45, 0.45);
  }

  release(vx: number, vy: number) {
    this.vx = clamp(vx, -2600, 2600);
    this.vy = clamp(vy, -2200, 2200);
    if (Math.abs(vx) > 900) this.env.sound('whoosh');
    this.set('fall');
  }

  pet() {
    if (this.mode === 'held' || this.mode === 'fall' || this.mode === 'jump') return;
    const wasAsleep = this.mode === 'sleep' || this.mode === 'nap';
    this.plan = null;
    this.set('happy', 2.4);
    this.say('love', 2.4);
    this.env.sound(wasAsleep ? 'meow-small' : 'purr');
    this.env.feed({ happiness: 6 }, 2);
  }

  greet() {
    if (this.mode === 'held' || this.mode === 'fall') return;
    this.plan = null;
    this.set('greet', 2.2);
    this.say('love', 2.5);
    this.env.sound('meow-happy');
  }

  react(kind: 'think' | 'kiss' | 'hug' | 'boop' | 'goodnight' | 'hold') {
    if (this.mode === 'held' || this.mode === 'fall') return;
    this.plan = null;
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

  /** Adopt a snapshot from the previous authority so the hand-off is seamless. */
  adopt(s: PetSnap, width: number) {
    this.x = s.x * width;
    this.y = s.y * this.env.scale();
    this.facing = s.flip ? -1 : 1;
    this.pose = s.pose;
    this.plan = null;
    this.set(this.y > 1 ? 'fall' : 'idle', 1);
    this.vx = 0;
    this.vy = 0;
  }

  // ---------------------------------------------------------------------------
  // Brain
  // ---------------------------------------------------------------------------

  private decide() {
    const n = this.env.needs();
    const toys = this.env.toys();
    const hour = new Date().getHours();
    const night = hour >= 0 && hour < 6;
    const find = (kinds: ToyKind[]) => {
      const c = toys.filter((t) => kinds.includes(t.kind));
      if (!c.length) return null;
      c.sort((a, b) => Math.abs(a.x - this.x) - Math.abs(b.x - this.x));
      return c[0];
    };
    const goTo = (t: ToyView, mode: Mode, dur: number, offset = 0.42) => {
      const side = t.x > this.x ? -1 : 1;
      this.toyId = t.id;
      this.walkTo(t.x + side * this.catW * offset, { mode, dur, toyId: t.id }, n.energy > 40 && Math.random() < 0.3);
    };

    if (this.env.laser()) {
      this.set('chase');
      return;
    }
    if (n.energy < 18 || (night && n.energy < 60 && Math.random() < 0.5)) {
      const p = find(['pillow']);
      if (p) return goTo(p, 'nap', rnd(25, 50), 0);
      this.set('sleep', rnd(25, 60));
      this.env.setSleeping(true);
      return;
    }
    if (n.thirst < 45) {
      const m = find(['milk']);
      if (m) return goTo(m, 'drink', 3.2);
    }
    if (n.fullness < 50) {
      const f = find(['sushi', 'fish', 'cupcake']);
      if (f) return goTo(f, 'eat', 3.4);
    }
    if (this.env.musicOn() && Math.random() < 0.35) {
      this.set('dance', rnd(4, 7));
      this.say('note', 2);
      return;
    }

    const options: [number, () => void][] = [
      [26, () => this.walkTo(this.x + rnd(-1, 1) * this.env.width() * 0.35, null)],
      [10, () => this.walkTo(rnd(0.1, 0.9) * this.env.width(), null, n.energy > 60)],
      [14, () => this.set('idle', rnd(2, 5))],
      [16, () => this.set('sit', rnd(4, 9))],
      [5, () => this.set('stretch', 1.4)],
      [n.energy < 60 ? 9 : 2, () => {
        this.set('sleep', rnd(18, 45));
        this.env.setSleeping(true);
      }],
    ];
    const visit = toys.filter((t) => t.kind !== 'cucumber' && t.kind !== 'splash');
    if (visit.length) {
      options.push([
        26,
        () => {
          const t = pick(visit);
          switch (t.kind) {
            case 'campfire':
              return goTo(t, 'warm', rnd(6, 11), 0.62);
            case 'pillow':
              return goTo(t, n.energy < 70 ? 'nap' : 'sit', rnd(10, 30), 0);
            case 'box':
              return goTo(t, 'box', rnd(8, 18), 0.95);
            case 'flower':
            case 'plant':
              return goTo(t, 'sniff', 1.6, 0.5);
            case 'yarn':
            case 'mouse':
              return goTo(t, 'play', rnd(4, 7), 0.5);
            case 'butterfly':
              return goTo(t, 'pounce', 0.5, 1.1);
            case 'sushi':
            case 'fish':
            case 'cupcake':
              return n.fullness < 85 ? goTo(t, 'eat', 3.4) : goTo(t, 'sniff', 1.4, 0.5);
            case 'milk':
              return n.thirst < 85 ? goTo(t, 'drink', 3.2) : goTo(t, 'sit', 4);
            default:
              return goTo(t, 'sit', rnd(3, 6), 0.6);
          }
        },
      ]);
    }
    const total = options.reduce((s, o) => s + o[0], 0);
    let r = Math.random() * total;
    for (const [w, fn] of options) {
      r -= w;
      if (r <= 0) return fn();
    }
    options[0][1]();
  }

  private arrive() {
    const p = this.plan?.then;
    this.plan = null;
    if (!p) return this.set(Math.random() < 0.5 ? 'idle' : 'sit', rnd(2, 5));
    const toy = this.env.toys().find((t) => t.id === p.toyId);
    if (p.toyId && !toy) return this.set('idle', 1);
    if (toy) this.facing = toy.x >= this.x ? 1 : -1;
    this.toyId = p.toyId ?? null;
    switch (p.mode) {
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
      default:
        this.set(p.mode, p.dur ?? 3);
    }
  }

  // ---------------------------------------------------------------------------
  // Tick
  // ---------------------------------------------------------------------------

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
    this.fx = '';

    // Laser interrupts most things.
    const laser = this.env.laser();
    if (laser) this.lastLaser = performance.now();
    if (
      laser &&
      !['held', 'fall', 'jump', 'chase', 'startled', 'land'].includes(this.mode)
    ) {
      this.plan = null;
      this.set('chase');
      this.say('!', 0.8);
    }

    // Chaos toys trigger when walking past.
    if ((this.mode === 'walk' || this.mode === 'run' || this.mode === 'chase') && this.y < 2) {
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
      case 'greet':
        this.pose = this.mode === 'sit' ? 'sit' : 'stand';
        if (this.mode === 'greet') {
          const ph = this.t / 0.45;
          this.y = Math.max(0, Math.sin(Math.min(1, ph) * Math.PI) * 14 * S);
        }
        if (this.t > this.dur) this.decide();
        break;
      case 'stretch': {
        this.pose = 'stand';
        const k = Math.sin(Math.min(1, this.t / this.dur) * Math.PI);
        this.sx = 1 + 0.14 * k;
        this.sy = 1 - 0.12 * k;
        if (this.t > this.dur) this.decide();
        break;
      }
      case 'walk':
      case 'run': {
        const speed = (this.mode === 'run' ? 92 : 26) * S;
        const to = this.plan?.toX ?? this.x;
        const dir = Math.sign(to - this.x);
        this.facing = dir >= 0 ? 1 : -1;
        this.x += dir * Math.min(Math.abs(to - this.x), speed * dt);
        const fps = this.mode === 'run' ? 13 : 7;
        this.pose = WALK[Math.floor(this.animT * fps) % 4];
        if (this.mode === 'run') this.y = Math.abs(Math.sin(this.animT * fps * Math.PI * 0.5)) * 3 * S;
        else this.y = 0;
        if (Math.abs(to - this.x) < 1) {
          this.y = 0;
          this.arrive();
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
        if (near && l.y > 18 * S && l.y < 150 * S) {
          this.jump(l.x, 0, l.y, 0.5);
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
        }
        break;
      }
      case 'jump': {
        const k = Math.min(1, this.t / this.dur);
        this.x = this.jumpFrom.x + (this.jumpTo.x - this.jumpFrom.x) * k;
        this.y = this.jumpFrom.y + (this.jumpTo.y - this.jumpFrom.y) * k + Math.sin(k * Math.PI) * this.jumpH;
        this.pose = 'jump';
        this.rot = (k - 0.5) * 0.35 * this.facing;
        if (k >= 1) {
          const next = this.plan;
          this.plan = null;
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
      case 'held':
        this.pose = 'sit';
        this.sy = 1.08;
        this.sx = 0.95;
        this.rot += (0 - this.rot) * Math.min(1, dt * 4);
        break;
      case 'fall': {
        const g = 2600 * (S / 2);
        this.vy -= g * dt;
        this.x += this.vx * dt;
        this.y += this.vy * dt;
        this.vx *= 0.995;
        const [a, b] = this.bounds();
        if (this.x < a) {
          this.x = a;
          this.vx = Math.abs(this.vx) * 0.5;
          this.env.sound('thud');
        }
        if (this.x > b) {
          this.x = b;
          this.vx = -Math.abs(this.vx) * 0.5;
          this.env.sound('thud');
        }
        this.pose = 'jump';
        if (Math.abs(this.vx) > 40) this.facing = this.vx > 0 ? 1 : -1;
        this.rot = clamp(this.vx * 0.0004, -0.6, 0.6);
        if (this.y <= 0) {
          const impact = -this.vy;
          this.y = 0;
          if (impact > 900 * (S / 2)) {
            this.vy = impact * 0.32;
            this.vx *= 0.6;
            this.env.sound('land');
          } else {
            this.vy = 0;
            this.vx = 0;
            this.set('land', 0.32);
            this.env.sound('land');
            this.fx = 'dust';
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
        this.sy = 1.1;
        if (this.t > this.dur && this.y <= 0) {
          this.y = 0;
          this.vy = 0;
          this.walkTo(this.x + this.facing * this.env.width() * 0.25, null, true);
        }
        break;
      }
      case 'wet': {
        this.pose = 'sit';
        this.x += Math.sin(this.t * 60) * (this.t % 1.2 < 0.35 ? 1.2 : 0);
        this.fx = 'drip';
        if (this.t > this.dur) this.walkTo(this.x - this.facing * 140 * S, null);
        break;
      }
      case 'eat':
      case 'drink': {
        this.pose = 'sit';
        this.sy = 1 - 0.05 * Math.abs(Math.sin(this.t * 7));
        this.fx = this.mode === 'eat' ? 'crumbs' : 'drops';
        if (Math.floor(this.t / 1.1) !== Math.floor((this.t - dt) / 1.1)) this.env.sound(this.mode === 'eat' ? 'crunch' : 'lap');
        if (this.t > this.dur) {
          const toy = this.env.toys().find((x) => x.id === this.toyId);
          if (this.mode === 'eat') {
            const kind = toy?.kind;
            this.env.feed(kind === 'cupcake' ? { fullness: 18, energy: 14, happiness: 6 } : { fullness: 32, happiness: 5 }, 5);
          } else this.env.feed({ thirst: 40, happiness: 3 }, 4);
          if (toy && !toy.permanent) this.env.consumeToy(toy.id);
          this.say('love', 1.6);
          this.set('sit', rnd(2, 4));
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
        this.sy = 1 + 0.025 * Math.sin(this.t * 2.2);
        this.fx = 'zzz';
        const n = this.env.needs();
        if (this.t > this.dur || (n.energy > 96 && this.t > 8)) {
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
        this.sx = 1 + 0.03 * Math.sin(this.t * 18);
        if (this.t > this.dur) {
          const toy = this.env.toys().find((x) => x.id === this.toyId);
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
            // bat the toy along
            this.hits++;
            const [a, b] = this.bounds();
            const nx = clamp(toy.x + this.facing * rnd(30, 90) * S, a, b);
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
            const [a, b] = this.bounds();
            // the butterfly escapes
            this.env.moveToy(toy.id, clamp(target + rnd(-1, 1) * 260 * S, a, b), true);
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

    // keep in bounds while grounded
    const [lo, hi] = this.bounds();
    if (this.mode !== 'held') this.x = clamp(this.x, lo, Math.max(lo, hi));

    // blinking
    this.blinkIn -= dt;
    if (this.blinkIn <= 0) {
      this.blinking = 0.13;
      this.blinkIn = rnd(2.5, 6);
    }
    let pose = this.pose;
    if (this.blinking > 0) {
      this.blinking -= dt;
      if (!pose.includes('_') && (ANCHORS[pose]?.eyes?.length ?? 0) > 0) pose = `${pose}_blink`;
    }

    return {
      x: this.x / W,
      y: this.y / S, // in sprite pixels, so screens with different cat sizes agree
      pose,
      frame: 0,
      flip: this.facing < 0,
      rot: this.rot,
      sx: this.sx,
      sy: this.sy,
      mood: this.mood,
      fx: this.fx || (this.mode === 'box' ? 'box:' + (this.toyId ?? '') : ''),
      t: Date.now(),
    };
  }
}
