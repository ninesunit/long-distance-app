// Generates pixel-art clothing sprites for the cat wardrobe.
// Run: node scripts/gen-accessories.cjs   → writes acc_*.png into the sprites dir.
const fs = require('fs');
const path = require('path');
const { PNG } = require('pngjs');

const OUT = path.join(__dirname, '..', 'src', 'renderer', 'assets', 'sprites');

// char → [r,g,b,a]. '.' = transparent.
const C = {
  '.': [0, 0, 0, 0],
  K: [26, 26, 26, 255], // black
  D: [55, 55, 65, 255], // dark
  W: [245, 245, 240, 255], // white
  R: [214, 69, 69, 255], // red
  P: [242, 138, 178, 255], // pink
  G: [244, 196, 48, 255], // gold
  B: [90, 143, 214, 255], // blue
  U: [138, 95, 208, 255], // purple
  Y: [247, 224, 90, 255], // yellow
  L: [150, 205, 255, 130], // glass lens (translucent)
  O: [240, 150, 90, 255], // salmon
  F: [245, 169, 200, 255], // frosting pink
  T: [216, 168, 96, 255], // tan wrapper
  N: [138, 90, 43, 255], // brown
  E: [107, 191, 89, 255], // green
  M: [160, 216, 120, 255], // light green
  A: [90, 143, 214, 255], // water blue
  // Shade / highlight variants for depth.
  o: [201, 112, 60, 255], // salmon shadow
  f: [222, 132, 168, 255], // frosting shadow
  t: [176, 132, 72, 255], // wrapper shadow
  n: [110, 70, 35, 255], // dark brown
  e: [78, 150, 62, 255], // green shadow
  a: [58, 110, 180, 255], // blue shadow
  c: [255, 255, 245, 255], // cream highlight
  s: [130, 130, 140, 255], // gray shadow
  r: [176, 55, 55, 255], // dark red (yarn string)
  u: [110, 75, 175, 255], // purple shadow
};

