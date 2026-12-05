// Hands-on care: the food and water bowls, and the tools you hold on the
// desktop (food bag, water jug, sponge, brush, feather wand, treat).
//
// The bowls are shared (record couple/bowls), so either of you can top them
// up and the cat eats from them on whichever screen it is. Tools are held in
// the cursor: the overlay takes the whole screen while one is out, right-click
// puts it away. Everything here is drawn in code as small pixel sprites so it
// matches the cat.

import type { BowlsRec } from '@shared/types';

export type ToolKind = 'food' | 'water' | 'sponge' | 'brush' | 'wand' | 'treat';
export const TOOL_KINDS: ToolKind[] = ['food', 'water', 'sponge', 'brush', 'wand', 'treat'];
export const TOOL_LABEL: Record<ToolKind, string> = {
  food: 'Food bag',
  water: 'Water jug',
  sponge: 'Sponge',
  brush: 'Brush',
  wand: 'Feather wand',
  treat: 'Treat',
};

export interface CareHost {
  readonly S: number;
  readonly W: number;
  readonly groundY: number;
  readonly me: string;
  catBox(): { x: number; y: number; w: number; h: number };
  catFace(): { x: number; y: number } | null;
  catHere(): boolean;
  catMode(): string;
  /** The cat reacts to what you do: soap, brush, treat, enough... */
  catDo(what: 'soap' | 'soap-end' | 'shower' | 'brush' | 'enough' | 'treat' | 'sniff' | 'no-treat' | 'chase-wand' | 'see-bowl', arg?: number): void;
  feed(d: { fullness?: number; thirst?: number; energy?: number; happiness?: number }, xp: number): void;
  sound(id: string, gap?: number, vol?: number): void;
  sparkle(x: number, y: number, n: number): void;
  hearts(x: number, y: number, n: number): void;
  saveBowls(p: Partial<BowlsRec>): void;
  washed(): void;
  brushed(): void;
}

// ---------------------------------------------------------------------------
// pixel sprites
// ---------------------------------------------------------------------------

const PAL: Record<string, string> = {
  o: '#2a1438', // ink
  b: '#e9925a', d: '#c26b3c', f: '#f6dfb8', z: '#dcbc8d', w: '#fff7ec', p: '#6fa8dc', k: '#3f6f9e', // food bag
  g: '#7cc7e8', G: '#4f9fcb', l: '#d8f1fb', // jug
  y: '#f7d65a', Y: '#d9ae2f', h: '#b98a1c', m: '#7cc46a', M: '#4f9a45', // sponge
  t: '#b07a4f', T: '#875632', n: '#f2e6d0', N: '#d2c2a4', // brush
  c: '#e8a46a', C: '#c17d44', // treat
  r: '#f08fb0', R: '#c9668b', // feather
};

const SPRITES: Record<string, string[]> = {
  food: [
    '..oooooooooo..',
    '.offffffffffo.',
    '.ozzzzzzzzzzo.',
    '.offffffffffo.',
    'oobbbbbbbbbboo',
    'obbbbbbbbbbbbo',
    'obbwwwwwwwwbbo',
    'obbwwpwwwpwbbo',
    'obbwpppppppbbo',
    'obbwkpwwwpwbbo',
    'obbwwwwwwwwbbo',
    'obbbbbbbbbbbbo',
    'obbbbbbbbbbbbo',
    'obddddddddddbo',
    'obddddddddddbo',
    '.oddddddddddo.',
    '..oooooooooo..',
  ],
  water: [
    '...oooooooo....',
    '..ollllllllo...',
    '..oooooooooooo.',
    '..oggggggggggoo',
    '.oogllggggggggo',
    'oo.oglgggggggo.',
    'o..ogggggggggo.',
    'o..ogggggggggo.',
    'oo.ogggggggggo.',
    '.ooogggggggggo.',
    '...oGGGGGGGGGo.',
    '...oGGGGGGGGGo.',
    '....ooooooooo..',
  ],
  sponge: [
    '.oooooooooooo.',
    'ommmmmmmmmmmmo',
    'oMMMMMMMMMMMMo',
    'oyyyyyyyyyyyyo',
    'oyyhyyyyyhyyyo',
    'oyyyyyyhyyyyyo',
    'oyhyyyyyyyyhyo',
    'oYYYYYYYYYYYYo',
    '.oooooooooooo.',
  ],
  brush: [
    '.oooooooooo.......',
    'ottttttttttooooooo',
    'otttttttttttTTTTTo',
    'oTTTTTTTTTToooooo.',
    '.oooooooooo.......',
    '.nNnNnNnNn........',
    '.nonononon........',
  ],
  treat: [
    '...ooooo..oo',
    '..occcccooco',
    '.occccccccco',
    'occoccccccco',
    '.occcccccCco',
    '..oCCCCCooco',
    '...ooooo..oo',
  ],
};

