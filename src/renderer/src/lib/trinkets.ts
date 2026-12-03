// Little things the cat finds and brings you, drawn in code as pixel art.
// '.' is transparent; every other character is a colour from the palette.

const INK = '#2a1438';

export interface Trinket {
  id: string;
  label: string;
  rows: string[];
  pal: Record<string, string>;
}

export const TRINKETS: Trinket[] = [
  {
    id: 'clover',
    label: 'four-leaf clover',
    rows: [
      '...oo..oo...',
      '..oggooggo..',
      '..ogGgoGgo..',
      '...oggggo...',
      '.oo.oggo.oo.',
      'oggooggoggo.',
      'ogGgggggGgo.',
      '.oggooggggo.',
      '..oo.oo.oo..',
      '......os....',
      '.....os.....',
      '....os......',
    ],
    pal: { o: INK, g: '#5fbf5a', G: '#9be38a', s: '#4a8f3f' },
  },
  {
    id: 'bottlecap',
    label: 'shiny bottle cap',
    rows: [
      '...oooooo...',
      '..orrrrrro..',
      '.orRrrrrrro.',
      'orRwrrrrrrro',
      'orRrrrrrrrro',
      'orrrrrrrrrro',
      'orrrrrrrrrdo',
      'orrrrrrrrrdo',
      '.orrrrrrrdo.',
      '..odddddo...',
      '...oooooo...',
    ],
    pal: { o: INK, r: '#e0525e', R: '#f58a92', w: '#ffffff', d: '#a8323c' },
  },
  {
    id: 'feather',
    label: 'soft feather',
    rows: [
      '.........oo.',
      '........obbo',
      '.......obBbo',
      '......obBbo.',
      '.....obBbbo.',
      '....obBbbo..',
      '...obBbbo...',
      '..obBbbo....',
      '..obbbo.....',
      '.oqoo.......',
      'oqo.........',
      'oo..........',
    ],
    pal: { o: INK, b: '#8ec5ef', B: '#d4ecff', q: '#c7a77a' },
  },
  {
    id: 'shell',
    label: 'tiny seashell',
    rows: [
      '....oooo....',
      '...oppppo...',
      '..opPpPppo..',
      '.opPpPpPppo.',
      'opPpPpPpPppo',
      'opPpPpPpPppo',
      'oppPpPpPpppo',
      '.opppppppppo',
      '..oodppdoo..',
      '....oddo....',
      '.....oo.....',
    ],
    pal: { o: INK, p: '#f5b8b0', P: '#ffe1dc', d: '#d98a80' },
  },
  {
    id: 'marble',
    label: 'glass marble',
    rows: [
      '...oooooo...',
      '..obbbbbbo..',
      '.obwwbbbbbo.',
      'obwwbbbybbbo',
      'obwbbbyybbbo',
      'obbbbyybbbbo',
      'obbbyybbbbdo',
      'obbbybbbbbdo',
      '.obbbbbbbdo.',
      '..obbbbddo..',
      '...oooooo...',
    ],
    pal: { o: INK, b: '#7fc8d8', w: '#ffffff', y: '#ffd97d', d: '#4f97a8' },
  },
  {
    id: 'leaf',
    label: 'autumn leaf',
    rows: [
      '.....oo.....',
      '....oaao....',
      '..ooaAaaoo..',
      '.oaaaAaaaao.',
      'oaaAaAaAaaao',
      '.oaaAAAaaao.',
      '..oaaAaaao..',
      '.oaaaAaaaao.',
      '..oooAooo...',
      '.....so.....',
      '.....so.....',
      '......o.....',
    ],
    pal: { o: INK, a: '#ec9748', A: '#c45d27', s: '#8a5a33' },
  },
  {
    id: 'button',
    label: 'lost button',
    rows: [
      '...oooooo...',
      '..olllllllo.',
      '.olLLLLLLlo.',
      'olLlllllLlo.',
      'olLlollolLlo',
      'olLlllllLllo',
      'olLlollolLlo',
      'olLlllllLlo.',
      '.olLLLLLLlo.',
      '..olllllllo.',
      '...oooooo...',
    ],
    pal: { o: INK, l: '#cfc6e2', L: '#a99bc9' },
  },
  {
    id: 'star',
    label: 'fallen star',
    rows: [
      '.....oo.....',
      '....oyyo....',
      '....oyyo....',
      'oooooyyooooo',
      'oyyyyYyyyyyo',
      '.oyyYYYyyyo.',
      '..oyyYyyyo..',
      '..oyyyyyyo..',
      '.oyyyooyyyo.',
      '.oyyo..oyyo.',
      'oooo....oooo',
    ],
    pal: { o: INK, y: '#ffd97d', Y: '#fff6c9' },
  },
];

