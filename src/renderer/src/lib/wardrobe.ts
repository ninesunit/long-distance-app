// Cat wardrobe. Accessories layer over the cat sprite at a slot-relative offset.
// `emoji` is a placeholder; drop a pixel-art PNG path into `icon` to upgrade any
// item without touching layout. Offsets/scale are fractions of the cat's size.

export type AccessorySlot = 'hat' | 'face' | 'neck';

export interface Accessory {
  id: string;
  label: string;
  emoji: string;
  icon?: string; // optional pixel sprite (./sprites/...)
  slot: AccessorySlot;
  scale: number; // fraction of cat size
  dx: number; // x offset (fraction of cat size)
  dy: number; // y offset (fraction of cat size; negative = up)
}

// Offsets are fractions of the cat's box. The cat faces right by default, with
// its head up-and-right of center — so accessories sit at +dx (toward the head)
// and negative dy (up). They flip automatically when the cat turns.
export const ACCESSORIES: Accessory[] = [
  { id: 'tophat', label: 'Top Hat', emoji: '🎩', icon: './sprites/acc_tophat.png', slot: 'hat', scale: 0.32, dx: 0.12, dy: -0.3 },
  { id: 'crown', label: 'Crown', emoji: '👑', icon: './sprites/acc_crown.png', slot: 'hat', scale: 0.3, dx: 0.12, dy: -0.28 },
  { id: 'beanie', label: 'Beanie', emoji: '🧢', icon: './sprites/acc_beanie.png', slot: 'hat', scale: 0.34, dx: 0.12, dy: -0.26 },
  { id: 'wizard', label: 'Wizard', emoji: '🧙', icon: './sprites/acc_wizard.png', slot: 'hat', scale: 0.4, dx: 0.12, dy: -0.34 },
  { id: 'bow', label: 'Bow', emoji: '🎀', icon: './sprites/acc_bow.png', slot: 'hat', scale: 0.22, dx: 0.02, dy: -0.22 },
  { id: 'shades', label: 'Shades', emoji: '🕶️', icon: './sprites/acc_shades.png', slot: 'face', scale: 0.28, dx: 0.15, dy: -0.05 },
  { id: 'glasses', label: 'Glasses', emoji: '👓', icon: './sprites/acc_glasses.png', slot: 'face', scale: 0.28, dx: 0.15, dy: -0.04 },
  { id: 'scarf', label: 'Scarf', emoji: '🧣', icon: './sprites/acc_scarf.png', slot: 'neck', scale: 0.34, dx: 0.05, dy: 0.12 },
];

const BY_ID: Record<string, Accessory> = Object.fromEntries(ACCESSORIES.map((a) => [a.id, a]));

export function accessoryById(id: string | null | undefined): Accessory | undefined {
  return id ? BY_ID[id] : undefined;
}