const spriteCache = new Map<string, HTMLCanvasElement>();
function sprite(id: string): HTMLCanvasElement {
  let c = spriteCache.get(id);
  if (c) return c;
  const rows = SPRITES[id];
  c = document.createElement('canvas');
  c.width = Math.max(...rows.map((r) => r.length));
  c.height = rows.length;
  const x = c.getContext('2d')!;
  rows.forEach((row, j) =>
    [...row].forEach((ch, i) => {
      const col = PAL[ch];
      if (!col) return;
      x.fillStyle = col;
      x.fillRect(i, j, 1, 1);
    })
  );
  spriteCache.set(id, c);
  return c;
}

/** Small icon of a tool for menus (data URL, drawn once). */
export function toolIcon(kind: ToolKind): string {
  if (kind === 'wand') {
    const c = document.createElement('canvas');
    c.width = 14;
    c.height = 14;
    const x = c.getContext('2d')!;
    drawFeather(x, 9, 3, 0.5, 1);
    x.fillStyle = PAL.T;
    for (let i = 0; i < 7; i++) x.fillRect(1 + i, 12 - i, 1, 1);
    return c.toDataURL();
  }
  return sprite(kind).toDataURL();
}

function drawFeather(x: CanvasRenderingContext2D, cx: number, cy: number, ang: number, s: number) {
  x.save();
  x.translate(cx, cy);
  x.rotate(ang);
  x.scale(s, s);
  const rows = ['..rr..', '.rrrr.', 'rrRrrr', 'rrRrrr', '.rRrr.', '.rRr..', '..R...', '..R...'];
  rows.forEach((row, j) =>
    [...row].forEach((ch, i) => {
      if (ch === '.') return;
      x.fillStyle = PAL[ch];
      x.fillRect(i - 3, j - 1, 1, 1);
    })
  );
  x.restore();
}

// ---------------------------------------------------------------------------
// state
// ---------------------------------------------------------------------------

interface Bit {
  kind: 'kibble' | 'drop' | 'bubble' | 'tuft' | 'spray';
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  col: string;
  r?: number;
}

interface Bubble {
  rx: number; // 0..1 across the cat box
  ry: number;
  r: number;
  pop: number; // > 0 while popping
}

const KIBBLE = ['#b9733f', '#9b5a2c', '#d18c50', '#7d4520'];
const FOOD_PER_BIT = 0.9;
const WATER_PER_BIT = 0.45;

export class Care {
  bowls: BowlsRec = { food: 40, water: 50, at: 0 };
  tool: ToolKind | null = null;
  private tx = 0;
  private ty = 0;
  private down = false;
  private tilt = 0;
  private lastMove = 0;
  private bits: Bit[] = [];
  private pendingSave: Partial<BowlsRec> | null = null;
  private saveAt = 0;
  private poured = { food: 0, water: 0 };
  // sponge
  private foam = 0;
  private bubbles: Bubble[] = [];
  private shower = 0;
  private soaping = 0;
  // brush
  private strokes: number[] = [];
  private lastSide = 0;
  private brushGlow = 0;
  // wand
  private fx = 0;
  private fy = 0;
  private fvx = 0;
  private fvy = 0;
  // treat
  private still = 0;
  private treats: number[] = [];
  private bowlDrag: { which: 'food' | 'water'; dx: number } | null = null;
  /** Where each bowl sits (fraction of the screen width), and whether it is out at all. */
  private bowlX: Record<'food' | 'water', number> = { food: 0.075, water: 0.11 };
  private shown: Record<'food' | 'water', boolean> = { food: true, water: true };
  /** A bowl being put away / brought out: shrinks or pops in. */
  private bowlAnim: Record<'food' | 'water', number> = { food: 1, water: 1 };
  private hint = '';
  private hintUntil = 0;

