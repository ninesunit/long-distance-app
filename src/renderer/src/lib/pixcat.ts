// The hand-drawn cat: the original pixel-art poses (assets/sprites/cat), with
// the life added in code on top. Each pose is recoloured per coat once and its
// eyes are lifted out, so both eyes are drawn fresh every frame from the
// pose's own eye pixels: they always move together, blink, squint and glare,
// and no fur pixel around them is ever touched.

import anchorsJson from '../../../../assets/sprites/cat/anchors.json';
import { breedById, type Breed } from './coat';
import type { CatAnchor, CatOpts } from './catdraw';

interface RawEye {
  x: number;
  y: number;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}
interface RawAnchor {
  eyes: RawEye[];
  ears: [number, number][];
  face: [number, number];
  head: [number, number];
  earGap: number;
  eyeGap: number;
  foot: number;
  w: number;
  h: number;
}
const RAW = anchorsJson as unknown as Record<string, RawAnchor>;

export const PIX_POSES = ['stand', 'walk0', 'walk1', 'walk2', 'walk3', 'sit', 'sleep', 'jump', 'carry'];
const VARIANTS = ['blink', 'happy'];
/** Where a pose without drawn eyes borrows its eyes from. */
const EYES_FROM: Record<string, string> = { walk1: 'walk2' };

export const catPngPath = (pose: string) => `./sprites/cat/${pose}.png`;

const INK = [0x2a, 0x14, 0x38];
const PINK = [0xec, 0xb0, 0xc5];
const WHITE_EYE = [0xff, 0xff, 0xff];

// ---------------------------------------------------------------------------
// images
// ---------------------------------------------------------------------------

const imgs = new Map<string, HTMLImageElement>();
function load(name: string): HTMLImageElement | null {
  let im = imgs.get(name);
  if (!im) {
    im = new Image();
    im.src = catPngPath(name);
    imgs.set(name, im);
  }
  return im.complete && im.naturalWidth ? im : null;
}
let missing = new Set<string>();
/** Start loading every pose (call early). */
export function preloadPix() {
  for (const p of PIX_POSES) {
    load(p);
    for (const v of VARIANTS) {
      const n = `${p}_${v}`;
      if (missing.has(n)) continue;
      const im = new Image();
      im.onerror = () => missing.add(n);
      im.src = catPngPath(n);
      imgs.set(n, im);
    }
  }
}
function variant(base: string, v: string): HTMLImageElement | null {
  const n = `${base}_${v}`;
  if (missing.has(n)) return null;
  const im = imgs.get(n);
  if (!im) {
    preloadPix();
    return null;
  }
  return im.complete && im.naturalWidth ? im : null;
}

export function pixReady(): boolean {
  return PIX_POSES.every((p) => !!load(p));
}

// ---------------------------------------------------------------------------
// pixel helpers
// ---------------------------------------------------------------------------

const same = (d: Uint8ClampedArray, k: number, c: number[]) => d[k] === c[0] && d[k + 1] === c[1] && d[k + 2] === c[2];
const isWhite = (d: Uint8ClampedArray, k: number) => d[k] + d[k + 1] + d[k + 2] > 690;
const hex = (h: string) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const hash = (x: number, y: number) => {
  let h = (x * 374761393 + y * 668265263) | 0;
  h = (h ^ (h >>> 13)) * 1274126177;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

function pixels(im: HTMLImageElement) {
  const c = document.createElement('canvas');
  c.width = im.width;
  c.height = im.height;
  const x = c.getContext('2d', { willReadFrequently: true })!;
  x.drawImage(im, 0, 0);
  return x.getImageData(0, 0, c.width, c.height);
}

// ---------------------------------------------------------------------------
// eyes: found once per pose, then drawn in code
// ---------------------------------------------------------------------------

interface EyeTpl {
  cx: number;
  cy: number;
  px: { dx: number; dy: number; glint: boolean }[];
}

/** The eye pixels around an anchor eye: ink and glint, flood-filled from the middle. */
function findEye(d: Uint8ClampedArray, W: number, H: number, e: RawEye, dxShift = 0): { tpl: EyeTpl; mask: Set<number> } {
  const cx = Math.round(e.x) + dxShift;
  const cy = Math.round(e.y);
  const bx0 = e.x0 - 2 + dxShift, bx1 = e.x1 + 2 + dxShift, by0 = e.y0 - 2, by1 = e.y1 + 2;
  const eyeish = (x: number, y: number) => {
    if (x < bx0 || x > bx1 || y < by0 || y > by1 || x < 0 || y < 0 || x >= W || y >= H) return false;
    const k = (y * W + x) * 4;
    if (d[k + 3] <= 200) return false;
    if (same(d, k, INK)) return x >= e.x0 - 1 + dxShift && x <= e.x1 + 1 + dxShift && y >= e.y0 - 1 && y <= e.y1 + 1;
    // the glint is the same colour as the lightest fur: only inside the eye itself
    return isWhite(d, k) && x >= e.x0 + dxShift && x <= e.x1 + dxShift && y >= e.y0 && y <= e.y1;
  };
  const mask = new Set<number>();
  const stack: [number, number][] = [];
  for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) if (eyeish(cx + i, cy + j)) stack.push([cx + i, cy + j]);
  while (stack.length) {
    const [x, y] = stack.pop()!;
    const key = y * W + x;
    if (mask.has(key) || !eyeish(x, y)) continue;
    mask.add(key);
    stack.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
  }
  const px = [...mask].map((key) => {
    const x = key % W, y = Math.floor(key / W);
    return { dx: x - cx, dy: y - cy, glint: isWhite(d, key * 4) };
  });
  return { tpl: { cx, cy, px }, mask };
}

