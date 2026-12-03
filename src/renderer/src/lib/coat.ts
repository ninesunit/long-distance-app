// Cat coats: every breed is the same pixel sprite, recoloured.
//
// The original sprite is shaded with one ramp of lilac greys plus an ink
// outline and pink ears and nose. Each fur pixel is mapped by its brightness
// onto the breed's own ramp, then markings (stripes, white chest, Siamese
// points, calico patches) are painted using the face, ear and foot positions
// stored with each pose. Results are cached per breed and pose.

import type { Anchor } from './sprites';

type Ramp = [string, string, string, string, string, string]; // darkest .. highlight

export interface Breed {
  id: string;
  label: string;
  desc: string;
  fur?: Ramp; // undefined = the original lilac
  /** Second coat colour (white bib, Siamese points, calico patches). */
  marks?: Ramp;
  /** Third coat colour (calico black patches). */
  marks2?: Ramp;
  pattern?: 'stripes' | 'tuxedo' | 'points' | 'calico';
  eyes?: string; // iris colour; undefined keeps the dark eyes
}

const WHITE: Ramp = ['#8f899f', '#b3aec2', '#d4d0de', '#ebe9f1', '#f6f5fa', '#ffffff'];
const BLACK: Ramp = ['#100e16', '#1a1722', '#262230', '#34303f', '#4f4962', '#837c99'];
const ORANGE: Ramp = ['#6a2d18', '#a0491f', '#cc6c2b', '#ec9748', '#f7c286', '#fff0da'];

export const BREEDS: Breed[] = [
  { id: 'lilac', label: 'Lilac', desc: 'The original soft lilac grey' },
  { id: 'ginger', label: 'Ginger tabby', desc: 'Orange with darker stripes', fur: ORANGE, pattern: 'stripes', eyes: '#7fbf4d' },
  { id: 'tabby', label: 'Brown tabby', desc: 'Warm brown, striped like a tiger', fur: ['#33241b', '#55402f', '#7a5d46', '#a2805f', '#c6a683', '#ecdcc4'], pattern: 'stripes', eyes: '#c9a43a' },
  { id: 'black', label: 'Black', desc: 'Sleek, with amber eyes', fur: BLACK, eyes: '#f2bf45' },
  { id: 'tuxedo', label: 'Tuxedo', desc: 'Black with a white bib and socks', fur: BLACK, marks: WHITE, pattern: 'tuxedo', eyes: '#86cf63' },
  { id: 'siamese', label: 'Siamese', desc: 'Cream with dark points and blue eyes', fur: ['#8c7258', '#b99e80', '#d9c4a6', '#efe2c9', '#f8f0e1', '#fffaf1'], marks: ['#24180f', '#36261c', '#4b3326', '#5f4232', '#7d5a46', '#a48068'], pattern: 'points', eyes: '#5aa8ea' },
  { id: 'british', label: 'British shorthair', desc: 'Plush blue grey with copper eyes', fur: ['#363c4a', '#4f5668', '#6a7285', '#878fa3', '#a6adbe', '#ced3df'], eyes: '#ea9445' },
  { id: 'calico', label: 'Calico', desc: 'White with orange and black patches', fur: WHITE, marks: ORANGE, marks2: BLACK, pattern: 'calico', eyes: '#9ccf5a' },
];

export const breedById = (id: string | null | undefined) => BREEDS.find((b) => b.id === id) ?? BREEDS[0];

// Brightness of the darkest and lightest shades in the original sprite, and
// where along that range each ramp colour sits.
const L_MIN = 78;
const L_MAX = 245;
const STOPS = [0, 0.25, 0.45, 0.72, 0.85, 1];
const INK = [0x2a, 0x14, 0x38];
const PINK = [0xec, 0xb0, 0xc5];

const hex = (h: string) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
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