  constructor(private h: CareHost) {
    try {
      const pos = JSON.parse(localStorage.getItem('ld-bowls-pos') || 'null');
      const ok = (v: unknown) => typeof v === 'number' && v > 0 && v < 1;
      if (pos && ok(pos.food) && ok(pos.water)) this.bowlX = { food: pos.food, water: pos.water };
      else {
        // from before the bowls moved on their own: side by side where the pair was
        const old = Number(localStorage.getItem('ld-bowls-x'));
        if (ok(old)) this.bowlX = { food: old, water: Math.min(0.94, old + (32 * h.S) / Math.max(1, h.W)) };
      }
      const sh = JSON.parse(localStorage.getItem('ld-bowls-shown') || 'null');
      if (sh) this.shown = { food: sh.food !== false, water: sh.water !== false };
    } catch {
      /* defaults */
    }
    this.bowlAnim = { food: this.shown.food ? 1 : 0, water: this.shown.water ? 1 : 0 };
  }

  /** Is this bowl out on the desktop? (The cat only goes to bowls that are.) */
  bowlShown(which: 'food' | 'water'): boolean {
    return this.shown[which];
  }

  /** Put a bowl away, or bring it back out. */
  showBowl(which: 'food' | 'water', on: boolean) {
    if (this.shown[which] === on) return;
    this.shown[which] = on;
    localStorage.setItem('ld-bowls-shown', JSON.stringify(this.shown));
    this.h.sound('pop');
    if (!on) this.say(`${which === 'food' ? 'Food' : 'Water'} bowl put away. Pick up the ${which === 'food' ? 'food' : 'water'} to bring it back`, 3200);
  }

  // ---- bowls ----------------------------------------------------------------

  setBowls(b: BowlsRec | undefined) {
    if (!b) return;
    // while pouring, our own numbers are newer than what comes back
    const pouring = this.tool && this.down && (this.tool === 'food' || this.tool === 'water');
    this.bowls = pouring ? { ...b, food: this.bowls.food, water: this.bowls.water } : { ...b };
  }

  /** Where the bowls sit on this screen (centre x, px). */
  bowlPos(which: 'food' | 'water'): number {
    const S = this.h.S;
    return Math.max(16 * S, Math.min(this.h.W - 16 * S, this.bowlX[which] * this.h.W));
  }

  private bowlBox(which: 'food' | 'water') {
    const S = this.h.S;
    const cx = this.bowlPos(which);
    return { x: cx - 13 * S, y: this.h.groundY - 11 * S, w: 26 * S, h: 11 * S };
  }

  /** The cat eats up to `want` from a bowl: returns what it got. */
  eat(which: 'food' | 'water', want: number): number {
    const have = this.bowls[which];
    const got = Math.max(0, Math.min(have, want));
    if (got <= 0) return 0;
    this.bowls = { ...this.bowls, [which]: Math.max(0, have - got), at: Date.now() };
    this.save({ [which]: this.bowls[which] });
    return got;
  }

  private save(p: Partial<BowlsRec>, now = false) {
    this.pendingSave = { ...(this.pendingSave ?? {}), ...p };
    if (now || performance.now() - this.saveAt > 700) this.flush();
  }

  private flush() {
    if (!this.pendingSave) return;
    this.h.saveBowls({ ...this.pendingSave, at: Date.now() });
    this.pendingSave = null;
    this.saveAt = performance.now();
  }

  // ---- tools ----------------------------------------------------------------

  setTool(k: ToolKind | null) {
    if (this.tool === 'sponge' && k !== 'sponge' && this.foam > 0 && this.shower <= 0) this.h.catDo('soap-end');
    this.tool = k;
    this.down = false;
    this.lastMove = performance.now();
    this.still = 0;
    if (k) {
      this.fx = this.tx;
      this.fy = this.ty + 60 * this.h.S;
      // picking up the food or the water brings its bowl back out
      if ((k === 'food' || k === 'water') && !this.shown[k]) this.showBowl(k, true);
      this.say(k === 'food' || k === 'water' ? 'Hold over a bowl to pour' : k === 'sponge' ? 'Rub the cat to lather it up' : k === 'brush' ? 'Stroke along its back' : k === 'wand' ? 'Wiggle it about' : 'Hold it near its face', 3500);
      this.h.sound('pop');
    }
  }

  private say(t: string, ms = 2500) {
    this.hint = t;
    this.hintUntil = performance.now() + ms;
  }

  /** True while a tool or a bowl drag needs the whole screen. */
  get capturing() {
    return !!this.tool || !!this.bowlDrag;
  }

  /** Is (x, y) on a bowl (so the overlay takes the click)? */
  overBowl(x: number, y: number): 'food' | 'water' | null {
    for (const w of ['food', 'water'] as const) {
      if (!this.shown[w]) continue;
      const b = this.bowlBox(w);
      if (x > b.x && x < b.x + b.w && y > b.y - 4 * this.h.S && y < b.y + b.h) return w;
    }
    return null;
  }