/** Paint over masked pixels with the nearest fur on the same row (or column). */
function inpaint(d: Uint8ClampedArray, W: number, H: number, mask: Set<number>) {
  const ok = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= W || y >= H) return false;
    const key = y * W + x;
    if (mask.has(key)) return false;
    const k = key * 4;
    return d[k + 3] > 200 && !same(d, k, INK) && !same(d, k, PINK);
  };
  for (const key of mask) {
    const x = key % W, y = Math.floor(key / W);
    const found: number[] = [];
    for (const [sx, sy] of [[1, 0], [-1, 0], [0, -1], [0, 1]])
      for (let r = 1; r <= 4; r++) {
        if (ok(x + sx * r, y + sy * r)) {
          found.push(((y + sy * r) * W + x + sx * r) * 4);
          break;
        }
      }
    if (!found.length) continue;
    const k = key * 4;
    for (let c = 0; c < 3; c++) d[k + c] = Math.round(found.reduce((s, f) => s + d[f + c], 0) / found.length);
    d[k + 3] = 255;
  }
}

/**
 * The drawn poses have a few light pixels stuck outside the dark outline
 * (tail tips, backs of heads). Clear any light pixel that sits between the
 * outline and empty space.
 */
function cleanFringe(d: Uint8ClampedArray, W: number, H: number) {
  const A = (x: number, y: number) => (x < 0 || y < 0 || x >= W || y >= H ? 0 : d[(y * W + x) * 4 + 3]);
  const lum = (x: number, y: number) => {
    const k = (y * W + x) * 4;
    return 0.299 * d[k] + 0.587 * d[k + 1] + 0.114 * d[k + 2];
  };
  const dark = (x: number, y: number) => A(x, y) > 200 && lum(x, y) < 75;
  const light = (x: number, y: number) => A(x, y) > 0 && lum(x, y) > 110;
  const clear: number[] = [];
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      if (!light(x, y)) continue;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        if (A(x + dx, y + dy) > 40) continue; // empty space on the outside
        if (dark(x - dx, y - dy)) clear.push(y * W + x);
        else if (light(x - dx, y - dy) && dark(x - 2 * dx, y - 2 * dy) && A(x + dx * 2, y + dy * 2) <= 40) clear.push(y * W + x, (y - dy) * W + x - dx);
        else continue;
        break;
      }
    }
  for (const key of clear) d[key * 4 + 3] = 0;
  // then mend gaps in the outline: a light pixel on the edge of the cat, next to
  // outline pixels, takes the outline's colour so the edge reads as one clean line
  const edge = (x: number, y: number) => A(x, y) > 40 && (A(x + 1, y) <= 40 || A(x - 1, y) <= 40 || A(x, y + 1) <= 40 || A(x, y - 1) <= 40);
  const fix: [number, number][] = [];
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      if (!edge(x, y) || lum(x, y) < 110) continue;
      let src = -1, darkEdges = 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) {
        const nx = x + dx, ny = y + dy;
        if (dark(nx, ny) && edge(nx, ny)) {
          darkEdges++;
          if (src < 0) src = (ny * W + nx) * 4;
        }
      }
      // a gap is bridged by outline on two sides
      if (darkEdges >= 2) fix.push([y * W + x, src]);
    }
  for (const [key, from] of fix) {
    const k = key * 4;
    d[k] = d[from];
    d[k + 1] = d[from + 1];
    d[k + 2] = d[from + 2];
    d[k + 3] = 255;
  }
}

