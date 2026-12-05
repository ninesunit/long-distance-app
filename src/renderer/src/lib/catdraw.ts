// The cat, drawn in code.
//
// Every frame is built from simple shapes (ellipses for the body and head,
// capsules for legs, a chain of circles for the tail, triangles for ears),
// rasterised onto a pixel grid, shaded from above, outlined in one clean pass
// and then given a face. Because nothing is a fixed image, the same model
// covers every pose, growth stage (kitten to elder), body weight and coat,
// and the eyes, lids, ears, mouth and tail can move freely without pixel
// hacks. Pure: it returns RGBA pixels, so it runs in the overlay, the hub and
// in node for tests and previews.

export type Ramp = readonly [string, string, string, string, string, string]; // darkest .. highlight

export interface Coat {
  fur: Ramp;
  marks?: Ramp;
  marks2?: Ramp;
  pattern?: 'stripes' | 'tuxedo' | 'points' | 'calico';
  eyes?: string; // iris colour; undefined = dark eyes
  /** Rounder head, smaller ears, fuller cheeks (British shorthair). */
  round?: boolean;
}

export type Eyes = 'open' | 'closed' | 'happy' | 'half' | 'wide' | 'angry' | 'sad';

export interface CatOpts {
  pose: string; // stand walk sit sleep loaf jump fall carry eat groom belly stretch crouch run (+ _blink / _happy)
  coat: Coat;
  /** 0 = tiny kitten, 1 = grown up. */
  growth?: number;
  elder?: boolean;
  /** 0 = healthy, 1 = very chonky. */
  chonk?: number;
  /** Walk / run cycle position in radians. */
  phase?: number;
  /** Seconds, for the tail sway and breathing. */
  time?: number;
  eyes?: Eyes;
  /** Where it looks: -1..1 each way (pupils shift a pixel). */
  gazeX?: number;
  gazeY?: number;
  /** 0 closed .. 1 wide open (meows, talking). */
  mouth?: number;
  /** 0 up .. 1 flat (sad, scared, wet). */
  earDroop?: number;
  /** Twitch one ear: -1 back ear, 1 front ear, 0 none. */
  earTwitch?: number;
  /** Grooming: paw position 0..1 bob. */
  paw?: number;
  blush?: boolean;
  dirt?: number; // 0-100
  /** Puffed up fur (after a bath, scared). */
  puff?: number;
  /** Turn the face toward the viewer (0) or the way it walks (1). */
  faceTurn?: number;
}

export interface CatAnchor {
  /** Ear tips, back ear first. */
  ears: [number, number][];
  /** Between the eyes. */
  face: [number, number];
  /** Top of the head between the ears (hats sit here). */
  head: [number, number];
  earGap: number;
  eyeGap: number;
  eyes: { x: number; y: number }[];
  /** Lowest row of the cat (its outline), so it stands on the ground. */
  foot: number;
  w: number;
  h: number;
  /** Tight box around the drawn cat, for clicks. */
  box: { x0: number; y0: number; x1: number; y1: number };
  /** Draw this much bigger or smaller on screen (kittens; the hand-drawn cat only). */
  scale?: number;
  /** Extra width (a round, well-fed cat). */
  scaleX?: number;
  /** Drawn upside down (belly up): no outfit. */
  flipped?: boolean;
}

export interface CatImage {
  w: number;
  h: number;
  data: Uint8ClampedArray;
  anchor: CatAnchor;
}

export const INK = '#2a1438';
export const PINK = '#ecb0c5';
export const LILAC: Ramp = ['#54466c', '#7b709f', '#9184ae', '#aba1c4', '#cec5dd', '#f6f2fa'];

// ---------------------------------------------------------------------------
// shapes
// ---------------------------------------------------------------------------

type Shape =
  | { t: 'e'; cx: number; cy: number; rx: number; ry: number; rot?: number }
  | { t: 'c'; x1: number; y1: number; x2: number; y2: number; r1: number; r2: number }
  | { t: 'tri'; p: [number, number][] }
  | { t: 'chain'; p: [number, number, number][] };

type Group = 'torso' | 'haunch' | 'head' | 'ear' | 'inner' | 'leg' | 'paw' | 'tail' | 'belly';

interface Part {
  s: Shape;
  g: Group;
  far?: boolean; // the side away from us: a shade darker
  mat?: 'fur' | 'pink' | 'light';
  /** No dark line where this part overlaps the one behind it. */
  soft?: boolean;
  /** Draws a line along its edge even against its own group (thigh, paws). */
  id?: number;
}

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Is (x, y) inside, and where (nx, ny in -1..1, y up) for shading. */
function hit(s: Shape, x: number, y: number): null | [number, number] {
  switch (s.t) {
    case 'e': {
      let dx = x - s.cx;
      let dy = y - s.cy;
      if (s.rot) {
        const c = Math.cos(-s.rot), n = Math.sin(-s.rot);
        const rx = dx * c - dy * n;
        dy = dx * n + dy * c;
        dx = rx;
      }
      const nx = dx / s.rx, ny = dy / s.ry;
      return nx * nx + ny * ny <= 1 ? [nx, ny] : null;
    }
    case 'c': {
      const vx = s.x2 - s.x1, vy = s.y2 - s.y1;
      const L2 = vx * vx + vy * vy || 1e-6;
      const t = clamp(((x - s.x1) * vx + (y - s.y1) * vy) / L2, 0, 1);
      const px = s.x1 + vx * t, py = s.y1 + vy * t;
      const r = lerp(s.r1, s.r2, t);
      const dx = x - px, dy = y - py;
      return dx * dx + dy * dy <= r * r ? [dx / r, dy / r] : null;
    }
    case 'tri': {
      const [a, b, c] = s.p;
      const d = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
      const l1 = ((b[1] - c[1]) * (x - c[0]) + (c[0] - b[0]) * (y - c[1])) / d;
      const l2 = ((c[1] - a[1]) * (x - c[0]) + (a[0] - c[0]) * (y - c[1])) / d;
      const l3 = 1 - l1 - l2;
      if (l1 < 0 || l2 < 0 || l3 < 0) return null;
      const ys = [a[1], b[1], c[1]];
      const y0 = Math.min(...ys), y1 = Math.max(...ys);
      return [0, ((y - y0) / Math.max(1, y1 - y0)) * 2 - 1];
    }
    case 'chain': {
      let best: null | [number, number] = null;
      let bd = Infinity;
      for (const [cx, cy, r] of s.p) {
        const dx = x - cx, dy = y - cy;
        const d = dx * dx + dy * dy;
        if (d <= r * r && d / (r * r) < bd) {
          bd = d / (r * r);
          best = [dx / r, dy / r];
        }
      }
      return best;
    }
  }
}