  pointerMove(x: number, y: number) {
    const dx = x - this.tx, dy = y - this.ty;
    this.tx = x;
    this.ty = y;
    const now = performance.now();
    if (Math.hypot(dx, dy) > 1) this.lastMove = now;
    if (this.bowlDrag) {
      this.bowlX[this.bowlDrag.which] = Math.max(0.01, Math.min(0.99, (x - this.bowlDrag.dx) / this.h.W));
      return;
    }
    if (!this.tool) return;
    const box = this.h.catBox();
    const over = this.h.catHere() && x > box.x && x < box.x + box.w && y > box.y && y < box.y + box.h;
    if (this.tool === 'sponge' && over && this.shower <= 0) {
      const d = Math.hypot(dx, dy);
      if (d > 0.5) {
        this.foam = Math.min(1, this.foam + d / (box.w * 7));
        this.soaping = 0.6;
        if (this.foam < 1 && Math.random() < d / 25) {
          this.bubbles.push({ rx: (x - box.x) / box.w + (Math.random() - 0.5) * 0.1, ry: (y - box.y) / box.h + (Math.random() - 0.5) * 0.1, r: 1.5 + Math.random() * 2.2, pop: 0 });
          if (this.bubbles.length > 70) this.bubbles.shift();
        }
        if (Math.random() < d / 60) this.h.sound('squish', 120, 0.5);
        this.h.catDo('soap');
        if (this.foam >= 1) this.startShower();
      }
    }
    if (this.tool === 'brush' && over) {
      // a stroke = crossing from one end of the back to the other
      const rel = (x - box.x) / box.w;
      const side = rel < 0.3 ? -1 : rel > 0.7 ? 1 : 0;
      if (side && side !== this.lastSide && this.lastSide !== 0) this.stroke(x, y);
      if (side) this.lastSide = side;
      if (Math.abs(dx) > 2 && Math.random() < 0.35) {
        const furCol = ['#e9e3f2', '#cec5dd', '#aba1c4'][Math.floor(Math.random() * 3)];
        this.bits.push({ kind: 'tuft', x, y: y + 2, vx: dx * 0.2 + (Math.random() - 0.5) * 20, vy: -20 - Math.random() * 30, life: 1.4, col: furCol });
      }
      this.h.catDo('brush');
    }
    if (this.tool === 'treat') {
      if (Math.hypot(dx, dy) > 3 * this.h.S) this.still = 0;
    }
  }

  pointerDown(x: number, y: number, button: number): boolean {
    if (this.tool) {
      if (button === 2) {
        this.setTool(null);
        return true;
      }
      this.down = true;
      if (this.tool === 'treat') this.still = 0;
      return true;
    }
    // press and hold on a bowl: pour straight away, drag sideways to move them
    const w = this.overBowl(x, y);
    if (w && button === 2) {
      // right-click a bowl: put it away
      this.showBowl(w, false);
      return true;
    }
    if (w && button === 0) {
      this.bowlDrag = { which: w, dx: x - this.bowlPos(w) };
      this.bowlPress = { x, t: performance.now(), which: w };
      return true;
    }
    return false;
  }
  private bowlPress: { x: number; t: number; which: 'food' | 'water' } | null = null;

  pointerUp() {
    if (this.bowlDrag) {
      const p = this.bowlPress;
      this.bowlDrag = null;
      this.bowlPress = null;
      localStorage.setItem('ld-bowls-pos', JSON.stringify(this.bowlX));
      // a click (not a drag): pick up what fills that bowl
      if (p && Math.abs(this.tx - p.x) < 6 && performance.now() - p.t < 400) this.setTool(p.which);
      else this.say('Right-click a bowl to put it away', 2500);
      return;
    }
    this.down = false;
    if (this.poured.food || this.poured.water) this.flush();
  }

  private stroke(x: number, y: number) {
    const now = performance.now();
    this.strokes = this.strokes.filter((t) => now - t < 30_000);
    this.strokes.push(now);
    this.h.sound('brush', 80, 0.6);
    if (this.strokes.length > 22) {
      this.h.catDo('enough');
      this.say('That is plenty of brushing for now');
      this.strokes = [];
      return;
    }
    if (this.strokes.length % 4 === 0) {
      this.h.feed({ happiness: 4 }, 2);
      this.h.hearts(x, y - 10 * this.h.S, 1);
    }
    if (this.strokes.length === 8) {
      this.brushGlow = 6;
      this.h.brushed();
      this.h.sparkle(x, y, 8);
      this.h.sound('sparkle');
    }
  }

