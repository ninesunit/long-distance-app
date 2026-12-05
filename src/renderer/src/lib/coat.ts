// Cat coats. The cat is drawn in code (catdraw.ts), so a coat is just a
// colour ramp plus a pattern the renderer paints while it shades the fur.

import { LILAC, type Coat } from './catdraw';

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
  round?: boolean;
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
  { id: 'british', label: 'British shorthair', desc: 'Plush blue grey with copper eyes', fur: ['#363c4a', '#4f5668', '#6a7285', '#878fa3', '#a6adbe', '#ced3df'], eyes: '#ea9445', round: true },
  { id: 'chocolate', label: 'Brown British shorthair', desc: 'Round, plush chocolate brown with copper eyes', fur: ['#2e1d14', '#4a3022', '#6b4632', '#8a5d43', '#a87b5e', '#c9a184'], eyes: '#e08a3c', round: true },
  { id: 'calico', label: 'Calico', desc: 'White with orange and black patches', fur: WHITE, marks: ORANGE, marks2: BLACK, pattern: 'calico', eyes: '#9ccf5a' },
];

export const breedById = (id: string | null | undefined) => BREEDS.find((b) => b.id === id) ?? BREEDS[0];

const coatCache = new Map<string, Coat>();
/** The renderer's coat for a breed id. */
export function coatOf(id: string | null | undefined): Coat {
  const b = breedById(id);
  let c = coatCache.get(b.id);
  if (!c) coatCache.set(b.id, (c = { fur: b.fur ?? LILAC, marks: b.marks, marks2: b.marks2, pattern: b.pattern, eyes: b.eyes, round: b.round }));
  return c;
}