function bezier(p0: number[], p1: number[], p2: number[], t: number): [number, number] {
  const u = 1 - t;
  return [u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0], u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1]];
}

function rot(p: number[], o: number[], a: number): [number, number] {
  const c = Math.cos(a), s = Math.sin(a);
  const dx = p[0] - o[0], dy = p[1] - o[1];
  return [o[0] + dx * c - dy * s, o[1] + dx * s + dy * c];
}

// ---------------------------------------------------------------------------
// the rig: proportions for a growth stage, then one builder per pose
// ---------------------------------------------------------------------------

interface Dims {
  s: number;
  bodyRx: number;
  bodyRy: number;
  headR: number;
  L: number;
  legR: number;
  tailR: number;
  earLen: number;
  eyeW: number;
  eyeH: number;
  eyeGap: number;
  kitten: number; // 1 = tiny kitten, 0 = grown
}

function dims(o: CatOpts): Dims {
  const g = clamp(o.growth ?? 1, 0, 1);
  const c = clamp(o.chonk ?? 0, 0, 1);
  const s = 0.62 + 0.38 * g;
  const kit = 1 - g;
  const headK = lerp(1.22, 1, g) * (o.coat.round ? 1.05 : 1);
  const puff = 1 + 0.06 * (o.puff ?? 0);
  return {
    s,
    bodyRx: 19.5 * s * (1 + 0.24 * c) * puff,
    bodyRy: 12 * s * (1 + 0.14 * c) * puff,
    headR: 12.6 * s * headK * puff,
    L: Math.max(3, 8 * s * lerp(0.62, 1, g) * (1 - 0.3 * c)),
    legR: 3.3 * s * (1 + 0.18 * c),
    tailR: 3 * s * lerp(0.7, 1, g) * puff,
    earLen: 8.6 * s * lerp(1.12, 1, g) * (o.coat.round ? 0.82 : 1),
    eyeW: kit > 0.45 ? 4 : 3,
    eyeH: kit > 0.45 ? 5 : 4,
    eyeGap: (11 + 1.5 * kit) * s * headK,
    kitten: kit,
  };
}

interface Rig {
  parts: Part[];
  head: { cx: number; cy: number; r: number; turn: number; tilt: number; closed?: boolean };
  ears: [number, number][];
}

function headParts(d: Dims, o: CatOpts, cx: number, cy: number, turn: number, earScale = 1, tilt = 0): { parts: Part[]; ears: [number, number][] } {
  const r = d.headR;
  const round = o.coat.round;
  const parts: Part[] = [];
  // fluffy cheeks give the soft wide face
  const cheekY = cy - r * 0.42;
  parts.push({ s: { t: 'e', cx: cx - r * 0.55 + turn * r * 0.08, cy: cheekY, rx: r * (round ? 0.6 : 0.5), ry: r * 0.42 }, g: 'head' });
  parts.push({ s: { t: 'e', cx: cx + r * 0.62 + turn * r * 0.08, cy: cheekY, rx: r * (round ? 0.6 : 0.5), ry: r * 0.42 }, g: 'head' });
  parts.push({ s: { t: 'e', cx, cy, rx: r * (round ? 1.14 : 1.08), ry: r * 0.94, rot: tilt }, g: 'head' });
  // ears
  const droop = clamp(o.earDroop ?? 0, 0, 1);
  const ears: [number, number][] = [];
  const angles = [2.08 - turn * 0.1, 1.02 - turn * 0.1];
  angles.forEach((a0, i) => {
    let a = a0 + tilt;
    const out = i === 0 ? 1 : -1; // back ear leans left, front ear right
    a += out * droop * 0.75;
    if ((o.earTwitch ?? 0) === (i === 0 ? -1 : 1)) a += out * 0.28;
    const half = 0.4;
    const br = r * 0.9;
    const b1: [number, number] = [cx + Math.cos(a - half) * br, cy + Math.sin(a - half) * br];
    const b2: [number, number] = [cx + Math.cos(a + half) * br, cy + Math.sin(a + half) * br];
    const len = (r + d.earLen * earScale * (1 - 0.35 * droop)) * 1;
    const ta = a + out * 0.12;
    const tip: [number, number] = [cx + Math.cos(ta) * len, cy + Math.sin(ta) * len];
    parts.push({ s: { t: 'tri', p: [b1, b2, tip] }, g: 'ear', far: i === 0 && turn > 0.5 });
    const k = 0.3;
    const ib1: [number, number] = [lerp(b1[0], tip[0], k * 0.6) + (b2[0] - b1[0]) * 0.18, lerp(b1[1], tip[1], k * 0.6) + (b2[1] - b1[1]) * 0.18];
    const ib2: [number, number] = [lerp(b2[0], tip[0], k * 0.6) - (b2[0] - b1[0]) * 0.18, lerp(b2[1], tip[1], k * 0.6) - (b2[1] - b1[1]) * 0.18];
    const it: [number, number] = [lerp(tip[0], (b1[0] + b2[0]) / 2, 0.3), lerp(tip[1], (b1[1] + b2[1]) / 2, 0.3)];
    parts.push({ s: { t: 'tri', p: [ib1, ib2, it] }, g: 'inner', mat: 'pink', soft: true });
    ears.push(tip);
  });
  return { parts, ears };
}