const same = (d: Uint8ClampedArray, k: number, c: number[]) => d[k] === c[0] && d[k + 1] === c[1] && d[k + 2] === c[2];
const hash = (x: number, y: number) => {
  let h = (x * 374761393 + y * 668265263) | 0;
  h = (h ^ (h >>> 13)) * 1274126177;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

const cache = new Map<string, HTMLCanvasElement>();

/**
 * The pose image recoloured for a breed (cached). Returns the original image
 * for the lilac cat.
 */
export function coatImage(im: HTMLImageElement, poseKey: string, a: Anchor, breedId: string | null | undefined): CanvasImageSource {
  const b = breedById(breedId);
  if (!b.fur) return im;
  const key = `${b.id}:${poseKey}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const c = document.createElement('canvas');
  c.width = im.width;
  c.height = im.height;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(im, 0, 0);
  const data = ctx.getImageData(0, 0, c.width, c.height);
  const d = data.data;
  const W = c.width;
  const base = poseKey.split('_')[0];
  const fx = a.face?.[0] ?? a.w / 2;
  const fy = a.face?.[1] ?? a.h / 3;
  const g = a.eyeGap ?? 10;
  const foot = a.foot;
  const lying = base === 'sleep';
  const eyeBoxes = (a.eyes as any[]).map((e) => [e.x0 - 2, e.y0 - 2, e.x1 + 2, e.y1 + 2]);
  const inEye = (x: number, y: number) => eyeBoxes.some(([x0, y0, x1, y1]) => x >= x0 && x <= x1 && y >= y0 && y <= y1);
  const isInk = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= W || y >= c.height) return false;
    return same(d, (y * W + x) * 4, INK);
  };

  // where the markings go, in this pose's own pixel space
  const muzzle = (x: number, y: number) => ((x - fx) / (g * 0.78)) ** 2 + ((y - (fy + g * 0.55)) / (g * 0.5)) ** 2 < 1;
  // a bib under the chin: tall on a sitting cat, a rounded patch on a standing one
  const chest = (x: number, y: number) => {
    if (lying) return false;
    if (base === 'sit') return Math.abs(x - (fx - g * 0.25)) < g * (0.75 - 0.25 * ((y - fy) / (foot - fy))) && y > fy + g * 0.85 && y < foot - 3;
    return ((x - (fx - g * 0.2)) / (g * 0.8)) ** 2 + ((y - (fy + g * 1.5)) / (g * 1.0)) ** 2 < 1;
  };
  const paws = (x: number, y: number) => y >= foot - 3;
  const ear = (x: number, y: number) => a.ears.some(([ex, ey]) => Math.hypot(x - ex, y - ey) < 6.5 && y < ey + 7);
  const mask = (x: number, y: number) => ((x - fx) / (g * 1.05)) ** 2 + ((y - (fy + g * 0.3)) / (g * 0.9)) ** 2;
  const tail = (x: number, y: number) =>
    base === 'sit' ? x < a.w * 0.22 && y > foot - 9 : base === 'sleep' ? false : x < a.w * 0.3 && y < fy + g * 0.6;

  for (let y = 0; y < c.height; y++) {
    for (let x = 0; x < W; x++) {
      const k = (y * W + x) * 4;
      if (d[k + 3] === 0 || same(d, k, INK) || same(d, k, PINK)) continue;
      const L = 0.299 * d[k] + 0.587 * d[k + 1] + 0.114 * d[k + 2];
      let t = (L - L_MIN) / (L_MAX - L_MIN);
      // keep the glint in each eye bright
      if (inEye(x, y) && (isInk(x - 1, y) || isInk(x + 1, y) || isInk(x, y - 1) || isInk(x, y + 1)) && t < 0.6) {
        if (L > 130) {
          d[k] = 0xf6; d[k + 1] = 0xf2; d[k + 2] = 0xfa;
        }
        continue;
      }
      let ramp: Ramp = b.fur;
      switch (b.pattern) {
        case 'stripes': {
          // mackerel stripes on the body, the classic M on the forehead
          const onFace = Math.abs(x - fx) < g * 1.2 && y > fy - g * 0.4 && y < fy + g;
          const forehead = y > fy - g * 1.15 && y < fy - g * 0.5 && [-0.4, 0, 0.4].some((o) => Math.abs(x - (fx + o * g)) < 0.75);
          const band = (x + y * 0.55 + 2.2 * Math.sin(y * 0.33)) % 6.2;
          const stripe = !onFace && !muzzle(x, y) && band < 1.7 && !chest(x, y);
          if (forehead || stripe) t *= 0.58;
          if (muzzle(x, y) || chest(x, y)) t = Math.min(1, t * 1.08 + 0.05);
          break;
        }
        case 'tuxedo':
          if (muzzle(x, y) || chest(x, y) || paws(x, y)) ramp = b.marks!;
          break;
        case 'points': {
          const m = mask(x, y);
          if (m < 1 || ear(x, y) || paws(x, y) || tail(x, y)) ramp = b.marks!;
          else if (m < 1.5) t *= 0.86; // shading at the edge of the mask
          break;
        }
        case 'calico': {
          if (muzzle(x, y) || chest(x, y) || paws(x, y)) break;
          const cx = Math.floor((x + 3 * Math.sin(y * 0.3)) / 8);
          const cy = Math.floor((y + 3 * Math.sin(x * 0.27)) / 8);
          const v = hash(cx, cy);
          if (v < 0.36) ramp = b.marks!;
          else if (v < 0.58 && mask(x, y) > 1.3) ramp = b.marks2!; // keep black off the face
          else if (v < 0.58) ramp = b.marks!;
          break;
        }
      }
      const col = sample(ramp, t);
      d[k] = col[0];
      d[k + 1] = col[1];
      d[k + 2] = col[2];
    }
  }
  ctx.putImageData(data, 0, 0);
  cache.set(key, c);
  return c;
}

/** Colour the irises: keep a dark slit down the middle of each open eye. */
export function tintEyes(ctx: CanvasRenderingContext2D, a: Anchor, breedId: string | null | undefined) {
  const b = breedById(breedId);
  if (!b.eyes) return;
  const iris = hex(b.eyes);
  for (const e of a.eyes as any[]) {
    if (e.x0 == null) continue;
    // the stored eye box can be a pixel off: search one pixel around it
    const rx = e.x0 - 1, ry = e.y0 - 1, rw = e.x1 - e.x0 + 3, rh = e.y1 - e.y0 + 3;
    const img = ctx.getImageData(rx, ry, rw, rh);
    const d = img.data;
    let x0 = 99, x1 = -1;
    for (let j = 0; j < rh; j++)
      for (let i = 0; i < rw; i++) {
        const k = (j * rw + i) * 4;
        if (d[k + 3] > 200 && same(d, k, INK)) {
          x0 = Math.min(x0, i);
          x1 = Math.max(x1, i);
        }
      }
    if (x1 < 0 || x1 - x0 > 4) continue;
    const mid = Math.round((x0 + x1) / 2);
    for (let j = 0; j < rh; j++)
      for (let i = x0; i <= x1; i++) {
        if (i === mid) continue;
        const k = (j * rw + i) * 4;
        if (d[k + 3] > 200 && same(d, k, INK)) {
          d[k] = iris[0];
          d[k + 1] = iris[1];
          d[k + 2] = iris[2];
        }
      }
    ctx.putImageData(img, rx, ry);
  }
}
