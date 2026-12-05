// Small pixel-art bits for the cat's life around the computer: the leaf it
// floats down under, the parcel a new download arrives in, and the little
// pictures for what the partner is up to. Drawn straight onto the overlay.

const INK = '#2a1438';

/** Draw rows of palette letters, one art pixel = p screen px, top-left at (x, y). */
export function pixels(ctx: CanvasRenderingContext2D, rows: string[], pal: Record<string, string>, x: number, y: number, p: number) {
  for (let r = 0; r < rows.length; r++)
    for (let c = 0; c < rows[r].length; c++) {
      const k = rows[r][c];
      if (k === '.') continue;
      ctx.fillStyle = pal[k];
      ctx.fillRect(Math.round(x + c * p), Math.round(y + r * p), Math.ceil(p), Math.ceil(p));
    }
}

const LEAF = [
  '......ooo......',
  '....oogglo.....',
  '..ooggglggoo...',
  '.ogggglgggggo..',
  'oggggglggggggo.',
  'ooooooloooooooo',
  '......l........',
  '.....l.l.......',
  '....l...l......',
  '...l.....l.....',
];
const LEAF_PAL = { o: INK, g: '#8ccf7e', l: '#5a9a4e' };

/** A big leaf held up like a parachute, strings down to the cat at (cx, top). */
export function drawLeaf(ctx: CanvasRenderingContext2D, cx: number, top: number, p: number, sway: number) {
  ctx.save();
  ctx.translate(cx, top);
  ctx.rotate(sway);
  pixels(ctx, LEAF, LEAF_PAL, -7.5 * p, -LEAF.length * p, p);
  ctx.restore();
}

const PARCEL = [
  '.oooooooooo.',
  'obbbbyybbbbo',
  'obbbbyybbbbo',
  'oooooyyooooo',
  'obbbbyybbbbo',
  'obbbbyybbbbo',
  'obbbbyybbbbo',
  'obbbbyybbbbo',
  '.oooooooooo.',
];
const PARCEL_PAL = { o: INK, b: '#e2b07a', y: '#f27c9a' };
const CHUTE = ['..oooooooo..', '.owwrwwrwwo.', 'owwrwwwwrwwo', 'oooooooooooo', '.l........l.', '..l......l..', '...l....l...'];
const CHUTE_PAL = { o: INK, w: '#fffaf0', r: '#f27c9a', l: INK };

/** A download parcel: (x, foot) is its bottom centre. */
export function drawParcel(ctx: CanvasRenderingContext2D, x: number, foot: number, p: number, chute: boolean, sway = 0) {
  const w = PARCEL[0].length * p;
  const h = PARCEL.length * p;
  if (chute) {
    ctx.save();
    ctx.translate(x, foot - h);
    ctx.rotate(sway);
    pixels(ctx, CHUTE, CHUTE_PAL, -6 * p, -CHUTE.length * p, p);
    ctx.restore();
  }
  pixels(ctx, PARCEL, PARCEL_PAL, x - w / 2, foot - h, p);
  return { x: x - w / 2, y: foot - h, w, h };
}

/** Thought-bubble pictures (9 wide) for what the partner is doing. */
export const ACTIVITY_THOUGHTS: Record<string, { pal: Record<string, string>; px: string[] }> = {
  game: {
    pal: { o: INK, g: '#b9a4f0', w: '#ffffff', r: '#f27c9a' },
    px: ['.........', '.ooooooo.', 'oggggggro', 'owgggggo.', 'ogggrgggo', 'oggoooggo', '.oo...oo.'],
  },
  film: {
    pal: { o: INK, s: '#9fd2f5', y: '#ffd97d' },
    px: ['ooooooooo', 'osssssss'+'o', 'ossyyssso', 'ossyyysso', 'ossyyssso', 'osssssss'+'o', 'ooooooooo'],
  },
  call: {
    pal: { o: INK, m: '#cfc6e2', r: '#f27c9a' },
    px: ['..ooooo..', '.o.....o.', 'o.......o', 'orr...rro', 'orr...rro', '.......o.', '.....oo..'],
  },
  code: {
    pal: { o: INK, m: '#8ccf7e' },
    px: ['.........', '..o...o..', '.o..o..o.', 'o..o....o', '.o.o...o.', '..o...o..', '.........'],
  },
};

/** A tiny water bottle the cat brings at break time. */
const BOTTLE = ['..oo..', '.owwo.', '.oooo.', 'obbbbo', 'obwbbo', 'obwbbo', 'obbbbo', 'obbbbo', '.oooo.'];
const BOTTLE_PAL = { o: INK, w: '#ffffff', b: '#9fd2f5' };
export function drawBottle(ctx: CanvasRenderingContext2D, x: number, foot: number, p: number) {
  pixels(ctx, BOTTLE, BOTTLE_PAL, x - 3 * p, foot - BOTTLE.length * p, p);
}

/** A little bucket of popcorn for film night. */
const POPCORN = ['.wywyw.', 'wywwywy', '.wywyw.', 'orwrwro', '.rwrwr.', '.rwrwr.', '..ooo..'];
const POPCORN_PAL = { o: INK, w: '#fffaf0', y: '#ffd97d', r: '#f27c9a' };
export function drawPopcorn(ctx: CanvasRenderingContext2D, x: number, foot: number, p: number) {
  pixels(ctx, POPCORN, POPCORN_PAL, x - 3.5 * p, foot - POPCORN.length * p, p);
}

/** A paw pressed against the glass: toe beans and the big pad. */
const PAW = ['.oo.oo.', 'oppoppo', 'oppoppo', '.oo.oo.', '..ooo..', '.opppo.', 'opppppo', 'opppppo', '.ooooo.'];
const PAW_PAL = { o: INK, p: '#f6a8bf' };
const PAW_SMUDGE = { o: 'rgba(110,96,130,0.9)', p: 'rgba(255,255,255,1)' };
export function drawPaw(ctx: CanvasRenderingContext2D, cx: number, cy: number, p: number, smudge = false) {
  pixels(ctx, PAW, smudge ? PAW_SMUDGE : PAW_PAL, cx - 3.5 * p, cy - 4.5 * p, p);
}