// ---------------------------------------------------------------------------
// coats
// ---------------------------------------------------------------------------

const L_MIN = 78;
const L_MAX = 245;
const STOPS = [0, 0.25, 0.45, 0.72, 0.85, 1];
type Ramp = [string, string, string, string, string, string];
const rampCache = new Map<Ramp, number[][]>();
function sample(ramp: Ramp, t: number): number[] {
  let cols = rampCache.get(ramp);
  if (!cols) rampCache.set(ramp, (cols = ramp.map(hex)));
  t = Math.max(0, Math.min(1, t));
  let i = 0;
  while (i < STOPS.length - 2 && t > STOPS[i + 1]) i++;
  const k = (t - STOPS[i]) / (STOPS[i + 1] - STOPS[i]);
  const a = cols[i], b = cols[i + 1];
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
}

/** Recolour the fur in place for a coat (lilac keeps its own colours). */
function recolour(d: Uint8ClampedArray, W: number, H: number, base: string, a: RawAnchor, b: Breed, skip: Set<number>) {
  if (!b.fur) return;
  const fx = a.face?.[0] ?? a.w / 2;
  const fy = a.face?.[1] ?? a.h / 3;
  const g = a.eyeGap ?? 10;
  const foot = a.foot;
  const lying = base === 'sleep';
  const muzzle = (x: number, y: number) => ((x - fx) / (g * 0.78)) ** 2 + ((y - (fy + g * 0.55)) / (g * 0.5)) ** 2 < 1;
  const chest = (x: number, y: number) => {
    if (lying) return false;
    if (base === 'sit' || base === 'carry') return Math.abs(x - (fx - g * 0.25)) < g * (0.75 - 0.25 * ((y - fy) / (foot - fy))) && y > fy + g * 0.85 && y < foot - 3;
    return ((x - (fx - g * 0.2)) / (g * 0.8)) ** 2 + ((y - (fy + g * 1.5)) / (g * 1.0)) ** 2 < 1;
  };
  const paws = (_x: number, y: number) => y >= foot - 3;
  const ear = (x: number, y: number) => a.ears.some(([ex, ey]) => Math.hypot(x - ex, y - ey) < 6.5 && y < ey + 7);
  const mask = (x: number, y: number) => ((x - fx) / (g * 1.05)) ** 2 + ((y - (fy + g * 0.3)) / (g * 0.9)) ** 2;
  const tail = (x: number, y: number) => (base === 'sit' ? x < a.w * 0.22 && y > foot - 9 : lying ? false : x < a.w * 0.3 && y < fy + g * 0.6);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const key = y * W + x;
      const k = key * 4;
      if (d[k + 3] === 0 || skip.has(key) || same(d, k, INK) || same(d, k, PINK)) continue;
      const L = 0.299 * d[k] + 0.587 * d[k + 1] + 0.114 * d[k + 2];
      let t = (L - L_MIN) / (L_MAX - L_MIN);
      let ramp = b.fur as Ramp;
      switch (b.pattern) {
        case 'stripes': {
          const onFace = Math.abs(x - fx) < g * 1.2 && y > fy - g * 0.4 && y < fy + g;
          const forehead = y > fy - g * 1.15 && y < fy - g * 0.5 && [-0.4, 0, 0.4].some((o) => Math.abs(x - (fx + o * g)) < 0.75);
          const band = (x + y * 0.55 + 2.2 * Math.sin(y * 0.33)) % 6.2;
          const stripe = !onFace && !muzzle(x, y) && band < 1.7 && !chest(x, y);
          if (forehead || stripe) t *= 0.58;
          if (muzzle(x, y) || chest(x, y)) t = Math.min(1, t * 1.08 + 0.05);
          break;
        }
        case 'tuxedo':
          if (muzzle(x, y) || chest(x, y) || paws(x, y)) ramp = b.marks as Ramp;
          break;
        case 'points': {
          const m = mask(x, y);
          if (m < 1 || ear(x, y) || paws(x, y) || tail(x, y)) ramp = b.marks as Ramp;
          else if (m < 1.5) t *= 0.86;
          break;
        }
        case 'calico': {
          if (muzzle(x, y) || chest(x, y) || paws(x, y)) break;
          const cx = Math.floor((x + 3 * Math.sin(y * 0.3)) / 8);
          const cy = Math.floor((y + 3 * Math.sin(x * 0.27)) / 8);
          const v = hash(cx, cy);
          if (v < 0.36) ramp = b.marks as Ramp;
          else if (v < 0.58 && mask(x, y) > 1.3) ramp = b.marks2 as Ramp;
          else if (v < 0.58) ramp = b.marks as Ramp;
          break;
        }
      }
      const col = sample(ramp, t);
      d[k] = col[0];
      d[k + 1] = col[1];
      d[k + 2] = col[2];
    }
}