const SPRITES = {
  acc_tophat: [
    '...KKKKKK...',
    '...KKKKKK...',
    '...KKKKKK...',
    '...RRRRRR...',
    '...KKKKKK...',
    '.KKKKKKKKKK.',
    '.KKKKKKKKKK.',
  ],
  acc_crown: [
    '.G.G.G.G.G.',
    '.G.G.G.G.G.',
    '.GGGGGGGGG.',
    '.GGGGGGGGG.',
    '.GGRGGGRGG.',
    '.GGGGGGGGG.',
  ],
  acc_beanie: [
    '.....WW.....',
    '...BBBBBB...',
    '..BBBBBBBB..',
    '.BBBBBBBBBB.',
    '.BBBBBBBBBB.',
    '.WWWWWWWWWW.',
  ],
  acc_wizard: [
    '......Y......',
    '......U......',
    '.....UUU.....',
    '.....UYU.....',
    '....UUUUU....',
    '....UUUUU....',
    '...UUUYUUU...',
    '..UUUUUUUUU..',
    '.UUUUUUUUUUU.',
    'UUUUUUUUUUUUU',
  ],
  acc_bow: ['PP......PP', 'PPPP..PPPP', 'PPPWWWWPPP', 'PPPWWWWPPP', 'PPPP..PPPP', 'PP......PP'],
  acc_shades: ['KKKK..KKKK', 'KDDK..KDDK', 'KDDKKKKDDK', 'KDDK..KDDK', 'KKKK..KKKK'],
  acc_glasses: ['KKKK..KKKK', 'KLLK..KLLK', 'KLLKKKKLLK', 'KLLK..KLLK', 'KKKK..KKKK'],
  acc_scarf: [
    'RRRRRRRRRRRR',
    'RRRRRRRRRRRR',
    'RRRWWWWRRRR.',
    'RRRRRRRRRRRR',
    '....RRRR....',
    '....RRRR....',
    '....RWWR....',
    '....RRRR....',
  ],
  // Dock button icons.
  icon_walkie: [
    '.....K....',
    '.....K....',
    '..KKKKKKK.',
    '..KWWWWWK.',
    '..KWWWWWK.',
    '..KKKKKKK.',
    '..KRKRKRK.',
    '..KKKKKKK.',
    '..KKKKKKK.',
  ],
  icon_camera: [
    '...KK.......',
    'KKKKKKKKKKKK',
    'KGKKKKKKKKGK',
    'KKKDDDDDDKKK',
    'KKKDLLLLDKKK',
    'KKKDLLLLDKKK',
    'KKKDDDDDDKKK',
    'KKKKKKKKKKKK',
  ],

  // Sandbox toys & treats — detailed, shaded pixel art.
  sb_sushi: [
    '..oOOOOOOo....',
    '.oOOOOOOOOo...',
    '.OOcOOOOOOO...',
    '.cWWWWWWWWc...',
    '.WWWWWWWWWW...',
    '.WWWWWWWWWW...',
    '.sWWWWWWWWs...',
    '..ssssssss....',
  ],
  sb_cupcake: [
    '.....R......',
    '....FfF.....',
    '...FFFFF....',
    '..FcFFFFF...',
    '.FFFFFFFFF..',
    '.cFFFFFFFf..',
    '..TTTTTTT...',
    '.TtTtTtTt...',
    '.TtTtTtTt...',
    '..tTTTTt....',
  ],
  sb_milk: [
    '.KKKKKKK..',
    '.KWWWWWK..',
    '.KcWWWWK..',
    '.KWWWWWK..',
    '.KWWWWWK..',
    '.KWWWWWK..',
    '.KsWWWsK..',
    '.KKKKKKK..',
    '..K...K...',
  ],
  sb_pillow: [
    '..BBBBBBBBBB..',
    '.BBBBBBBBBBBB.',
    'BBBBBcWWcBBBBB',
    'BBBBBWWWWBBBBB',
    'BBBBBBBBBBBBBB',
    'BaBBBBBBBBBBaB',
    '.aaaaaaaaaaaa.',
    '..aaaaaaaaaa..',
  ],
  sb_flower: [
    '...Y.Y.Y...',
    '..YYYYYYY..',
    '.YYYNNNYYY.',
    '.YYNnnnNYY.',
    '.YYYNNNYYY.',
    '..YYYYYYY..',
    '....E......',
    '...MEe.....',
    '....E......',
    '....e......',
  ],
  sb_yarn: [
    '..RRRRRR..',
    '.RRRRRRRR.',
    'RRrRRRrRRR',
    'RRRrRRRRRR',
    'RRRRrRRrRR',
    'RrRRRRRRRR',
    '.RRrRRRRR.',
    '..RRRRRR..',
  ],
  sb_butterfly: [
    '.UU...UU..',
    'UUUU.UUUU.',
    'UuUU.UUuU.',
    'UUUUKUUUU.',
    'UUUUKUUUU.',
    'UuUU.UUuU.',
    'UUUU.UUUU.',
    '.UU...UU..',
  ],
  sb_cucumber: [
    '...eEEEEe...',
    '..EEEEEEEE..',
    '.EEMEEEMEEe.',
    '.EEEEEEEEEEe',
    '..EEEEEEEE..',
    '...eEEEEe...',
  ],
  sb_splash: ['..a....a..', '.AA....AA.', '.AAAAAAAA.', 'AAAAAAAAAA', 'AAAAAAAAAA', '.AaAAAAaA.', '..aAAAAa..'],
};

for (const [name, grid] of Object.entries(SPRITES)) {
  const h = grid.length;
  const w = Math.max(...grid.map((r) => r.length));
  const png = new PNG({ width: w, height: h });
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const ch = grid[y][x] || '.';
      const [r, g, b, a] = C[ch] || C['.'];
      const idx = (y * w + x) * 4;
      png.data[idx] = r;
      png.data[idx + 1] = g;
      png.data[idx + 2] = b;
      png.data[idx + 3] = a;
    }
  }
  const file = path.join(OUT, `${name}.png`);
  fs.writeFileSync(file, PNG.sync.write(png));
  console.log(`wrote ${name}.png (${w}x${h})`);
}