/** A wrapped parcel, for links and notes. */
export const PARCEL: Trinket = {
  id: 'parcel',
  label: 'parcel',
  rows: [
    '....oo...oo....',
    '...orro.orro...',
    '....oorrroo....',
    'ooooooorooooooo',
    'ollllllrllllllo',
    'ollllllrllllllo',
    'oLLLLLLrLLLLLLo',
    'ollllllrllllllo',
    'ollllllrllllllo',
    'ollllllrllllllo',
    'oddddddrddddddo',
    'ooooooooooooooo',
  ],
  pal: { o: INK, l: '#f2d7a4', L: '#e6c486', d: '#cfa96a', r: '#e0525e' },
};

/** A sealed letter, carried in the cat's mouth. */
export const ENVELOPE: Trinket = {
  id: 'envelope',
  label: 'letter',
  rows: [
    'oooooooooooooo',
    'owwwwwwwwwwwwo',
    'odwwwwwwwwwwdo',
    'owddwwwwwwddwo',
    'owwwddwwddwwwo',
    'owwwwwrrwwwwwo',
    'owwwwrrrrwwwwo',
    'owwwwwrrwwwwwo',
    'owwwwwwwwwwwwo',
    'oooooooooooooo',
  ],
  pal: { o: INK, w: '#fff7e6', d: '#e9d6b4', r: '#e0525e' },
};

/** A file: a page with a folded corner. */
export const FILE: Trinket = {
  id: 'file',
  label: 'file',
  rows: [
    'oooooooo....',
    'owwwwwwoo...',
    'owwwwwwodo..',
    'owggggwoddo.',
    'owwwwwwoooo.',
    'owggggggwwo.',
    'owwwwwwwwwo.',
    'owggggggwwo.',
    'owwwwwwwwwo.',
    'owgggggwwwo.',
    'owwwwwwwwwo.',
    'ooooooooooo.',
  ],
  pal: { o: INK, w: '#eef4ff', d: '#b9c8e6', g: '#8ea2cc' },
};

export const trinketById = (id: string | undefined) => TRINKETS.find((t) => t.id === id) ?? TRINKETS[0];

const cache = new Map<string, string>();

/** The trinket as a crisp image URL, `px` screen pixels per art pixel. */
export function trinketUrl(t: Trinket, px = 4): string {
  const key = `${t.id}:${px}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const w = Math.max(...t.rows.map((r) => r.length));
  const c = document.createElement('canvas');
  c.width = w * px;
  c.height = t.rows.length * px;
  const ctx = c.getContext('2d')!;
  t.rows.forEach((row, y) =>
    [...row].forEach((ch, x) => {
      const col = t.pal[ch];
      if (!col) return;
      ctx.fillStyle = col;
      ctx.fillRect(x * px, y * px, px, px);
    })
  );
  const url = c.toDataURL();
  cache.set(key, url);
  return url;
}

/** Pick something to find: anything but the last one. */
export function randomTrinket(last?: string): Trinket {
  const pool = TRINKETS.filter((t) => t.id !== last);
  return pool[Math.floor(Math.random() * pool.length)];
}