  private startShower() {
    this.shower = 2.6;
    this.h.catDo('shower');
    this.h.sound('splash');
    this.say('Rinse!', 1500);
  }

  // ---- per frame ------------------------------------------------------------

  update(dt: number) {
    const S = this.h.S;
    const now = performance.now();
    // put the tool down after a while untouched
    if (this.tool && now - this.lastMove > 25_000) this.setTool(null);
    const targetTilt = this.down && (this.tool === 'food' || this.tool === 'water') ? 1 : 0;
    this.tilt += (targetTilt - this.tilt) * Math.min(1, dt * 10);

    // pouring
    if (this.tilt > 0.6 && (this.tool === 'food' || this.tool === 'water')) {
      const mouth = this.mouth();
      const n = this.tool === 'food' ? (Math.random() < dt * 26 ? 1 : 0) : Math.random() < dt * 60 ? 1 : 0;
      for (let i = 0; i < n; i++) {
        if (this.tool === 'food') this.bits.push({ kind: 'kibble', x: mouth.x + (Math.random() - 0.5) * 3 * S, y: mouth.y, vx: (Math.random() - 0.3) * 30 * S, vy: 20 * S, life: 4, col: KIBBLE[Math.floor(Math.random() * 4)] });
        else this.bits.push({ kind: 'drop', x: mouth.x + (Math.random() - 0.5) * 1.5 * S, y: mouth.y, vx: 22 * S + Math.random() * 6 * S, vy: 10 * S, life: 3, col: Math.random() < 0.3 ? '#d8f1fb' : '#7cc7e8' });
      }
      if (this.tool === 'food' && n) this.h.sound('kibble', 70, 0.35);
      if (this.tool === 'water') this.h.sound('pour', 400, 0.4);
    }

    // falling bits
    const g = 900 * S;
    const ground = this.h.groundY;
    for (const b of this.bits) {
      b.life -= dt;
      if (b.kind === 'bubble') {
        b.y += b.vy * dt;
        b.x += Math.sin(b.life * 6) * 6 * dt * S;
        continue;
      }
      if (b.kind === 'tuft') {
        b.vy += 60 * S * dt;
        b.vx *= 1 - dt * 2;
        b.x += b.vx * dt;
        b.y += b.vy * dt * 0.4;
        continue;
      }
      b.vy += g * dt;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      if (b.kind === 'kibble' || b.kind === 'drop') {
        const which = b.kind === 'kibble' ? 'food' : 'water';
        const box = this.bowlBox(which);
        const into = this.shown[which] && b.x > box.x + 2 * S && b.x < box.x + box.w - 2 * S && b.y > box.y + 2 * S;
        if (into && b.vy > 0) {
          b.life = 0;
          const per = which === 'food' ? FOOD_PER_BIT : WATER_PER_BIT;
          if (this.bowls[which] < 100) {
            this.bowls = { ...this.bowls, [which]: Math.min(100, this.bowls[which] + per) };
            this.poured[which] += per;
            this.save({ [which]: this.bowls[which], by: this.h.me });
            if (this.poured[which] >= 40) {
              this.poured[which] -= 40;
              this.h.catDo('see-bowl', which === 'food' ? 0 : 1);
            }
            if (which === 'water' && Math.random() < 0.08) this.bits.push({ kind: 'spray', x: b.x, y: box.y + 2 * S, vx: (Math.random() - 0.5) * 60 * S, vy: -60 * S, life: 0.4, col: '#d8f1fb' });
          }
        } else if (b.y > box.y + 2 * S) {
          // missed the bowl: it is simply gone, nothing lands on the desktop
          b.life = 0;
        }
      }
    }
    this.bits = this.bits.filter((b) => b.life > 0 && b.y < ground + 20 * S);
    for (const w of ['food', 'water'] as const) this.bowlAnim[w] += ((this.shown[w] ? 1 : 0) - this.bowlAnim[w]) * Math.min(1, dt * 12);

    // sponge
    if (this.soaping > 0) this.soaping -= dt;
    if (this.shower > 0) {
      this.shower -= dt;
      const box = this.h.catBox();
      for (let i = 0; i < 3; i++)
        this.bits.push({ kind: 'drop', x: box.x + box.w * (0.2 + Math.random() * 0.6), y: box.y - 18 * S, vx: (Math.random() - 0.5) * 20 * S, vy: 80 * S, life: 0.5, col: '#9fd8f2' });
      for (const b of this.bubbles) if (!b.pop && Math.random() < dt * 1.2) b.pop = 0.2;
      if (this.shower <= 0) {
        this.foam = 0;
        this.bubbles = [];
        this.h.washed();
        this.h.feed({ happiness: 6 }, 4);
        if (this.tool === 'sponge') this.setTool(null);
      }
    } else if (this.foam > 0 && this.soaping <= 0 && this.tool !== 'sponge') {
      // gave up half way: the soap slowly fizzles off
      this.foam = Math.max(0, this.foam - dt * 0.2);
      if (this.foam === 0) this.bubbles = [];
    }
    for (const b of this.bubbles) if (b.pop > 0) b.pop -= dt;
    this.bubbles = this.bubbles.filter((b) => b.pop >= 0);

    // brush shine
    if (this.brushGlow > 0) this.brushGlow -= dt;

    // feather wand: a weight on a string under the cursor
    if (this.tool === 'wand') {
      const len = 55 * S;
      const ax = this.tx, ay = this.ty;
      this.fvy += g * 0.5 * dt;
      this.fvx *= 1 - dt * 1.8;
      this.fvy *= 1 - dt * 1.8;
      this.fx += this.fvx * dt;
      this.fy += this.fvy * dt;
      const ddx = this.fx - ax, ddy = this.fy - ay;
      const d = Math.hypot(ddx, ddy) || 1;
      if (d > len) {
        const k = (d - len) / d;
        this.fx -= ddx * k;
        this.fy -= ddy * k;
        // keep only the swing
        const nx = ddx / d, ny = ddy / d;
        const vr = this.fvx * nx + this.fvy * ny;
        if (vr > 0) {
          this.fvx -= vr * nx;
          this.fvy -= vr * ny;
        }
      }
      this.fy = Math.min(this.fy, ground - 2 * S);
      if (this.h.catHere()) this.h.catDo('chase-wand');
    }

    // treat held still near its face
    if (this.tool === 'treat' && this.h.catHere()) {
      const f = this.h.catFace();
      if (f && Math.hypot(this.tx - f.x, this.ty - f.y) < 34 * S) {
        this.still += dt;
        if (this.still > 0.15 && this.still - dt <= 0.15) this.h.catDo('sniff');
        if (this.still > 0.7) {
          this.still = -2;
          this.treats = this.treats.filter((t) => Date.now() - t < 180_000);
          if (this.treats.length >= 3) {
            this.h.catDo('no-treat');
            this.say('It has had enough treats for now');
          } else {
            this.treats.push(Date.now());
            this.h.catDo('treat');
            this.h.feed({ happiness: 6, fullness: 4 }, 2);
            this.h.sound('crunch');
            this.h.hearts(f.x, f.y - 12 * S, 2);
          }
        }
      } else if (this.still > 0) this.still = 0;
    }

    if (this.pendingSave && performance.now() - this.saveAt > 700 && !this.down) this.flush();
  }