function legParts(d: Dims, hx: number, hy: number, fx: number, fy: number, far: boolean, paw = true): Part[] {
  const r = d.legR * (far ? 0.92 : 1);
  const out: Part[] = [{ s: { t: 'c', x1: hx, y1: hy, x2: fx, y2: fy + r * 0.7, r1: r * 1.15, r2: r }, g: 'leg', far }];
  if (paw) out.push({ s: { t: 'e', cx: fx + r * 0.35, cy: fy + r * 0.72, rx: r * 1.22, ry: r * 0.78 }, g: 'leg', far, soft: true });
  return out;
}

function tailParts(d: Dims, p0: number[], p1: number[], p2: number[], sway: number, r0 = 1, r1 = 0.85, p3?: number[]): Part {
  const c1 = rot(p1, p0, sway * 0.6);
  const c2 = rot(p2, p0, sway);
  const c3 = p3 ? rot(p3, p0, sway * 1.2) : null;
  const n = 22;
  const pts: [number, number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    let x: number, y: number;
    if (c3) {
      const u = 1 - t;
      x = u * u * u * p0[0] + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t * t * t * c3[0];
      y = u * u * u * p0[1] + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t * t * t * c3[1];
    } else [x, y] = bezier(p0, c1, c2, t);
    // fluffy: a touch thicker in the middle, rounded tip
    const fat = 1 + 0.12 * Math.sin(t * Math.PI);
    pts.push([x, y, d.tailR * lerp(r0, r1, t) * fat]);
  }
  return { s: { t: 'chain', p: pts }, g: 'tail' };
}