/** Dust in the fur and a frosted muzzle for an old cat: baked into the coat. */
function wear(d: Uint8ClampedArray, W: number, H: number, a: RawAnchor, dirt: number, elder: boolean) {
  const fx = a.face[0], fy = a.face[1], g = a.eyeGap;
  const density = dirt >= 35 ? 0.05 + ((dirt - 35) / 65) * 0.16 : 0;
  const grime = dirt >= 70 ? (dirt - 70) / 30 : 0;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const k = (y * W + x) * 4;
      if (d[k + 3] < 250 || same(d, k, INK) || same(d, k, PINK)) continue;
      if (elder) {
        // the whole coat greys a little with age
        const L = 0.299 * d[k] + 0.587 * d[k + 1] + 0.114 * d[k + 2];
        for (let c = 0; c < 3; c++) d[k + c] = d[k + c] * 0.72 + (L * 0.92 + 18) * 0.28;
      }
      if (elder && ((x - fx) / (g * 0.85)) ** 2 + ((y - (fy + g * 0.5)) / (g * 0.55)) ** 2 < 1 && hash(x, y) < 0.7) {
        for (let c = 0; c < 3; c++) d[k + c] = d[k + c] * 0.55 + 235 * 0.45;
        continue;
      }
      if (!density) continue;
      const v = hash(x + 11, y + 7);
      if (v < density) {
        d[k] = d[k] * 0.5 + 0x6e * 0.5;
        d[k + 1] = d[k + 1] * 0.5 + 0x5c * 0.5;
        d[k + 2] = d[k + 2] * 0.5 + 0x45 * 0.5;
      } else if (grime > 0) {
        const m = 0.2 * grime;
        d[k] = d[k] * (1 - m) + 0x8a * m;
        d[k + 1] = d[k + 1] * (1 - m) + 0x7a * m;
        d[k + 2] = d[k + 2] * (1 - m) + 0x62 * m;
      }
    }
}

// ---------------------------------------------------------------------------
// prepared poses
// ---------------------------------------------------------------------------

interface Prepared {
  canvas: HTMLCanvasElement;
  eyes: EyeTpl[]; // to draw (empty when the variant has its own drawn eyes)
  box: { x0: number; y0: number; x1: number; y1: number };
  nose: [number, number] | null;
  a: RawAnchor;
}

const prepCache = new Map<string, Prepared>();