  /** Feather position, for the cat to chase. */
  wandTarget(): { x: number; y: number } | null {
    return this.tool === 'wand' ? { x: this.fx, y: this.fy } : null;
  }

  /** The cat batted the feather. */
  batWand(dir: number) {
    this.fvx += dir * 380 * this.h.S;
    this.fvy -= 260 * this.h.S;
  }

  private mouth(): { x: number; y: number } {
    const S = this.h.S;
    if (this.tool === 'food') return { x: this.tx + 7 * S * Math.sin(this.tilt * 1.6), y: this.ty - 9 * S * Math.cos(this.tilt * 1.6) + 4 * S };
    return { x: this.tx + 9 * S, y: this.ty - 2 * S };
  }

  get glow() {
    return this.brushGlow > 0;
  }

  // ---- drawing --------------------------------------------------------------

  drawBowls(ctx: CanvasRenderingContext2D, t: number) {
    const S = this.h.S;
    for (const which of ['food', 'water'] as const) {
      const k = this.bowlAnim[which];
      if (k < 0.04) continue;
      const cx = this.bowlPos(which);
      const gy = this.h.groundY;
      const lvl = this.bowls[which] / 100;
      // popping in / shrinking away when put out or away
      const z = Math.round(S * k * 4) / 4 || S;
      const px = (x: number, y: number, w: number, h: number, c: string) => {
        ctx.fillStyle = c;
        ctx.fillRect(Math.round(cx + x * z), Math.round(gy - y * z), Math.ceil(w * z), Math.ceil(h * z));
      };
      // bowl: an ink outline, coloured body, lighter rim
      const body = which === 'food' ? ['#e58fb0', '#c76a8f', '#f6c1d4'] : ['#8fc4e8', '#5f9ccc', '#cfe8f7'];
      px(-12, 9, 24, 1, '#2a1438');
      px(-13, 8, 1, 3, '#2a1438');
      px(12, 8, 1, 3, '#2a1438');
      px(-12, 8, 24, 2, body[2]);
      px(-12, 6, 24, 1, '#2a1438');
      // contents peek over the rim
      if (lvl > 0.02) {
        if (which === 'food') {
          const hgt = Math.round(1 + lvl * 4);
          for (let i = -10; i <= 9; i++) {
            const bump = Math.round(hgt * Math.sin(((i + 11) / 21) * Math.PI));
            for (let j = 0; j < bump; j++) px(i, 8 + j + 1, 1, 1, KIBBLE[(i * 7 + j * 3 + 40) % 4]);
          }
        } else {
          px(-11, 8, 22, 1, lvl > 0.5 ? '#5aa7dd' : '#7cc0e6');
          const sh = Math.round((Math.sin(t * 2) + 1) * 4);
          px(-8 + sh, 8, 3, 1, '#e3f5fd');
        }
      }
      px(-11, 5, 22, 1, body[0]);
      px(-11, 4, 22, 2, body[0]);
      px(-10, 2, 20, 2, body[1]);
      px(-11, 5, 1, 4, '#2a1438');
      px(10, 5, 1, 4, '#2a1438');
      px(-11, 3, 1, 2, '#2a1438');
      px(10, 3, 1, 2, '#2a1438');
      px(-10, 1, 20, 1, '#2a1438');
      // a paw print on the food bowl, a drop on the water one
      if (which === 'food') {
        px(-1, 4, 2, 1, '#fff2f7');
        px(-2, 5, 1, 1, '#fff2f7');
        px(1, 5, 1, 1, '#fff2f7');
      } else {
        px(0, 5, 1, 1, '#f2fbff');
        px(-1, 4, 3, 1, '#f2fbff');
      }
      // empty: a little hint it needs topping up
      if (lvl <= 0.02) {
        ctx.globalAlpha = 0.5 + 0.3 * Math.sin(t * 3);
        px(-1, 18, 2, 4, '#2a1438');
        px(-1, 12, 2, 2, '#2a1438');
        ctx.globalAlpha = 1;
      }
    }
  }

