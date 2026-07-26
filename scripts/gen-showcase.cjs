// Composites the game's own pixel sprites into showcase images for the README.
// Run: node scripts/gen-showcase.cjs
const fs = require('fs');
const path = require('path');
const { PNG } = require('pngjs');

const SP = path.join(__dirname, '..', 'src', 'renderer', 'assets', 'sprites');
const OUT = path.join(__dirname, '..', 'docs');
if (!fs.existsSync(OUT)) fs.mkdirSync(OUT, { recursive: true });

const read = (name) => PNG.sync.read(fs.readFileSync(path.join(SP, name)));

function blit(t, TW, TH, src, dx, dy, dw, dh, flip = false) {
  for (let y = 0; y < dh; y++)
    for (let x = 0; x < dw; x++) {
      const sx = Math.floor(((flip ? dw - 1 - x : x) / dw) * src.width);
      const sy = Math.floor((y / dh) * src.height);
      const si = (sy * src.width + sx) * 4;
      const a = src.data[si + 3] / 255;
      if (a <= 0.02) continue;
      const tx = Math.round(dx + x);
      const ty = Math.round(dy + y);
      if (tx < 0 || ty < 0 || tx >= TW || ty >= TH) continue;
      const ti = (ty * TW + tx) * 4;
      for (let c = 0; c < 3; c++) t.data[ti + c] = src.data[si + c] * a + t.data[ti + c] * (1 - a);
      t.data[ti + 3] = 255;
    }
}
function fill(t, TW, x0, y0, w, h, [r, g, b]) {
  for (let y = y0; y < y0 + h; y++)
    for (let x = x0; x < x0 + w; x++) {
      const i = (y * TW + x) * 4;
      t.data[i] = r;
      t.data[i + 1] = g;
      t.data[i + 2] = b;
      t.data[i + 3] = 255;
    }
}

// ── Hero image ──────────────────────────────────────────────────────────────
const TW = 900;
const TH = 420;
const hero = new PNG({ width: TW, height: TH });
fill(hero, TW, 0, 0, TW, TH, [255, 241, 230]); // cozy cream
fill(hero, TW, 0, 0, TW, 8, [74, 53, 70]); // ink frame
fill(hero, TW, 0, TH - 8, TW, 8, [74, 53, 70]);
fill(hero, TW, 0, TH - 70, TW, 62, [255, 214, 232]); // blush "floor"
fill(hero, TW, 0, TH - 72, TW, 3, [74, 53, 70]);

const catSize = 260;
const catX = TW / 2 - catSize / 2;
const catY = TH - 70 - catSize + 30;
const cat = read('pixel_cat_sit.png');
blit(hero, TW, TH, cat, catX, catY, catSize, catSize);
// top hat on the head (head ≈ +0.12, -0.30 of the sprite box)
const hat = read('acc_tophat.png');
const hw = catSize * 0.32;
blit(hero, TW, TH, hat, catX + catSize * 0.6 - hw / 2, catY + catSize * 0.29 - (hw * hat.height) / hat.width, hw, (hw * hat.height) / hat.width);

// toys scattered along the floor
const toys = ['sb_sushi', 'sb_yarn', 'sb_milk', 'sb_cupcake', 'sb_flower', 'sb_butterfly', 'sb_pillow'];
toys.forEach((n, i) => {
  const s = read(n + '.png');
  const w = 58;
  const h = (w * s.height) / s.width;
  const x = i < 3 ? 70 + i * 78 : TW - 70 - (i - 2) * 78;
  blit(hero, TW, TH, s, x, TH - 66 - h, w, h);
});
fs.writeFileSync(path.join(OUT, 'hero.png'), PNG.sync.write(hero));
console.log('wrote docs/hero.png');

// ── Wardrobe strip ──────────────────────────────────────────────────────────
const acc = ['acc_tophat', 'acc_crown', 'acc_beanie', 'acc_wizard', 'acc_bow', 'acc_shades', 'acc_glasses', 'acc_scarf'];
const cellW = 96;
const SW = acc.length * cellW;
const SH = 110;
const strip = new PNG({ width: SW, height: SH });
fill(strip, SW, 0, 0, SW, SH, [255, 248, 240]);
acc.forEach((n, i) => {
  fill(strip, SW, i * cellW + 4, 4, cellW - 8, SH - 8, [255, 241, 230]);
  const s = read(n + '.png');
  const w = 60;
  const h = (w * s.height) / s.width;
  blit(strip, SW, SH, s, i * cellW + (cellW - w) / 2, (SH - h) / 2, w, h);
});
fs.writeFileSync(path.join(OUT, 'wardrobe.png'), PNG.sync.write(strip));
console.log('wrote docs/wardrobe.png');