function prepare(base: string, v: '' | 'blink' | 'happy', breedId: string | null | undefined, dirt: number, elder: boolean): Prepared | null {
  const b = breedById(breedId);
  const dirtB = dirt >= 35 ? Math.round(dirt / 10) * 10 : 0;
  const key = `${base}:${v}:${b.id}:${dirtB}:${elder ? 1 : 0}`;
  const hit = prepCache.get(key);
  if (hit) return hit;
  const baseIm = load(base);
  const im = v ? variant(base, v) : baseIm;
  if (!im || !baseIm) return null;
  const a = RAW[base];
  const data = pixels(im);
  const d = data.data;
  const W = data.width, H = data.height;
  cleanFringe(d, W, H);
  // eye templates come from the open-eyed pose (or the pose it borrows from)
  let eyes: EyeTpl[] = [];
  const skip = new Set<number>();
  if (!v) {
    const src = EYES_FROM[base] ?? base;
    const sa = RAW[src];
    const srcIm = load(src);
    if (sa && srcIm && sa.eyes.length === 2) {
      let sd = d;
      if (src !== base) {
        sd = pixels(srcIm).data;
        cleanFringe(sd, W, H);
      }
      const shift = src === base ? 0 : Math.round(a.face[0] - sa.face[0]);
      for (const e of sa.eyes) {
        const found = findEye(sd, W, H, e, 0);
        eyes.push({ ...found.tpl, cx: found.tpl.cx + shift });
        // lift this pose's own eyes out (for a borrowed pose: whatever is drawn there)
        const own = src === base ? found.mask : findEye(d, W, H, { ...e, x: e.x + shift, x0: e.x0 + shift, x1: e.x1 + shift }, 0).mask;
        own.forEach((m) => skip.add(m));
      }
      // one eye drawn without its shine (sit, carry): give it the other eye's shape
      const shiny = eyes.map((e) => e.px.some((q) => q.glint));
      if (eyes.length === 2 && shiny[0] !== shiny[1]) {
        const from = eyes[shiny[0] ? 0 : 1], to = eyes[shiny[0] ? 1 : 0];
        const box = (e: EyeTpl) => [Math.min(...e.px.map((q) => q.dx)), Math.max(...e.px.map((q) => q.dy))];
        const [fx, fb] = box(from), [tx, tb] = box(to);
        to.px = from.px.map((q) => ({ ...q, dx: q.dx - fx + tx, dy: q.dy - fb + tb }));
      }
    }
  }
  recolour(d, W, H, base, a, b, skip);
  if (skip.size) inpaint(d, W, H, skip);
  if (dirtB || elder) wear(d, W, H, a, dirtB, elder);
  // tight box and the nose (pink pixels under the eyes)
  let x0 = W, y0 = H, x1 = 0, y1 = 0;
  let nose: [number, number] | null = null;
  let best = 1e9;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const k = (y * W + x) * 4;
      if (d[k + 3] < 20) continue;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
      if (same(d, k, PINK) && y > a.face[1] && y < a.face[1] + a.eyeGap) {
        const dist = Math.abs(x - a.face[0]) + Math.abs(y - (a.face[1] + 2));
        if (dist < best) {
          best = dist;
          nose = [x, y];
        }
      }
    }
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  c.getContext('2d')!.putImageData(data, 0, 0);
  const p: Prepared = { canvas: c, eyes, box: { x0, y0, x1, y1 }, nose, a };
  prepCache.set(key, p);
  return p;
}

// ---------------------------------------------------------------------------
// drawing
// ---------------------------------------------------------------------------

let work: { c: HTMLCanvasElement; x: CanvasRenderingContext2D } | null = null;
let piece: { c: HTMLCanvasElement; x: CanvasRenderingContext2D } | null = null;
const rgb = (c: number[]) => `rgb(${c[0]},${c[1]},${c[2]})`;

/**
 * Swing legs by shearing their strips: the paw moves most, the hip not at all.
 * Each strip only takes pixels from inside itself, so nothing tears or leaks.
 */
function swingBackLegs(x: CanvasRenderingContext2D, foot: number, strips: [number, number, number][]) {
  const top = foot - 7;
  const h = foot - top + 2;
  const x1 = Math.max(...strips.map((s) => s[1]));
  const img = x.getImageData(0, top, x1, h);
  const src = new Uint8ClampedArray(img.data);
  const d = img.data;
  for (let r = 0; r < h; r++) {
    const f = Math.min(1, Math.max(0, r / 7));
    for (const [s0, s1, amt] of strips) {
      const sh = Math.round(amt * f);
      if (!sh) continue;
      for (let c = s0; c < s1; c++) {
        const sc = c - sh;
        const k = (r * x1 + c) * 4;
        if (sc < s0 || sc >= s1) {
          d[k + 3] = 0;
          continue;
        }
        const q = (r * x1 + sc) * 4;
        d[k] = src[q];
        d[k + 1] = src[q + 1];
        d[k + 2] = src[q + 2];
        d[k + 3] = src[q + 3];
      }
    }
  }
  x.putImageData(img, 0, top);
}