function buildRig(o: CatOpts, d: Dims): Rig {
  const base = o.pose.split('_')[0].replace(/[0-9]+$/, '');
  const t = o.time ?? 0;
  const s = d.s;
  const kit = d.kitten;
  const sway = Math.sin(t * 1.7) * 0.1 + Math.sin(t * 0.63) * 0.05;
  const { bodyRx: rx, bodyRy: ry, L, headR: hr } = d;
  const parts: Part[] = [];
  let head = { cx: 0, cy: 0, r: hr, turn: 1, tilt: 0, closed: false };
  let ears: [number, number][] = [];
  const addHead = (cx: number, cy: number, turn = 1, earScale = 1, tilt = 0) => {
    const h = headParts(d, o, cx, cy, turn, earScale, tilt);
    parts.push(...h.parts);
    ears = h.ears;
    head = { cx, cy, r: hr, turn, tilt, closed: false };
  };

  switch (base) {
    case 'sit':
    case 'groom': {
      const hy = ry * 0.92;
      parts.push(tailParts(d, [-rx * 0.72, 4.5 * s], [-rx * 0.15, -2.2 * s], [rx * 0.62, 2.4 * s], sway * 0.25, 1, 0.8));
      const tail = parts.pop()!;
      parts.push({ s: { t: 'e', cx: -3 * s, cy: hy, rx: rx * 0.74, ry: ry * 0.98 }, g: 'torso' });
      parts.push(...legParts(d, 2 * s, ry * 1.5, 2.2 * s, 0, true));
      parts.push({ s: { t: 'e', cx: -rx * 0.42, cy: 2.4 * s, rx: 6.2 * s, ry: 2.6 * s }, g: 'paw' });
      parts.push({ s: { t: 'e', cx: 4.5 * s, cy: ry * 1.58, rx: rx * 0.5, ry: ry * 1.16 }, g: 'torso' });
      const groomPaw = base === 'groom';
      const hcy = ry * 1.58 + ry * 1.1 + hr * 0.12 + kit * 2 * s;
      const hcx = 5 * s;
      if (!groomPaw) parts.push(...legParts(d, 7.5 * s, ry * 1.35, 7.8 * s, 0, false));
      else parts.push(...legParts(d, 7.5 * s, ry * 1.6, 7.8 * s, 0, true));
      parts.push(tail);
      addHead(hcx, hcy, 0.9, 1, groomPaw ? -0.12 : 0);
      if (groomPaw) {
        const bob = Math.sin(t * 9) * 1.4 * s;
        const px = hcx + hr * 0.45, py = hcy - hr * 0.62 + bob + (o.paw ?? 0);
        parts.push(...legParts(d, 7 * s, ry * 1.7, px, py - d.legR * 0.7, false));
        head.closed = true;
      }
      break;
    }
    case 'loaf':
    case 'sleep': {
      const sleep = base === 'sleep';
      const breath = Math.sin(t * (sleep ? 1.3 : 2.2)) * 0.35 * s;
      const by = ry * 0.86;
      if (!sleep) parts.push(tailParts(d, [-rx * 0.98, 3.5 * s], [-rx * 0.2, -1.6 * s], [rx * 0.5, 2.2 * s], sway * 0.15, 1, 0.85));
      const tail = parts.length ? parts.pop()! : null;
      parts.push({ s: { t: 'e', cx: -1 * s, cy: by, rx: rx * 1.04, ry: ry * 0.96 + breath }, g: 'torso' });
      if (sleep) {
        parts.push(tailParts(d, [-rx * 1.0, 4 * s], [-rx * 0.05, -2.5 * s], [rx * 0.95, 3.2 * s], 0, 1, 0.9));
        addHead(rx * 0.6, by + hr * 0.22, 0.6, 0.75, -0.18);
        head.closed = true;
      } else {
        parts.push({ s: { t: 'e', cx: rx * 0.72, cy: 1.7 * s, rx: 3.6 * s, ry: 2.1 * s }, g: 'paw' });
        if (tail) parts.push(tail);
        addHead(rx * 0.74, by + ry * 0.55 + hr * 0.45, 1);
      }
      break;
    }
    case 'jump':
    case 'fall': {
      const fall = base === 'fall';
      const cy = 18 * s;
      const tilt = fall ? 0 : 0.12;
      parts.push(tailParts(d, [-rx * 0.95, cy + 2 * s], [-rx * 1.45, cy + (fall ? 10 : 6) * s], [-rx * 1.85, cy + (fall ? 16 : 12) * s], sway * 0.5));
      if (fall) {
        parts.push(...legParts(d, rx * 0.5, cy - 2 * s, rx * 0.85, cy - 12 * s, true));
        parts.push(...legParts(d, -rx * 0.5, cy - 2 * s, -rx * 0.9, cy - 12 * s, true));
      } else {
        parts.push(...legParts(d, rx * 0.5, cy - 3 * s, rx * 1.18, cy - 10 * s, true));
        parts.push(...legParts(d, -rx * 0.55, cy - 3 * s, -rx * 1.3, cy - 8 * s, true));
      }
      parts.push({ s: { t: 'e', cx: 0, cy, rx: rx * 1.08, ry: ry * 0.86, rot: tilt }, g: 'torso' });
      if (fall) {
        parts.push(...legParts(d, rx * 0.62, cy - 2 * s, rx * 1.0, cy - 13 * s, false));
        parts.push(...legParts(d, -rx * 0.4, cy - 2 * s, -rx * 0.75, cy - 13 * s, false));
      } else {
        parts.push(...legParts(d, rx * 0.62, cy - 3 * s, rx * 1.32, cy - 8 * s, false));
        parts.push(...legParts(d, -rx * 0.42, cy - 3 * s, -rx * 1.15, cy - 6 * s, false));
      }
      addHead(rx * 0.92, cy + ry * 0.55 + hr * 0.3, 1, 1, fall ? 0 : 0.08);
      break;
    }
    case 'carry': {
      // held up by the middle, legs dangling, looking at you
      const cy = 25 * s;
      parts.push(tailParts(d, [0, cy - ry * 1.15], [4 * s, cy - ry * 1.9], [9 * s, cy - ry * 1.75], sway * 0.6));
      parts.push(...legParts(d, -5.5 * s, cy - ry * 0.6, -6 * s, 0, true));
      parts.push(...legParts(d, 5.5 * s, cy - ry * 0.6, 6 * s, 0, true));
      parts.push({ s: { t: 'e', cx: 0, cy, rx: ry * 0.98, ry: rx * 0.82 }, g: 'torso' });
      parts.push(...legParts(d, -5 * s, cy + ry * 0.75, -6.5 * s, cy - ry * 0.25, false));
      parts.push(...legParts(d, 5 * s, cy + ry * 0.75, 6.5 * s, cy - ry * 0.25, false));
      addHead(0, cy + rx * 0.82 + hr * 0.42, 0);
      break;
    }
    case 'belly': {
      const by = ry * 0.85;
      parts.push(tailParts(d, [-rx * 0.95, 3 * s], [-rx * 1.45, 0.6 * s], [-rx * 1.85, 3.4 * s], sway * 0.5));
      parts.push({ s: { t: 'e', cx: 0, cy: by, rx: rx, ry: ry * 0.86 }, g: 'torso' });
      parts.push({ s: { t: 'e', cx: 1 * s, cy: by + ry * 0.4, rx: rx * 0.66, ry: ry * 0.42 }, g: 'belly', mat: 'light', soft: true });
      const wig = Math.sin(t * 5) * 1.2 * s;
      parts.push(...legParts(d, rx * 0.32, by + ry * 0.5, rx * 0.42 - wig, by + ry * 1.75, true));
      parts.push(...legParts(d, -rx * 0.55, by + ry * 0.5, -rx * 0.72 + wig, by + ry * 1.7, true));
      parts.push(...legParts(d, rx * 0.55, by + ry * 0.45, rx * 0.8 + wig, by + ry * 1.85, false));
      parts.push(...legParts(d, -rx * 0.3, by + ry * 0.45, -rx * 0.42 - wig, by + ry * 1.8, false));
      addHead(rx * 1.02, by + hr * 0.2, 0.3, 1, 0.25);
      break;
    }
    case 'stretch': {
      const cy = L + ry - 1 * s;
      parts.push(tailParts(d, [-rx * 0.9, cy + ry * 0.6], [-rx * 1.1, cy + ry * 1.8], [-rx * 0.8, cy + ry * 2.7], sway));
      parts.push(...legParts(d, -rx * 0.62, cy, -rx * 0.62, 0, true));
      parts.push(...legParts(d, rx * 0.45, cy - ry * 0.9, rx * 1.15, 0, true));
      parts.push({ s: { t: 'e', cx: -1 * s, cy: cy - ry * 0.35, rx: rx * 1.08, ry: ry * 0.8, rot: -0.3 }, g: 'torso' });
      parts.push(...legParts(d, -rx * 0.45, cy, -rx * 0.45, 0, false));
      parts.push(...legParts(d, rx * 0.55, cy - ry * 1.0, rx * 1.3, 0, false));
      addHead(rx * 0.98, cy - ry * 0.55 + hr * 0.2, 1, 1, -0.15);
      head.closed = true;
      break;
    }
    default: {
      // stand / walk / run / eat / crouch
      const run = base === 'run';
      const walk = base === 'walk' || run;
      const crouch = base === 'crouch';
      const eat = base === 'eat';
      let p = o.phase ?? 0;
      if (base === 'walk' && o.phase == null) p = (parseInt(o.pose.replace(/\D/g, '') || '0', 10) * Math.PI) / 2;
      const legL = crouch ? L * 0.45 : L;
      const bob = walk ? Math.abs(Math.cos(p)) * (run ? 1.4 : 0.6) * s : 0;
      const breath = !walk ? Math.sin(t * 2.4) * 0.3 * s : 0;
      const cy = legL + ry - 3 * s + bob;
      const R = run ? 1.08 : 1;
      const tilt = crouch ? -0.06 : run ? -0.03 : 0;
      // tail: up and curled at the tip; kittens hold a short tail straight up
      const tb = [-rx * 0.93, cy + ry * 0.25];
      if (crouch || run) parts.push(tailParts(d, tb, [-rx * 1.5, cy + ry * 0.4], [-rx * 2.0, cy + ry * (crouch ? 0.2 : 0.9)], sway * 0.4 + (crouch ? Math.sin(t * 9) * 0.06 : 0)));
      else {
        const k = lerp(1, 0.62, kit);
        // up, then a little hook forward at the tip
        parts.push(tailParts(d, tb, [tb[0] - rx * 0.75 * k, tb[1] + ry * 0.9 * k], [tb[0] - rx * 0.55 * k, tb[1] + ry * 2.5 * k], sway, 1, 0.9, [tb[0] + rx * (0.05 - 0.25 * kit) * k, tb[1] + ry * 2.35 * k]));
      }
      const stride = (run ? 7 : 4.6) * s;
      const lift = (run ? 4 : 2.6) * s;
      const foot = (x: number, off: number): [number, number] => {
        if (!walk) return [x, 0];
        const a = p + off;
        return [x + stride * Math.sin(a), Math.max(0, Math.cos(a)) * lift];
      };
      const hipY = cy - ry * 0.6;
      const ffx = rx * 0.48, fbx = -rx * 0.62, nfx = rx * 0.64, nbx = -rx * 0.44;
      let f = foot(ffx, Math.PI);
      parts.push(...legParts(d, ffx, hipY, f[0], f[1], true));
      f = foot(fbx, 0);
      parts.push(...legParts(d, fbx, hipY, f[0], f[1], true));
      parts.push({ s: { t: 'e', cx: 0, cy, rx: rx * R, ry: ry * (2 - R) + breath, rot: tilt }, g: 'torso' });
      parts.push({ s: { t: 'e', cx: rx * 0.6, cy: cy + ry * 0.05, rx: rx * 0.44, ry: ry * 0.86, rot: tilt }, g: 'torso' });
      parts.push({ s: { t: 'e', cx: -rx * 0.55, cy: cy - ry * 0.12, rx: rx * 0.42, ry: ry * 0.78 }, g: 'haunch', soft: kit > 0.5 });
      f = foot(nbx, Math.PI);
      parts.push(...legParts(d, nbx, hipY, f[0], f[1], false));
      f = foot(nfx, 0);
      parts.push(...legParts(d, nfx, hipY, f[0], f[1], false));
      if (eat) {
        addHead(rx * 1.0 + 1.5 * s, cy - ry * 0.05 + hr * 0.1, 1, 1, -0.2);
        head.closed = true;
      } else addHead(rx * 0.76, cy + ry * 0.62 + hr * 0.4 - (crouch ? hr * 0.2 : 0) + kit * 1.5 * s, run ? 1 : 0.85, run ? 0.85 : 1);
    }
  }
  return { parts, head, ears };
}

