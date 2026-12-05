// Sprite loading, cat anchors, accessory placement and the toy catalog.

import type { ToyKind } from '@shared/types';
import { canvasSize, renderCat, type CatAnchor, type CatOpts } from './catdraw';
import { breedById, coatOf } from './coat';
import { preloadPix, renderPix } from './pixcat';

export type Anchor = CatAnchor;

const images = new Map<string, HTMLImageElement>();
const ready = new Map<string, Promise<HTMLImageElement>>();

export function img(path: string): HTMLImageElement | null {
  const i = images.get(path);
  if (i && i.complete && i.naturalWidth) return i;
  if (!ready.has(path)) loadImg(path);
  return null;
}

export function loadImg(path: string): Promise<HTMLImageElement> {
  if (!ready.has(path)) {
    ready.set(
      path,
      new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = reject;
        el.src = path;
        images.set(path, el);
      })
    );
  }
  return ready.get(path)!;
}

export const toyPath = (k: string) => `./sprites/toys/${k}.png`;
export const accPath = (k: string) => `./sprites/acc/${k}.png`;
export const iconPath = (k: string) => `./sprites/icons/${k}.png`;

export async function preloadAll() {
  preloadPix();
  await Promise.all([
    ...ACCESSORIES.map((a) => loadImg(accPath(a.id)).catch(() => null)),
    ...TOY_KINDS.map((k) => loadImg(toyPath(k)).catch(() => null)),
    ...[0, 1, 2, 3].map((i) => loadImg(toyPath(`flame${i}`)).catch(() => null)),
    loadImg(toyPath('butterfly1')).catch(() => null),
    loadImg(toyPath('box_front')).catch(() => null),
  ]);
}

// ---------------------------------------------------------------------------
// Wardrobe
// ---------------------------------------------------------------------------

export type AccSlot = 'hat' | 'face' | 'neck' | 'ear';

export interface Accessory {
  id: string;
  label: string;
  slot: AccSlot;
  dy: number; // native px offset from the anchor (scaled by head size)
  dx?: number;
  unlock: number; // level needed
}

export const ACCESSORIES: Accessory[] = [
  { id: 'bow', label: 'Ribbon bow', slot: 'ear', dy: 1, unlock: 1 },
  { id: 'beanie', label: 'Cozy beanie', slot: 'hat', dy: 11, unlock: 1 },
  { id: 'glasses', label: 'Round glasses', slot: 'face', dy: 0, unlock: 1 },
  { id: 'scarf', label: 'Knit scarf', slot: 'neck', dy: 0, unlock: 1 },
  { id: 'flowercrown', label: 'Flower crown', slot: 'hat', dy: 8, unlock: 2 },
  { id: 'shades', label: 'Cool shades', slot: 'face', dy: 0, unlock: 2 },
  { id: 'headphones', label: 'Headphones', slot: 'hat', dy: 17, unlock: 3 },
  { id: 'bandana', label: 'Bandana', slot: 'neck', dy: 0, unlock: 3 },
  { id: 'tophat', label: 'Top hat', slot: 'hat', dy: 9, unlock: 4 },
  { id: 'crown', label: 'Royal crown', slot: 'hat', dy: 8, unlock: 5 },
  { id: 'santa', label: 'Holiday hat', slot: 'hat', dy: 11, unlock: 6 },
  { id: 'wizard', label: 'Wizard hat', slot: 'hat', dy: 10, unlock: 8 },
];

export const accById = (id: string | null | undefined) => ACCESSORIES.find((a) => a.id === id);

const REF_EAR_GAP = 17;

export type CatLook = Omit<Partial<CatOpts>, 'pose' | 'coat'>;

let scratch: { c: HTMLCanvasElement; x: CanvasRenderingContext2D } | null = null;

/**
 * Draw the cat (pose, see catdraw.ts) with an optional accessory into ctx at
 * native scale, top-left at (0,0). Returns where its ears, face and feet are.
 */
/** On-screen size of the hand-drawn cat for a growth stage (kittens are small). */
export function growScale(growth = 1) {
  return 0.62 + 0.38 * Math.max(0, Math.min(1, growth));
}

/**
 * Body proportions by age (on top of the size): kittens are short and round,
 * teens long and lanky, then it fills out into an adult.
 */
export function growStretch(growth = 1): number {
  const g = Math.max(0, Math.min(1, growth));
  const kit = Math.max(0, Math.min(1, (0.6 - g) / 0.6));
  const teen = Math.max(0, 1 - Math.abs(g - 0.6) / 0.25);
  return 1 - 0.1 * kit + 0.05 * teen;
}

/** How big the cat's frame is (native pixels times its scale), for layout. */
export function catFrame(growth = 1, chonk = 0, breed?: string | null): { w: number; h: number } {
  const k = growScale(growth);
  return { w: 66 * k * growStretch(growth) * (1 + 0.16 * chonk + (breedById(breed).round ? 0.06 : 0)), h: 57 * k };
}