/** Which drawn pose a requested pose uses. */
function basePose(o: CatOpts): { base: string; flipV: boolean; dip: boolean; paw: boolean } {
  const name = o.pose.split('_')[0];
  if (name === 'walk' || name === 'run' || /^walk\d$/.test(name)) {
    const n = o.phase != null ? Math.floor(((o.phase % (Math.PI * 2)) + Math.PI * 2) / (Math.PI / 2)) % 4 : parseInt(name.slice(4) || '0', 10) % 4;
    return { base: `walk${n}`, flipV: false, dip: false, paw: false };
  }
  switch (name) {
    case 'stand':
    case 'crouch':
      return { base: 'stand', flipV: false, dip: false, paw: false };
    case 'eat':
      return { base: 'stand', flipV: false, dip: true, paw: false };
    case 'sit':
    case 'loaf':
      return { base: 'sit', flipV: false, dip: false, paw: false };
    case 'groom':
      return { base: 'sit', flipV: false, dip: false, paw: true };
    case 'sleep':
      return { base: 'sleep', flipV: false, dip: false, paw: false };
    case 'jump':
    case 'fall':
    case 'stretch':
      return { base: 'jump', flipV: false, dip: false, paw: false };
    case 'carry':
      return { base: 'carry', flipV: false, dip: false, paw: false };
    case 'belly':
      // rolled over for a belly rub: curled up, eyes shut in bliss
      return { base: 'sleep', flipV: false, dip: false, paw: false };
    default:
      return { base: RAW[name] ? name : 'stand', flipV: false, dip: false, paw: false };
  }
}

export interface PixResult {
  canvas: HTMLCanvasElement;
  anchor: CatAnchor;
}

/**
 * Draw one frame of the hand-drawn cat. Returns null until the images load.
 */