// ---------------------------------------------------------------------------
// colour helpers
// ---------------------------------------------------------------------------

const rgbCache = new Map<string, [number, number, number]>();
function rgb(h: string): [number, number, number] {
  let c = rgbCache.get(h);
  if (!c) rgbCache.set(h, (c = [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]));
  return c;
}
function mix(a: [number, number, number], b: [number, number, number], k: number): [number, number, number] {
  return [Math.round(a[0] + (b[0] - a[0]) * k), Math.round(a[1] + (b[1] - a[1]) * k), Math.round(a[2] + (b[2] - a[2]) * k)];
}
function hash(x: number, y: number): number {
  let h = (x * 374761393 + y * 668265263) | 0;
  h = (h ^ (h >>> 13)) * 1274126177;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
function vnoise(x: number, y: number): number {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
  return lerp(lerp(a, b, u), lerp(c, d, u), v);
}

// ---------------------------------------------------------------------------
// render
// ---------------------------------------------------------------------------

/** Canvas size for a growth stage (fixed per stage so frames never jitter). */
export function canvasSize(growth = 1, chonk = 0): { w: number; h: number } {
  const s = 0.62 + 0.38 * clamp(growth, 0, 1);
  const c = 1 + 0.2 * clamp(chonk, 0, 1);
  const w = Math.ceil((92 * s * c) / 2) * 2;
  const h = Math.ceil(68 * s);
  return { w, h };
}

export function renderCat(o: CatOpts): CatImage {
  const d = dims(o);
  const { w: W, h: H } = canvasSize(o.growth, o.chonk);
  const ox = W / 2;
  const gRow = H - 2; // lowest fur row
  const rig = buildRig(o, d);
  const parts = rig.parts;
  const N = W * H;
  const pid = new Int16Array(N).fill(-1);
  const pnx = new Float32Array(N);
  const pny = new Float32Array(N);

  // rasterise back to front
  for (let i = 0; i < parts.length; i++) {
    const s = parts[i].s;
    // rough bounds to skip most pixels
    let x0 = 0, x1 = W - 1, y0 = 0, y1 = H - 1;
    const bb = bounds(s);
    if (bb) {
      x0 = Math.max(0, Math.floor(bb[0] + ox) - 1);
      x1 = Math.min(W - 1, Math.ceil(bb[2] + ox) + 1);
      y0 = Math.max(0, Math.floor(gRow - bb[3]) - 1);
      y1 = Math.min(H - 1, Math.ceil(gRow - bb[1]) + 1);
    }
    for (let row = y0; row <= y1; row++) {
      const wy = gRow - row + 0.5;
      if (wy < 0) continue;
      for (let col = x0; col <= x1; col++) {
        const r = hit(s, col + 0.5 - ox, wy);
        if (!r) continue;
        const k = row * W + col;
        pid[k] = i;
        pnx[k] = r[0];
        pny[k] = r[1];
      }
    }
  }

  // tidy: lone pixels and one-pixel spurs make the outline noisy
  for (let pass = 0; pass < 2; pass++) {
    for (let row = 0; row < H; row++)
      for (let col = 0; col < W; col++) {
        const k = row * W + col;
        if (pid[k] < 0) continue;
        let n = 0;
        if (col > 0 && pid[k - 1] >= 0) n++;
        if (col < W - 1 && pid[k + 1] >= 0) n++;
        if (row > 0 && pid[k - W] >= 0) n++;
        if (row < H - 1 && pid[k + W] >= 0) n++;
        if (n <= 1) pid[k] = -1;
      }
  }

  const coat = o.coat;
  const fur = coat.fur.map(rgb);
  const marks = coat.marks?.map(rgb);
  const marks2 = coat.marks2?.map(rgb);
  const ink = rgb(INK);
  const pink = rgb(PINK);
  const out = new Uint8ClampedArray(N * 4);
  const set = (k: number, c: readonly number[], a = 255) => {
    out[k * 4] = c[0];
    out[k * 4 + 1] = c[1];
    out[k * 4 + 2] = c[2];
    out[k * 4 + 3] = a;
  };

  const hc = rig.head;
  const faceX = hc.cx + hc.r * 0.2 * hc.turn;
  const faceY = hc.cy - hc.r * 0.12;
  const groupOf = (k: number) => (pid[k] < 0 ? null : parts[pid[k]].g);
  const merges = (a: Group, b: Group) => a === b || (a === 'inner' && b === 'ear') || (a === 'ear' && b === 'head') || (a === 'head' && b === 'ear') || (a === 'belly' && b === 'torso');

  for (let row = 0; row < H; row++) {
    for (let col = 0; col < W; col++) {
      const k = row * W + col;
      const i = pid[k];
      if (i < 0) continue;
      const part = parts[i];
      const nx = pnx[k], ny = pny[k];
      const wx = col + 0.5 - ox, wy = gRow - row + 0.5;
      if (part.mat === 'pink') {
        set(k, ny > 0.2 ? pink : mix(pink, rgb('#c98aa4'), 0.45));
        continue;
      }
      // light from above and a little in front
      const light = ny * 0.62 + nx * 0.18;
      let tone = 4;
      if (light < -0.38) tone = 3;
      if (light < -0.82 && (part.g === 'torso' || part.g === 'tail')) tone = 2;
      if (ny > 0.8 && (part.g === 'torso' || part.g === 'head' || part.g === 'haunch')) tone = 5;
      if (part.mat === 'light') tone = Math.max(tone, 5);
      if (part.far) tone = Math.max(1, tone - 1);
      // a soft dark line where this part sits in front of another
      if (!part.soft) {
        const nb = [k - 1, k + 1, k - W, k + W];
        for (const q of nb) {
          if (q < 0 || q >= N) continue;
          const j = pid[q];
          if (j < 0 || j >= i) continue;
          const g2 = parts[j].g;
          if (merges(part.g, g2)) continue;
          tone = Math.min(tone, part.far ? 1 : 2);
          break;
        }
      }
      // coat pattern
      let ramp = fur;
      const fdx = wx - faceX, fdy = wy - faceY;
      const onFace = part.g === 'head';
      switch (coat.pattern) {
        case 'stripes': {
          if (part.g === 'torso' || part.g === 'haunch') {
            if (ny > -0.35 && ((wx * 0.21 + ny * 0.9 + 10) % 1) < 0.24) tone = Math.max(1, tone - 2);
          } else if (part.g === 'tail') {
            if (((wx * 0.3 + wy * 0.3 + 10) % 1) < 0.3) tone = Math.max(1, tone - 2);
          } else if (part.g === 'leg') {
            if (wy > 2 && ((wy * 0.4) % 1) < 0.28) tone = Math.max(1, tone - 1);
          } else if (onFace && fdy > hc.r * 0.32 && Math.abs(fdx) < hc.r * 0.42 && (Math.round(fdx / 2.6) % 2 === 0) && fdy < hc.r * 0.8) {
            tone = Math.max(1, tone - 2); // the M on the forehead
          }
          break;
        }
        case 'tuxedo': {
          const chest = part.g === 'torso' && (wx > hc.cx - hc.r * 0.6 || ny < -0.55);
          const mx = fdx / (hc.r * 0.5), my = (fdy + hc.r * 0.32) / (hc.r * 0.36);
          const muzzle = onFace && (mx * mx + my * my < 1 || (Math.abs(fdx) < hc.r * 0.18 && fdy < hc.r * 0.25 && fdy > -hc.r * 0.1));
          const paws = part.g === 'leg' && wy < d.L * 0.55;
          if (chest || muzzle || paws || part.g === 'paw') ramp = marks!;
          break;
        }
        case 'points': {
          const mask = onFace && Math.hypot(fdx * 0.9, fdy) < hc.r * 0.62;
          if (mask || part.g === 'ear' || (part.g === 'leg' && wy < d.L + 3) || part.g === 'paw' || part.g === 'tail') ramp = marks!;
          break;
        }
        case 'calico': {
          const v = vnoise(wx * 0.11 + 3.1, wy * 0.11 + 7.3);
          const nearFace = onFace && Math.hypot(fdx, fdy) < hc.r * 0.55;
          if (v < 0.36 && !nearFace) ramp = marks!;
          else if (v > 0.66 && !nearFace && part.g !== 'leg') ramp = marks2!;
          break;
        }
      }
      // elder: a frosted muzzle
      if (o.elder && onFace && Math.hypot(fdx, fdy + hc.r * 0.15) < hc.r * 0.45) tone = Math.min(5, tone + 1);
      let c = ramp[clamp(tone, 0, 5)];
      if (o.elder && onFace && Math.hypot(fdx, fdy + hc.r * 0.15) < hc.r * 0.45) c = mix(c, [236, 232, 240], 0.35);
      // dust in the fur
      const dirt = o.dirt ?? 0;
      if (dirt >= 30 && hash(col * 7 + 1, row * 13 + 5) < (dirt - 25) / 260) c = mix(c, [120, 98, 82], 0.55);
      set(k, c);
    }
  }

  // one clean outline around the whole cat
  const fill = new Uint8Array(N);
  for (let k = 0; k < N; k++) fill[k] = pid[k] >= 0 ? 1 : 0;
  for (let row = 0; row < H; row++)
    for (let col = 0; col < W; col++) {
      const k = row * W + col;
      if (fill[k]) continue;
      if ((col > 0 && fill[k - 1]) || (col < W - 1 && fill[k + 1]) || (row > 0 && fill[k - W]) || (row < H - 1 && fill[k + W])) set(k, ink);
    }

  // ---- the face ----
  const px = (x: number, y: number, c: readonly number[]) => {
    const col = Math.round(x + ox - 0.5), row = Math.round(gRow - y + 0.5 - 1);
    if (col < 0 || col >= W || row < 0 || row >= H) return;
    set(row * W + col, c);
  };
  const furAt = (x: number, y: number) => {
    const col = Math.round(x + ox - 0.5), row = Math.round(gRow - y + 0.5 - 1);
    const k = row * W + col;
    return [out[k * 4], out[k * 4 + 1], out[k * 4 + 2]] as [number, number, number];
  };
  const eyeOpen: Eyes = rig.head.closed ? 'closed' : o.pose.endsWith('_blink') ? 'closed' : o.pose.endsWith('_happy') ? 'happy' : o.eyes ?? 'open';
  const turn = hc.turn;
  const gap = d.eyeGap * (0.85 + 0.15 * (1 - Math.abs(turn - 0.5)));
  const eyeY = faceY + hc.r * 0.06 + Math.sin(hc.tilt) * 2;
  const eyeXs = [faceX - gap / 2, faceX + gap / 2];
  const ew = d.eyeW, eh = d.eyeH;
  const gx = Math.round(clamp(o.gazeX ?? 0, -1, 1));
  const gy = Math.round(clamp(o.gazeY ?? 0, -1, 1));
  const iris = coat.eyes ? rgb(coat.eyes) : null;
  const white: [number, number, number] = [255, 255, 255];
  const eyesOut: { x: number; y: number }[] = [];
  for (const ex of eyeXs) {
    const x0 = Math.round(ex - ew / 2);
    const yTop = Math.round(eyeY + eh / 2);
    eyesOut.push({ x: x0 + ew / 2 + ox, y: gRow - yTop + eh / 2 });
    if (eyeOpen === 'closed' || eyeOpen === 'happy') {
      // a soft curve: ‿ closed, ^ happy
      const mid = Math.floor(ew / 2);
      for (let i = 0; i < ew; i++) {
        const edge = i === 0 || i === ew - 1;
        const y = yTop - eh + 2 + (eyeOpen === 'happy' ? (edge ? 0 : 1) : edge ? 1 : 0);
        px(x0 + i, y, ink);
      }
      void mid;
      continue;
    }
    let top = yTop, h = eh;
    if (eyeOpen === 'half') {
      top = yTop - Math.ceil(eh / 2);
      h = eh - Math.ceil(eh / 2);
    }
    if (eyeOpen === 'wide') {
      top += 1;
      h += 1;
    }
    const sx = gx, sy = eyeOpen === 'half' ? 0 : gy;
    for (let j = 0; j < h; j++)
      for (let i = 0; i < ew; i++) {
        const corner = (j === 0 || j === h - 1) && (i === 0 || i === ew - 1) && ew > 3;
        if (corner) continue;
        let c: readonly number[] = ink;
        if (iris && j >= Math.floor(h / 2) && (i === 0 || i === ew - 1) && h > 2) c = iris;
        px(x0 + i + sx, top - j + sy, c);
      }
    if (eyeOpen === 'half') for (let i = 0; i < ew; i++) px(x0 + i, top + 1, ink); // the heavy lid
    else {
      // glint toward the light, top corner
      const gl = gx >= 0 ? x0 + 1 + sx : x0 + ew - 2 + sx;
      px(gl, top - 1 + sy, white);
      if (ew >= 4) px(gl + (gx >= 0 ? 1 : -1), top - 1 + sy, white);
    }
    if (eyeOpen === 'angry') for (let i = 0; i < ew; i++) px(x0 + i, top + 2 - (ex < faceX ? (ew - 1 - i) : i) * 0.5, ink);
    if (eyeOpen === 'sad') for (let i = 0; i < ew; i++) px(x0 + i, top + 2 - (ex < faceX ? i : ew - 1 - i) * 0.5, ink);
  }

  // nose and mouth
  const nx0 = Math.round(faceX);
  const ny0 = Math.round(eyeY - eh / 2 - 1.5);
  px(nx0 - 1, ny0, pink);
  px(nx0, ny0, pink);
  const m = clamp(o.mouth ?? 0, 0, 1);
  if (!rig.head.closed || o.pose.startsWith('groom') === false) {
    if (m > 0.15) {
      const mh = 1 + Math.round(m * 2.5);
      const mw = m > 0.6 ? 3 : 2;
      for (let j = 0; j < mh; j++)
        for (let i = 0; i < mw; i++) px(nx0 - 1 + i - (mw > 2 ? 0 : 0), ny0 - 1 - j, j === mh - 1 && mh > 1 ? pink : ink);
    } else {
      // the little w
      px(nx0 - 2, ny0 - 1, ink);
      px(nx0 - 1, ny0 - 2, ink);
      px(nx0, ny0 - 2, ink);
      px(nx0 + 1, ny0 - 1, ink);
    }
  }
  if (o.pose.startsWith('groom') && Math.sin((o.time ?? 0) * 9) < 0) px(nx0, ny0 - 2, rgb('#e8879f'));

  // whiskers: soft dark strokes on the cheeks
  const wcol = o.elder ? mix(ink, white, 0.6) : mix(ink, fur[3], 0.35);
  for (const side of [-1, 1]) {
    const bx = faceX + side * (gap / 2 + ew / 2 + 1.5);
    for (const [dy, len] of [[-1, 3], [-3, 3]] as const) {
      for (let i = 0; i < len; i++) {
        const x = bx + side * i;
        const y = ny0 + dy + 1 + (dy === -3 ? -(i * 0.34) : i * 0.2);
        const col = Math.round(x + ox - 0.5), row = Math.round(gRow - y + 0.5 - 1);
        if (col < 0 || col >= W || row < 0 || row >= H) continue;
        const k = row * W + col;
        if (out[k * 4 + 3] === 0) continue;
        set(k, wcol);
      }
    }
  }
  // rosy cheeks
  if (o.blush || d.kitten > 0.3 || eyeOpen === 'happy') {
    for (const ex of eyeXs) {
      const side = ex < faceX ? -1 : 1;
      for (let i = 0; i < 2; i++) {
        const x = ex + side * 1.5 + i - 0.5;
        const y = eyeY - eh / 2 - 1;
        px(x, y, mix(furAt(x, y), pink, 0.55));
      }
    }
  }

  // anchors
  let bx0 = W, by0 = H, bx1 = 0, by1 = 0;
  for (let row = 0; row < H; row++)
    for (let col = 0; col < W; col++)
      if (out[(row * W + col) * 4 + 3]) {
        if (col < bx0) bx0 = col;
        if (col > bx1) bx1 = col;
        if (row < by0) by0 = row;
        if (row > by1) by1 = row;
      }
  const toCanvas = (p: [number, number]): [number, number] => [p[0] + ox, gRow - p[1] + 1];
  const earsC = rig.ears.map(toCanvas);
  const eg = earsC.length === 2 ? Math.abs(earsC[1][0] - earsC[0][0]) : 15;
  const headTop = earsC.length === 2 ? Math.min(earsC[0][1], earsC[1][1]) : gRow - (hc.cy + hc.r);
  const anchor: CatAnchor = {
    ears: earsC,
    face: toCanvas([faceX, eyeY]),
    head: [earsC.length === 2 ? (earsC[0][0] + earsC[1][0]) / 2 : hc.cx + ox, headTop],
    earGap: Math.round(eg),
    eyeGap: gap,
    eyes: eyesOut,
    foot: H - 1,
    w: W,
    h: H,
    box: { x0: bx0, y0: by0, x1: bx1 + 1, y1: by1 + 1 },
  };
  return { w: W, h: H, data: out, anchor };
}

function bounds(s: Shape): [number, number, number, number] | null {
  switch (s.t) {
    case 'e': {
      const r = Math.max(s.rx, s.ry);
      return [s.cx - r, s.cy - r, s.cx + r, s.cy + r];
    }
    case 'c': {
      const r = Math.max(s.r1, s.r2);
      return [Math.min(s.x1, s.x2) - r, Math.min(s.y1, s.y2) - r, Math.max(s.x1, s.x2) + r, Math.max(s.y1, s.y2) + r];
    }
    case 'tri':
      return [Math.min(...s.p.map((p) => p[0])), Math.min(...s.p.map((p) => p[1])), Math.max(...s.p.map((p) => p[0])), Math.max(...s.p.map((p) => p[1]))];
    case 'chain':
      return [
        Math.min(...s.p.map((p) => p[0] - p[2])),
        Math.min(...s.p.map((p) => p[1] - p[2])),
        Math.max(...s.p.map((p) => p[0] + p[2])),
        Math.max(...s.p.map((p) => p[1] + p[2])),
      ];
  }
}
