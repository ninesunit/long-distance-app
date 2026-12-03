// How the cat is looked after shows on the sprite: sleepy eyelids when it is
// worn out, drooping ears when it is hungry or lonely, and dust in its fur.
// These paint over the pose in its native pixel canvas, before the eyes are
// coloured and the outfit goes on.

import type { Anchor } from './sprites';

const isInk = (d: Uint8ClampedArray, k: number) => d[k] === 0x2a && d[k + 1] === 0x14 && d[k + 2] === 0x38;

export interface Looks {
  tired?: boolean;
  droopy?: boolean;
  dirt?: number; // 0-100
}

export function applyLooks(c: CanvasRenderingContext2D, a: Anchor, l: Looks) {
  if (l.tired && a.eyes.length === 2) heavyLids(c, a);
  if (l.droopy && a.ears.length === 2) droopEars(c, a);
  if ((l.dirt ?? 0) >= 35) dirtyCoat(c, a, l.dirt!);
}

let tmp: HTMLCanvasElement | null = null;

/** Half-closed eyes: the top half of each pupil covered by an eyelid. */
function heavyLids(c: CanvasRenderingContext2D, a: Anchor) {
  for (const e of a.eyes as any[]) {
    if (e.x0 == null) continue;
    const rx = e.x0 - 2, ry = e.y0 - 2, rw = e.x1 - e.x0 + 5, rh = e.y1 - e.y0 + 5;
    const d = c.getImageData(rx, ry, rw, rh).data;
    let x0 = 99, y0 = 99, x1 = -1, y1 = -1;
    for (let j = 0; j < rh; j++)
      for (let i = 0; i < rw; i++) {
        const k = (j * rw + i) * 4;
        if (d[k + 3] > 200 && isInk(d, k)) {
          x0 = Math.min(x0, i); x1 = Math.max(x1, i);
          y0 = Math.min(y0, j); y1 = Math.max(y1, j);
        }
      }
    if (x1 < 0 || x1 - x0 > 4 || y1 - y0 > 6) continue;
    const cut = Math.max(1, Math.floor((y1 - y0 + 1) / 2));
    const fk = (Math.max(0, y0 - 1) * rw + x0 + 1) * 4;
    const [r, g, b] = [d[fk], d[fk + 1], d[fk + 2]];
    c.fillStyle = `rgb(${r},${g},${b})`;
    c.fillRect(rx + x0, ry + y0, x1 - x0 + 1, cut);
    // the lid edge, a shade darker than the fur (not ink, so the iris tint leaves it alone)
    c.fillStyle = `rgb(${r * 0.55},${g * 0.55},${b * 0.55})`;
    c.fillRect(rx + x0, ry + y0 + cut - 1, x1 - x0 + 1, 1);
  }
}

/** Ears tipped outwards and down. */
function droopEars(c: CanvasRenderingContext2D, a: Anchor) {
  for (const side of [0, 1]) {
    const [ex, ey] = a.ears[side];
    const dir = side === 0 ? -1 : 1;
    // the ear itself: from its tip down to just above the head line
    const rx = ex - 4, ry = Math.max(0, ey), rw = 10, rh = 5;
    const piece = c.getImageData(rx, ry, rw, rh);
    c.clearRect(rx, ry, rw, rh);
    tmp ??= document.createElement('canvas');
    tmp.width = rw;
    tmp.height = rh;
    tmp.getContext('2d', { willReadFrequently: true })!.putImageData(piece, 0, 0);
    c.drawImage(tmp, rx + dir, ry + 2);
  }
}

/** Specks of dust in the fur, thicker the dirtier it gets, then a dingy cast. */
function dirtyCoat(c: CanvasRenderingContext2D, a: Anchor, dirt: number) {
  const w = Math.min(c.canvas.width, a.w), h = Math.min(c.canvas.height, a.foot + 1);
  const img = c.getImageData(0, 0, w, h);
  const d = img.data;
  const density = 0.05 + ((dirt - 35) / 65) * 0.16;
  const grime = dirt >= 70 ? (dirt - 70) / 30 : 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const k = (y * w + x) * 4;
      if (d[k + 3] < 250 || isInk(d, k)) continue;
      let hh = (x * 374761393 + y * 668265263) | 0;
      hh = (hh ^ (hh >>> 13)) * 1274126177;
      const v = ((hh ^ (hh >>> 16)) >>> 0) / 4294967296;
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
  c.putImageData(img, 0, 0);
}
