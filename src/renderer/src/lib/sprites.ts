// Sprite loading, cat anchors, accessory placement and the toy catalog.

import anchorsJson from '../../../../assets/sprites/cat/anchors.json';
import type { ToyKind } from '@shared/types';
import { coatImage, tintEyes } from './coat';

export interface Anchor {
  eyes: { x: number; y: number }[];
  ears: [number, number][];
  face?: [number, number];
  head?: [number, number];
  earGap?: number;
  eyeGap?: number;
  foot: number;
  w: number;
  h: number;
}

export const ANCHORS = anchorsJson as unknown as Record<string, Anchor>;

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

export const catPath = (pose: string) => `./sprites/cat/${pose}.png`;
export const toyPath = (k: string) => `./sprites/toys/${k}.png`;
export const accPath = (k: string) => `./sprites/acc/${k}.png`;
export const iconPath = (k: string) => `./sprites/icons/${k}.png`;

export const CAT_POSES = ['stand', 'walk0', 'walk1', 'walk2', 'walk3', 'sit', 'sleep', 'jump', 'carry'];
export const CAT_VARIANTS = CAT_POSES.flatMap((p) => [p, `${p}_blink`, `${p}_happy`]).filter((p) => {
  const base = p.split('_')[0];
  return !p.includes('_') || (ANCHORS[base]?.eyes?.length ?? 0) > 0;
});

export async function preloadAll() {
  await Promise.all([
    ...CAT_VARIANTS.map((p) => loadImg(catPath(p)).catch(() => null)),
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

/**
 * Draw the cat (pose) with an optional accessory into ctx at native scale,
 * with the sprite's top-left at (0,0). Returns false if images aren't ready.
 */
export function drawCat(
  ctx: CanvasRenderingContext2D,
  pose: string,
  accessory: string | null,
  /** Runs after the body is drawn and before the accessory (for eye and ear tweaks). */
  post?: (ctx: CanvasRenderingContext2D, a: Anchor) => void,
  breed?: string | null
): boolean {
  const base = pose.split('_')[0];
  const a = ANCHORS[base];
  const exact = img(catPath(pose));
  const im = exact ?? img(catPath(base));
  if (!im || !a) return false;
  ctx.drawImage(coatImage(im, exact ? pose : base, a, breed), 0, 0);
  post?.(ctx, a);
  if (!pose.includes('_')) tintEyes(ctx, a, breed);
  const acc = accById(accessory);
  if (!acc) return true;
  const ai = img(accPath(acc.id));
  if (!ai) return true;
  const k = (a.earGap ?? REF_EAR_GAP) / REF_EAR_GAP;
  const w = Math.round(ai.width * k);
  const h = Math.round(ai.height * k);
  let x = 0,
    y = 0;
  if (acc.slot === 'hat' && a.head) {
    x = a.head[0] - w / 2;
    y = a.head[1] - h + acc.dy * k;
  } else if (acc.slot === 'ear' && a.ears.length === 2) {
    const ear = a.ears[1];
    x = ear[0] - w / 2 + 1;
    y = ear[1] + acc.dy * k;
  } else if (acc.slot === 'face' && a.face) {
    x = a.face[0] - w / 2;
    y = a.face[1] - h / 2 + acc.dy * k;
  } else if (acc.slot === 'neck' && a.face) {
    x = a.face[0] - w / 2 - 2 * k;
    y = a.face[1] + 8 * k;
  } else return true;
  ctx.drawImage(ai, Math.round(x), Math.round(y), w, h);
  return true;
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