export function renderPix(o: CatOpts, breedId: string | null | undefined): PixResult | null {
  const bp = basePose(o);
  if (o.paw && bp.base === 'sit') bp.paw = true;
  const suffix = o.pose.includes('_') ? o.pose.split('_')[1] : '';
  let eyes = o.eyes ?? (suffix === 'blink' ? 'closed' : suffix === 'happy' ? 'happy' : 'open');
  if (bp.paw) eyes = 'closed';
  if (bp.base === 'sleep') eyes = 'closed';
  // life stage: kittens (1 at birth, 0 from about half grown) and old cats
  const g = Math.max(0, Math.min(1, o.growth ?? 1));
  const kit = Math.max(0, Math.min(1, (0.6 - g) / 0.6));
  // an old cat looks a little sleepy most of the time
  if (o.elder && eyes === 'open') eyes = 'half';
  // artist-drawn closed and happy faces where there are some
  const v: '' | 'blink' | 'happy' = eyes === 'closed' && variant(bp.base, 'blink') ? 'blink' : eyes === 'happy' && variant(bp.base, 'happy') ? 'happy' : '';
  const p = prepare(bp.base, v, breedId, o.dirt ?? 0, !!o.elder);
  if (!p) return null;
  const a = p.a;
  const W = p.canvas.width, H = p.canvas.height;
  if (!work) {
    const c = document.createElement('canvas');
    work = { c, x: c.getContext('2d', { willReadFrequently: true })! };
  }
  if (work.c.width !== W || work.c.height !== H) {
    work.c.width = W;
    work.c.height = H;
  }
  const x = work.x;
  x.setTransform(1, 0, 0, 1, 0, 0);
  x.clearRect(0, 0, W, H);
  x.drawImage(p.canvas, 0, 0);

  // walking: the drawn frames only really move the front legs, so the two back
  // legs swing here, one forward while the other goes back
  if (bp.base.startsWith('walk')) {
    const ph = o.phase ?? (parseInt(bp.base.slice(4), 10) * Math.PI) / 2;
    const swing = 2.8 * Math.sin(ph + 0.6);
    swingBackLegs(x, a.foot, [[0, 18, swing], [18, 33, -swing]]);
  }

  // kittens: softer, lighter fluff (under the eyes, so those stay dark)
  if (kit > 0.05) {
    x.save();
    x.globalCompositeOperation = 'source-atop';
    x.fillStyle = `rgba(255,248,252,${0.13 * kit})`;
    x.fillRect(0, 0, W, H);
    x.restore();
  }

  // eyes, both from the same template so they always agree
  const iris = breedById(breedId).eyes ? hex(breedById(breedId).eyes!) : null;
  const gx = Math.max(-1, Math.min(1, Math.round(o.gazeX ?? 0)));
  const gy = -Math.max(-1, Math.min(1, Math.round(o.gazeY ?? 0)));
  const dot = (px: number, py: number, c: number[] | string) => {
    x.fillStyle = typeof c === 'string' ? c : rgb(c);
    x.fillRect(px, py, 1, 1);
  };
  if (!v && p.eyes.length) {
    for (let i = 0; i < p.eyes.length; i++) {
      const e = p.eyes[i];
      const inner = Math.sign(a.face[0] - e.cx) || (i === 0 ? 1 : -1);
      const top = Math.min(...e.px.map((q) => q.dy));
      const bot = Math.max(...e.px.map((q) => q.dy));
      const minX = Math.min(...e.px.map((q) => q.dx));
      const maxX = Math.max(...e.px.map((q) => q.dx));
      const mid = Math.round((minX + maxX) / 2);
      if (eyes === 'closed') {
        for (let dx = minX; dx <= maxX; dx++) dot(e.cx + dx, e.cy + bot - 1, INK);
        continue;
      }
      if (eyes === 'happy') {
        dot(e.cx + minX, e.cy + bot - 1, INK);
        for (let dx = minX + 1; dx < maxX; dx++) dot(e.cx + dx, e.cy + bot - 2, INK);
        dot(e.cx + maxX, e.cy + bot - 1, INK);
        continue;
      }
      const cut = eyes === 'half' ? top + Math.ceil((bot - top + 1) / 2) : -99;
      // kittens have big round eyes: the dark of the eye grows a pixel or two
      if (kit > 0.2) {
        const grow: [number, number][] = kit > 0.55 ? [[0, 1], [-inner, 0], [-inner, 1]] : [[0, 1]];
        for (const q of e.px) {
          if (q.dy < cut || q.glint) continue;
          for (const [ox, oy] of grow) dot(e.cx + q.dx + ox + gx, e.cy + q.dy + oy + gy, INK);
        }
      }
      for (const q of e.px) {
        if (q.dy < cut) continue;
        const X = e.cx + q.dx + gx;
        const Y = e.cy + q.dy + gy;
        if (q.glint) dot(X, Y, eyes === 'angry' ? [0xff, 0x7a, 0x7a] : WHITE_EYE);
        else dot(X, Y, iris && q.dx !== mid ? iris : INK);
      }
      if (eyes === 'half') for (let dx = minX; dx <= maxX; dx++) dot(e.cx + dx + gx, e.cy + cut - 1 + gy, 'rgba(42,20,56,0.75)');
      if (eyes === 'angry') {
        dot(e.cx + inner * 1, e.cy + top - 1, INK);
        dot(e.cx, e.cy + top - 2, INK);
        dot(e.cx - inner, e.cy + top - 2, INK);
      }
      if (eyes === 'sad') {
        dot(e.cx - inner * 1, e.cy + top - 1, INK);
        dot(e.cx, e.cy + top - 2, INK);
      }
      if (eyes === 'wide') dot(e.cx + mid + gx, e.cy + bot + 1 + gy, INK);
    }
  }

  // kittens: a little tuft of hair on top
  if (kit > 0.05) {
    if (kit > 0.15 && bp.base !== 'sleep') {
      const hx = Math.round(a.ears.length === 2 ? (a.ears[0][0] + a.ears[1][0]) / 2 : a.face[0]);
      const col = x.getImageData(hx, 0, 1, H).data;
      let top = -1;
      for (let y = 0; y < H; y++) if (col[y * 4 + 3] > 200) {
        top = y;
        break;
      }
      if (top > 3) {
        x.fillStyle = rgb(INK);
        x.fillRect(hx, top - 1, 1, 1);
        x.fillRect(hx - 1, top - 2, 1, 1);
        if (kit > 0.5) {
          x.fillRect(hx + 1, top - 1, 1, 1);
          x.fillRect(hx + 2, top - 2, 1, 1);
        }
      }
    }
  }

  // mouth: meowing, or talking along with the walkie
  const m = o.mouth ?? 0;
  if (m > 0.2 && p.nose) {
    const [nx, ny] = p.nose;
    const open = m > 0.6 ? 2 : 1;
    x.fillStyle = rgb(INK);
    x.fillRect(nx - 1, ny + 2, 3, open + 1);
    if (open > 1) {
      x.fillStyle = '#e8879f';
      x.fillRect(nx, ny + 3, 1, open - 1);
    }
  }

  // grooming: a raised paw licked up and down in front of the mouth
  if (bp.paw) {
    const bob = Math.round(Math.sin((o.time ?? 0) * 9) * 1.5);
    const px = Math.round(a.face[0] - 2);
    const py = Math.round(a.face[1] + a.eyeGap * 0.45 + bob);
    // a little mitten on a short arm, shaded rather than inked so it sits in the fur
    const PAW = ['.sss.', 'sfffs', 'sfpfs', '.sffs', '..sfs', '..sfs'];
    const br = breedById(breedId);
    // white-socked and pointed coats have their paws in the marking colour
    const fur = br.pattern === 'tuxedo' || br.pattern === 'points' ? br.marks : br.fur;
    const col: Record<string, string> = { s: fur ? fur[1] : '#8f7fb4', f: fur ? fur[4] : '#e9e3f2', p: '#ecb0c5' };
    PAW.forEach((row, j) =>
      [...row].forEach((ch, i) => {
        if (ch === '.') return;
        x.fillStyle = col[ch];
        x.fillRect(px + i, py + j, 1, 1);
      })
    );
    if (bob < 0) {
      x.fillStyle = '#e8879f';
      x.fillRect(px + 1, py - 1, 2, 1);
    }
  }

  // ears: drooping when sad or wet, a quick twitch now and then
  if (!piece) {
    const c = document.createElement('canvas');
    piece = { c, x: c.getContext('2d', { willReadFrequently: true })! };
  }
  const moveRegion = (rx: number, ry: number, rw: number, rh: number, dx: number, dy: number) => {
    rx = Math.max(0, rx);
    ry = Math.max(0, ry);
    if (rw <= 0 || rh <= 0) return;
    const img = x.getImageData(rx, ry, rw, rh);
    x.clearRect(rx, ry, rw, rh);
    piece!.c.width = rw;
    piece!.c.height = rh;
    piece!.x.putImageData(img, 0, 0);
    x.drawImage(piece!.c, rx + dx, ry + dy);
  };
  if (a.ears.length === 2 && bp.base !== 'sleep') {
    const droop = o.earDroop ?? 0;
    for (const side of [0, 1]) {
      const [ex, ey] = a.ears[side];
      const dir = side === 0 ? -1 : 1;
      const twitch = (o.earTwitch === -1 && side === 0) || (o.earTwitch === 1 && side === 1);
      const down = droop > 0.3 ? (droop > 0.8 ? 3 : 2) : twitch ? 1 : 0;
      const out = droop > 0.3 || twitch ? dir : 0;
      if (down || out) moveRegion(ex - 4, ey, 10, 5, out, down);
    }
  }

  // eating: the head dips into the bowl
  if (bp.dip) {
    const hy = Math.round(a.face[1] + a.eyeGap * 0.75);
    const hx = Math.round(a.head[0] - a.earGap * 0.75);
    moveRegion(hx, 0, W - hx, hy, 1, 3);
  }

  // belly up: the carried pose turned over, paws in the air
  let anchor: CatAnchor = {
    ears: a.ears.map(([ex, ey]) => [ex, ey] as [number, number]),
    face: [a.face[0], a.face[1]],
    head: [a.head[0], a.head[1]],
    earGap: a.earGap,
    eyeGap: a.eyeGap,
    eyes: (p.eyes.length ? p.eyes.map((e) => ({ x: e.cx, y: e.cy })) : a.eyes.map((e) => ({ x: e.x, y: e.y }))),
    foot: a.foot,
    w: W,
    h: H,
    box: { ...p.box },
  };
  if (bp.dip) anchor = { ...anchor, face: [anchor.face[0] + 1, anchor.face[1] + 3], head: [anchor.head[0] + 1, anchor.head[1] + 3], ears: anchor.ears.map(([ex, ey]) => [ex + 1, ey + 3] as [number, number]), box: { ...anchor.box, y0: anchor.box.y0 + 3 } };
  if (bp.flipV) {
    const img = x.getImageData(0, 0, W, H);
    piece.c.width = W;
    piece.c.height = H;
    piece.x.putImageData(img, 0, 0);
    x.clearRect(0, 0, W, H);
    x.save();
    x.translate(0, H);
    x.scale(1, -1);
    x.drawImage(piece.c, 0, 0);
    x.restore();
    const fy = (y: number) => H - 1 - y;
    anchor = {
      ...anchor,
      ears: anchor.ears.map(([ex, ey]) => [ex, fy(ey)] as [number, number]),
      face: [anchor.face[0], fy(anchor.face[1])],
      head: [anchor.head[0], fy(anchor.head[1])],
      eyes: anchor.eyes.map((e) => ({ x: e.x, y: fy(e.y) })),
      foot: fy(p.box.y0),
      box: { x0: p.box.x0, x1: p.box.x1, y0: fy(p.box.y1), y1: fy(p.box.y0) },
      flipped: true,
    } as CatAnchor;
  }
  return { canvas: work.c, anchor };
}