  /** Foam on the cat (after the cat is drawn). */
  drawOnCat(ctx: CanvasRenderingContext2D) {
    if (!this.bubbles.length) return;
    const box = this.h.catBox();
    const S = this.h.S;
    for (const b of this.bubbles) {
      const x = box.x + b.rx * box.w;
      const y = box.y + b.ry * box.h;
      const r = b.r * S * (b.pop > 0 ? 1 + (0.2 - b.pop) * 4 : 1);
      ctx.globalAlpha = b.pop > 0 ? b.pop * 5 : 0.95;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(Math.round(x), Math.round(y), r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#d6ecf8';
      ctx.fillRect(Math.round(x + r * 0.2), Math.round(y + r * 0.2), Math.max(1, Math.round(r * 0.5)), Math.max(1, Math.round(r * 0.4)));
      ctx.globalAlpha = 1;
    }
    if (this.shower > 0) {
      // the shower head
      const cx = box.x + box.w / 2;
      const top = box.y - 26 * S;
      ctx.fillStyle = '#2a1438';
      ctx.fillRect(Math.round(cx - 9 * S), Math.round(top), Math.round(18 * S), Math.round(5 * S));
      ctx.fillStyle = '#b9c7d8';
      ctx.fillRect(Math.round(cx - 8 * S), Math.round(top + S), Math.round(16 * S), Math.round(3 * S));
      ctx.fillStyle = '#2a1438';
      ctx.fillRect(Math.round(cx - S), Math.round(top - 12 * S), Math.round(2 * S), Math.round(12 * S));
    }
  }

  drawBits(ctx: CanvasRenderingContext2D) {
    const S = this.h.S;
    for (const b of this.bits) {
      ctx.fillStyle = b.col;
      const sz = b.kind === 'kibble' ? 2 : b.kind === 'tuft' ? 1.5 : 1.2;
      ctx.globalAlpha = b.kind === 'tuft' ? Math.min(1, b.life) : 1;
      ctx.fillRect(Math.round(b.x), Math.round(b.y), Math.ceil(sz * S), Math.ceil(sz * S));
    }
    ctx.globalAlpha = 1;
  }

  /** The tool in your hand, drawn last (over everything). */
  drawTool(ctx: CanvasRenderingContext2D, t: number) {
    const S = this.h.S;
    const now = performance.now();
    if (this.tool) {
      ctx.save();
      ctx.imageSmoothingEnabled = false;
      if (this.tool === 'wand') {
        // stick from the hand, string to the feather
        ctx.strokeStyle = '#875632';
        ctx.lineWidth = 2 * S;
        ctx.beginPath();
        ctx.moveTo(this.tx - 14 * S, this.ty + 14 * S);
        ctx.lineTo(this.tx, this.ty);
        ctx.stroke();
        ctx.strokeStyle = 'rgba(42,20,56,0.7)';
        ctx.lineWidth = Math.max(1, S * 0.6);
        ctx.beginPath();
        ctx.moveTo(this.tx, this.ty);
        ctx.quadraticCurveTo((this.tx + this.fx) / 2, (this.ty + this.fy) / 2 + 10 * S, this.fx, this.fy);
        ctx.stroke();
        drawFeather(ctx, this.fx, this.fy, Math.atan2(this.fvx, 200 * S) * 0.6 + Math.sin(t * 8) * 0.15, S);
      } else {
        const im = sprite(this.tool);
        const w = im.width * S, h = im.height * S;
        ctx.translate(this.tx, this.ty);
        let ang = 0;
        if (this.tool === 'food') ang = this.tilt * 1.6;
        if (this.tool === 'water') ang = this.tilt * 0.9;
        if (this.tool === 'sponge') ang = Math.sin(now / 90) * (this.soaping > 0 ? 0.15 : 0.03);
        if (this.tool === 'brush') ang = -0.2;
        ctx.rotate(ang);
        ctx.drawImage(im, -w / 2, -h / 2, w, h);
      }
      ctx.restore();
    }
    const U = Math.max(1, S / 2);
    let below = this.ty + 26;
    if (this.hint && now < this.hintUntil) {
      ctx.save();
      ctx.font = `600 ${Math.round(11 * U)}px Nunito, system-ui, sans-serif`;
      const tw = ctx.measureText(this.hint).width;
      const x = Math.min(this.h.W - tw - 20, Math.max(8, this.tx + 18)), y = below;
      ctx.globalAlpha = Math.min(1, (this.hintUntil - now) / 400);
      ctx.fillStyle = 'rgba(42,20,56,0.86)';
      ctx.beginPath();
      ctx.roundRect(x - 8, y - 14, tw + 16, 22, 8);
      ctx.fill();
      ctx.fillStyle = '#fff7ec';
      ctx.fillText(this.hint, x, y + 1);
      ctx.restore();
      below += 26 * U;
    }
    // always there while you hold something: how to let go of it
    if (this.tool) {
      ctx.save();
      const label = 'Right-click to put down';
      ctx.font = `700 ${Math.round(10 * U)}px Nunito, system-ui, sans-serif`;
      const tw = ctx.measureText(label).width;
      const icon = 9 * U;
      const x = Math.min(this.h.W - tw - icon - 24, Math.max(8, this.tx + 18)), y = below;
      ctx.globalAlpha = this.down ? 0.35 : 0.8;
      ctx.fillStyle = 'rgba(42,20,56,0.82)';
      ctx.beginPath();
      ctx.roundRect(x - 6, y - 12, tw + icon + 18, 19 * U, 7);
      ctx.fill();
      // a little mouse with its right button lit
      const p = Math.max(1, Math.round(U));
      const mx = Math.round(x), my = Math.round(y - 9 * U);
      ctx.fillStyle = '#fff7ec';
      ctx.fillRect(mx, my + 2 * p, 7 * p, 9 * p);
      ctx.fillRect(mx + p, my + p, 5 * p, p);
      ctx.fillRect(mx + p, my + 11 * p, 5 * p, p);
      ctx.fillStyle = '#2a1438';
      ctx.fillRect(mx + 3 * p, my + 2 * p, p, 4 * p);
      ctx.fillRect(mx + p, my + 5 * p, 5 * p, p);
      ctx.fillStyle = '#ff9fc0';
      ctx.fillRect(mx + 4 * p, my + 2 * p, 2 * p, 3 * p);
      ctx.fillStyle = '#fff7ec';
      ctx.fillText(label, x + icon + 4, y + 1);
      ctx.restore();
    }
  }
}