export function drawCat(ctx: CanvasRenderingContext2D, pose: string, accessory: string | null, breed?: string | null, look: CatLook = {}): Anchor {
  let a: Anchor;
  const pix = renderPix({ ...look, pose, coat: coatOf(breed) }, breed);
  if (pix) {
    // the hand-drawn cat, at native size: the caller scales it (kittens, chonk)
    ctx.drawImage(pix.canvas, 0, 0);
    a = { ...pix.anchor, scale: growScale(look.growth ?? 1), scaleX: growStretch(look.growth ?? 1) * (1 + 0.16 * (look.chonk ?? 0) + (breedById(breed).round ? 0.06 : 0)) };
  } else {
    // still loading: the cat drawn in code
    const r = renderCat({ ...look, pose, coat: coatOf(breed) });
    a = r.anchor;
    if (!scratch) {
      const c = document.createElement('canvas');
      scratch = { c, x: c.getContext('2d', { willReadFrequently: true })! };
    }
    if (scratch.c.width !== r.w || scratch.c.height !== r.h) {
      scratch.c.width = r.w;
      scratch.c.height = r.h;
    }
    scratch.x.putImageData(new ImageData(r.data as Uint8ClampedArray<ArrayBuffer>, r.w, r.h), 0, 0);
    ctx.drawImage(scratch.c, 0, 0);
  }
  if (a.flipped) return a;
  void canvasSize;
  const acc = accById(accessory);
  if (!acc) return a;
  const ai = img(accPath(acc.id));
  if (!ai) return a;
  const k = (a.earGap || REF_EAR_GAP) / REF_EAR_GAP;
  const w = Math.round(ai.width * k);
  const h = Math.round(ai.height * k);
  let x = 0,
    y = 0;
  if (acc.slot === 'hat') {
    x = a.head[0] - w / 2;
    y = a.head[1] - h + acc.dy * k;
  } else if (acc.slot === 'ear' && a.ears.length === 2) {
    const ear = a.ears[1];
    x = ear[0] - w / 2 + 1;
    y = ear[1] + acc.dy * k;
  } else if (acc.slot === 'face') {
    x = a.face[0] - w / 2;
    y = a.face[1] - h / 2 + acc.dy * k;
  } else if (acc.slot === 'neck') {
    x = a.face[0] - w / 2 - 2 * k;
    y = a.face[1] + 8 * k;
  } else return a;
  ctx.drawImage(ai, Math.round(x), Math.round(y), w, h);
  return a;
}

// ---------------------------------------------------------------------------
// Toys
// ---------------------------------------------------------------------------

export type ToyCategory = 'treats' | 'cozy' | 'toys' | 'chaos' | 'decor';

export interface ToyDef {
  kind: ToyKind;
  label: string;
  cat: ToyCategory;
  desc: string;
  consumable?: boolean; // food disappears after eating unless pinned
  anim?: 'flame' | 'flutter';
}

export const TOYS: ToyDef[] = [
  { kind: 'sushi', label: 'Salmon sushi', cat: 'treats', desc: 'Fills the tummy a lot', consumable: true },
  { kind: 'fish', label: 'Fresh fish', cat: 'treats', desc: 'A favourite snack', consumable: true },
  { kind: 'cupcake', label: 'Cupcake', cat: 'treats', desc: 'Sweet energy boost', consumable: true },
  { kind: 'milk', label: 'Milk bowl', cat: 'treats', desc: 'Quenches thirst', consumable: true },
  { kind: 'campfire', label: 'Campfire', cat: 'cozy', desc: 'Warm paws, happy heart', anim: 'flame' },
  { kind: 'pillow', label: 'Pillow', cat: 'cozy', desc: 'Nap spot that restores energy' },
  { kind: 'lamp', label: 'Little lamp', cat: 'cozy', desc: 'A soft glow for the desk' },
  { kind: 'yarn', label: 'Yarn ball', cat: 'toys', desc: 'Endless batting fun' },
  { kind: 'mouse', label: 'Toy mouse', cat: 'toys', desc: 'Pounce and chase' },
  { kind: 'butterfly', label: 'Butterfly', cat: 'toys', desc: 'Leap to catch it', anim: 'flutter' },
  { kind: 'box', label: 'Cardboard box', cat: 'toys', desc: 'If it fits, it sits' },
  { kind: 'flower', label: 'Sunflower', cat: 'decor', desc: 'Sniff... achoo!' },
  { kind: 'plant', label: 'House plant', cat: 'decor', desc: 'A little green friend' },
  { kind: 'heart', label: 'Heart', cat: 'decor', desc: 'Leave some love on the desk' },
  { kind: 'cucumber', label: 'Cucumber', cat: 'chaos', desc: 'A terrible surprise' },
  { kind: 'splash', label: 'Puddle', cat: 'chaos', desc: 'Grumpy wet cat incoming' },
];

export const TOY_KINDS = TOYS.map((t) => t.kind);
export const toyDef = (k: string) => TOYS.find((t) => t.kind === k);
