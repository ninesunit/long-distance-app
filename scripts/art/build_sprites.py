#!/usr/bin/env python3
"""Builds every sprite the app uses into assets/sprites/.

  cat/      cat poses (from the generated renders, palette-unified) plus
            derived blink / happy-eye frames and accessory anchor points
  toys/     food, toys and cozy things that can be dropped on the desktop
  acc/      wardrobe accessories
  icons/    dock and app icons

Run: python3 scripts/art/build_sprites.py"""
import json
import math
import os
import sys

import numpy as np
from PIL import Image

sys.path.insert(0, os.path.dirname(__file__))
from pixelart import Art, PAL, OUTLINE, mix  # noqa: E402

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
SRC = os.path.join(os.path.dirname(__file__), 'src')
OUT = os.path.join(ROOT, 'assets', 'sprites')
for d in ('cat', 'toys', 'acc', 'icons'):
    os.makedirs(os.path.join(OUT, d), exist_ok=True)


def lum(c):
    return 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]


# ---------------------------------------------------------------------------
# Cat
# ---------------------------------------------------------------------------
CAT_POSES = ['stand', 'walk0', 'walk1', 'walk2', 'walk3', 'sit', 'sleep', 'jump']


def kmeans(pixels, k, iters=25):
    rng = np.random.default_rng(7)
    cent = pixels[rng.choice(len(pixels), k, replace=False)].astype(float)
    for _ in range(iters):
        d = ((pixels[:, None, :] - cent[None]) ** 2).sum(2)
        lab = d.argmin(1)
        for i in range(k):
            sel = pixels[lab == i]
            if len(sel):
                cent[i] = sel.mean(0)
    return cent.round().astype(int)


def build_cat():
    imgs = {n: np.array(Image.open(os.path.join(SRC, f'cat_{n}.png')).convert('RGBA')) for n in CAT_POSES}
    allpx = np.concatenate([a[a[..., 3] > 0][:, :3] for a in imgs.values()])
    pal = kmeans(allpx.astype(float), 18)
    # make the darkest palette entry the exact outline colour
    darkest = int(np.argmin([lum(c) for c in pal]))
    pal[darkest] = OUTLINE
    anchors = {}
    for name, a in imgs.items():
        rgb = a[..., :3].astype(int)
        opaque = a[..., 3] > 0
        d = ((rgb[:, :, None, :] - pal[None, None]) ** 2).sum(3)
        snapped = pal[d.argmin(2)]
        out = np.zeros_like(a)
        out[..., :3] = snapped
        out[..., 3] = np.where(opaque, 255, 0)
        # pad 2px so later transforms never clip the outline
        out = np.pad(out, ((2, 2), (2, 2), (0, 0)))
        Image.fromarray(out.astype(np.uint8)).save(os.path.join(OUT, 'cat', f'{name}.png'))
        info = find_face(out, name)
        fix_anchors(name, info)
        anchors[name] = info
        if info.get('eyes'):
            for variant in ('blink', 'happy'):
                v = eye_variant(out, info, variant)
                Image.fromarray(v).save(os.path.join(OUT, 'cat', f'{name}_{variant}.png'))
        anchors[name]['w'] = int(out.shape[1])
        anchors[name]['h'] = int(out.shape[0])
    with open(os.path.join(OUT, 'cat', 'anchors.json'), 'w') as f:
        json.dump(anchors, f, indent=1)
    return anchors


def find_face(a, name):
    h, w = a.shape[:2]
    alpha = a[..., 3] > 0
    L = (0.299 * a[..., 0] + 0.587 * a[..., 1] + 0.114 * a[..., 2])
    dark = (L < 75) & alpha
    bright = (L > 228) & alpha
    # Eye glints: bright pixels touching dark pixels on 2+ sides, inside the body
    eyes = []
    seen = np.zeros_like(alpha)
    for y in range(2, h - 2):
        for x in range(2, w - 2):
            if not bright[y, x]:
                continue
            nd = sum(dark[y + dy, x + dx] for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1), (1, 1), (1, -1), (-1, 1), (-1, -1)))
            if nd < 4:
                continue
            # flood the dark blob around the glint
            comp = []
            stack = [(y + dy, x + dx) for dy in (-1, 0, 1) for dx in (-1, 0, 1)]
            while stack:
                yy, xx = stack.pop()
                if 0 <= yy < h and 0 <= xx < w and dark[yy, xx] and not seen[yy, xx]:
                    seen[yy, xx] = True
                    comp.append((yy, xx))
                    if len(comp) > 30:
                        break
                    stack += [(yy + 1, xx), (yy - 1, xx), (yy, xx + 1), (yy, xx - 1)]
            if 3 <= len(comp) <= 30:
                ys = [p[0] for p in comp]
                xs = [p[1] for p in comp]
                eyes.append(dict(x=(min(xs) + max(xs)) / 2, y=(min(ys) + max(ys)) / 2, x0=min(xs), x1=max(xs), y0=min(ys), y1=max(ys), glint=[int(x), int(y)]))
    eyes.sort(key=lambda e: e['x'])
    if len(eyes) > 2:
        # keep the pair closest in height
        best = None
        for i in range(len(eyes)):
            for j in range(i + 1, len(eyes)):
                sc = abs(eyes[i]['y'] - eyes[j]['y']) + abs(abs(eyes[i]['x'] - eyes[j]['x']) - 10) * 0.3
                if best is None or sc < best[0]:
                    best = (sc, i, j)
        eyes = [eyes[best[1]], eyes[best[2]]]
    # Ears: top silhouette peaks on the head side
    tops = np.array([np.argmax(alpha[:, x]) if alpha[:, x].any() else h for x in range(w)])
    if eyes:
        cx = (eyes[0]['x'] + eyes[-1]['x']) / 2
        lo, hi = int(cx - 22), int(cx + 22)
    else:
        lo, hi = int(w * 0.45), w
    peaks = []
    for x in range(max(1, lo), min(w - 1, hi)):
        t = tops[x]
        if t >= h:
            continue
        if all(t <= tops[max(0, x - k)] and t <= tops[min(w - 1, x + k)] for k in (1, 2, 3)):
            if not peaks or x - peaks[-1][0] > 3:
                peaks.append((x, int(t)))
            elif t < peaks[-1][1]:
                peaks[-1] = (x, int(t))
    peaks.sort(key=lambda p: p[1])
    ears = sorted(peaks[:2], key=lambda p: p[0])
    info = dict(eyes=eyes, ears=[list(map(int, e)) for e in ears])
    if eyes:
        e0, e1 = eyes[0], eyes[-1]
        info['face'] = [round((e0['x'] + e1['x']) / 2, 1), round((e0['y'] + e1['y']) / 2, 1)]
        info['eyeGap'] = round(abs(e1['x'] - e0['x']), 1)
    if len(ears) == 2:
        info['head'] = [round((ears[0][0] + ears[1][0]) / 2, 1), round((ears[0][1] + ears[1][1]) / 2, 1)]
        info['earGap'] = int(abs(ears[1][0] - ears[0][0]))
    # Ground contact: lowest opaque row
    rows = np.where(alpha.any(1))[0]
    info['foot'] = int(rows.max())
    return info


def fix_anchors(name, info):
    """Hand corrections where automatic detection is fooled by the pose."""
    if name == 'sit':
        # 3/4 view: the left eye has no glint, so the detector only finds the right one.
        right = max(info['eyes'], key=lambda q: q['x'])
        left = dict(x=25.0, y=16.0, x0=24, x1=26, y0=15, y1=17, glint=[25, 16])
        info['eyes'] = [left, right]
    if name == 'walk1':
        info['eyes'] = []  # mid-stride wink frame: no blink variant
        info['face'] = [52.0, 22.0]
        info['eyeGap'] = 9.0
    if name == 'sleep':
        info['face'] = [38.0, 15.0]
        info['eyeGap'] = 11.0
    if name == 'jump':
        info['ears'] = [[29, 5], [44, 6]]
    if info.get('eyes'):
        e0, e1 = info['eyes'][0], info['eyes'][-1]
        info['face'] = [round((e0['x'] + e1['x']) / 2, 1), round((e0['y'] + e1['y']) / 2, 1)]
        info['eyeGap'] = round(abs(e1['x'] - e0['x']), 1)
    if len(info.get('ears', [])) == 2:
        ears = info['ears']
        info['head'] = [round((ears[0][0] + ears[1][0]) / 2, 1), round((ears[0][1] + ears[1][1]) / 2, 1)]
        info['earGap'] = int(abs(ears[1][0] - ears[0][0]))


def eye_variant(a, info, kind):
    out = a.copy()
    alpha = a[..., 3] > 0
    for e in info['eyes']:
        x0, x1, y0, y1 = int(e['x0']), int(e['x1']), int(e['y0']), int(e['y1'])
        # fur colour sampled just above the eye
        fy = max(0, y0 - 2)
        fur = a[fy, int(e['x'])][:3]
        for y in range(y0 - 1, y1 + 2):
            for x in range(x0 - 1, x1 + 2):
                if 0 <= y < a.shape[0] and 0 <= x < a.shape[1] and alpha[y, x]:
                    L = lum(a[y, x][:3])
                    if L < 80 or L > 228:
                        out[y, x, :3] = fur
        cy = int(round((y0 + y1) / 2 + (0.5 if kind == 'blink' else 0)))
        if kind == 'blink':
            for x in range(x0, x1 + 1):
                out[cy, x, :3] = OUTLINE
        else:  # happy: ^ shaped closed eye
            mid = (x0 + x1) / 2
            for x in range(x0, x1 + 1):
                dy = 0 if abs(x - mid) < 0.75 else 1
                out[cy - 1 + dy, x, :3] = OUTLINE
    return out


# ---------------------------------------------------------------------------
# Toys, food and cozy things
# ---------------------------------------------------------------------------
def T(name, art):
    art.save(os.path.join(OUT, 'toys', f'{name}.png'))


def toys():
    # sushi (salmon nigiri)
    a = Art(22, 14)
    rice, salmon, stripe, nori = a.mat('cream'), a.mat('salmon'), a.mat('white', shade=False), a.mat('nori')
    a.ellipse(11, 9.5, 10, 4.5, rice)
    a.ellipse(11, 6, 10.5, 4.2, salmon)
    for x in (6, 10, 14):
        a.line(x, 3.5, x + 2, 7.5, stripe)
    a.rect(9, 3, 4, 10, nori)
    T('sushi', a)

    # cupcake
    a = Art(18, 22)
    wrap, wrap2, frost, frost2, cherry, stem = a.mat('pink'), a.mat('rose', shade=False), a.mat('cream'), a.mat('white'), a.mat('red'), a.mat('dgreen', shade=False)
    a.poly([(2, 12), (16, 12), (14, 21), (4, 21)], wrap)
    for x in (5, 8, 11, 14):
        a.line(x, 13, x - 0.6, 20, wrap2)
    a.ellipse(9, 11, 7.8, 3.6, frost)
    a.ellipse(9, 8, 6, 3.2, frost)
    a.ellipse(9, 5.5, 4, 2.6, frost2)
    a.ellipse(9.5, 2.8, 2.2, 2.2, cherry)
    a.line(10, 1, 12, -0.5, stem)
    T('cupcake', a)

    # milk bowl
    a = Art(22, 12)
    bowl, rim, milk = a.mat('sky'), a.mat('blue'), a.mat('white')
    a.poly([(1, 4), (21, 4), (18, 11), (4, 11)], bowl)
    a.ellipse(11, 4, 10, 2.6, rim)
    a.ellipse(11, 4.2, 8.4, 1.8, milk)
    a.rect(7, 7, 8, 1, a.mat('white', shade=False, alpha=180))
    T('milk', a)

    # fish
    a = Art(24, 12)
    body, belly, fin, eye = a.mat('sky'), a.mat('cream'), a.mat('blue'), a.mat('black', shade=False)
    a.ellipse(10, 6, 9, 4.6, body)
    a.ellipse(10, 7.8, 7, 2.2, belly)
    a.poly([(17, 6), (23, 1), (23, 11)], fin)
    a.poly([(8, 2), (13, 0), (13, 3)], fin)
    a.px(5, 5, eye)
    T('fish', a)

    # campfire: logs + stones, flames are separate animated frames
    a = Art(26, 12)
    log, log2, stone = a.mat('brown'), a.mat('dbrown'), a.mat('stone')
    a.line(3, 9, 22, 4, log, 4)
    a.line(3, 4, 22, 9, log2, 4)
    for i, x in enumerate((2, 7, 13, 19, 24)):
        a.ellipse(x, 10, 2.4, 1.8, stone)
    T('campfire', a)
    for f in range(4):
        a = Art(16, 20)
        c1, c2, c3, c4 = a.mat('fire4', shade=False), a.mat('fire3', shade=False), a.mat('fire2', shade=False), a.mat('fire1', shade=False)
        sway = [0, 1, 0, -1][f]
        tall = [0, 1, 2, 1][f]
        a.poly([(1, 19), (15, 19), (13, 11), (8 + sway, 1 - tall), (3, 11)], c1)
        a.poly([(3, 19), (13, 19), (11, 12), (8 - sway, 5 - tall), (5, 12)], c2)
        a.poly([(5, 19), (11, 19), (10, 14), (8 + sway, 9 - tall), (6, 14)], c3)
        a.ellipse(8, 17, 2, 2.5, c4)
        a.save(os.path.join(OUT, 'toys', f'flame{f}.png'), outline=False)

    # pillow
    a = Art(28, 14)
    p, p2, btn = a.mat('lav'), a.mat('purple', shade=False), a.mat('pink')
    a.ellipse(14, 7, 13.5, 6.2, p)
    for cx in (1, 27):
        for cy in (2, 12):
            a.ellipse(cx, cy, 1.6, 1.6, p)
    a.line(6, 7, 22, 7, p2)
    a.ellipse(14, 7, 1.8, 1.6, btn)
    T('pillow', a)

    # flower (sunflower)
    a = Art(18, 28)
    stem, leaf, pet, ctr, dots = a.mat('leaf'), a.mat('green'), a.mat('butter'), a.mat('brown'), a.mat('dbrown', shade=False)
    a.line(9, 12, 9, 27, stem, 2)
    a.ellipse(5, 20, 4, 2, leaf)
    a.ellipse(13, 23, 4, 2, leaf)
    for i in range(10):
        ang = i / 10 * math.tau
        a.ellipse(9 + math.cos(ang) * 5.2, 8 + math.sin(ang) * 5.2, 2.6, 2.6, pet)
    a.ellipse(9, 8, 4, 4, ctr)
    for dx, dy in ((-1, -1), (1, 0), (-1, 1), (1, -2), (0, 2)):
        a.px(9 + dx, 8 + dy, dots)
    T('flower', a)

    # yarn ball
    a = Art(20, 18)
    y1, y2, strand = a.mat('rose'), a.mat('wine', shade=False), a.mat('rose', shade=False)
    a.ellipse(9, 9, 8, 8, y1)
    for k in range(3):
        a.line(3 + k * 3, 3, 9 + k * 3, 15, y2)
    a.line(4, 11, 13, 4, y2)
    a.line(16, 13, 19, 16, strand)
    a.line(19, 16, 18, 17, strand)
    T('yarn', a)

    # butterfly (2 frames)
    for f, spread in enumerate((1.0, 0.45)):
        a = Art(20, 16)
        w1, w2, spot, body = a.mat('purple'), a.mat('pink'), a.mat('cream', shade=False), a.mat('ink', shade=False)
        a.ellipse(10 - 5 * spread, 6, 5 * spread + 0.6, 5, w1)
        a.ellipse(10 + 5 * spread, 6, 5 * spread + 0.6, 5, w1)
        a.ellipse(10 - 4 * spread, 12, 4 * spread + 0.5, 3, w2)
        a.ellipse(10 + 4 * spread, 12, 4 * spread + 0.5, 3, w2)
        if spread > 0.6:
            a.px(6, 5, spot)
            a.px(14, 5, spot)
        a.rect(9, 3, 2, 11, body)
        a.px(8, 1, body)
        a.px(11, 1, body)
        a.save(os.path.join(OUT, 'toys', f'butterfly{f}.png'))
    Image.open(os.path.join(OUT, 'toys', 'butterfly0.png')).save(os.path.join(OUT, 'toys', 'butterfly.png'))

    # toy mouse
    a = Art(22, 12)
    fur, ear, nose, tail, eye = a.mat('grey'), a.mat('pink'), a.mat('rose', shade=False), a.mat('dgrey', shade=False), a.mat('black', shade=False)
    a.ellipse(9, 7, 7.5, 4.5, fur)
    a.poly([(1, 9), (4, 4), (6, 10)], fur)
    a.ellipse(5, 3, 2.4, 2.4, ear)
    a.px(1, 8, nose)
    a.px(4, 6, eye)
    a.line(16, 8, 21, 5, tail)
    a.line(21, 5, 21, 3, tail)
    T('mouse', a)

    # cardboard box (open) + front panel used for cat-in-box
    for name, front in (('box', False), ('box_front', True)):
        a = Art(34, 26)
        side, front_c, inside, tape, flap = a.mat('tan'), a.mat('tan'), a.mat('dbrown', shade=False), a.mat('butter', shade=False), a.mat('orange')
        if not front:
            a.poly([(4, 8), (30, 8), (30, 11), (4, 11)], inside)
            a.poly([(4, 8), (0, 2), (10, 2), (12, 8)], flap)
            a.poly([(30, 8), (34, 3), (24, 2), (22, 8)], flap)
        a.rect(3, 10, 28, 15, front_c)
        a.rect(15, 10, 4, 15, tape)
        a.save(os.path.join(OUT, 'toys', f'{name}.png'))

    # cucumber
    a = Art(26, 10)
    cu, bump = a.mat('green'), a.mat('mint', shade=False)
    a.ellipse(13, 5, 12, 4, cu)
    for x, y in ((6, 4), (10, 6), (14, 3), (18, 5), (21, 4)):
        a.px(x, y, bump)
    T('cucumber', a)

    # splash puddle
    a = Art(30, 12)
    w1, w2, drop = a.mat('water'), a.mat('deepwater', shade=False), a.mat('water')
    a.ellipse(15, 9, 14, 3, w1)
    a.ellipse(18, 9.5, 6, 1.2, w2)
    a.ellipse(6, 3, 1.6, 2.2, drop)
    a.ellipse(23, 2, 1.4, 2, drop)
    a.ellipse(13, 1.5, 1.2, 1.6, drop)
    T('splash', a)

    # potted plant
    a = Art(20, 26)
    pot, rim, soil, l1, l2 = a.mat('terra'), a.mat('orange'), a.mat('dbrown', shade=False), a.mat('leaf'), a.mat('green')
    for ang, ln, m in ((-1.9, 10, l1), (-1.3, 12, l2), (-0.9, 9, l1), (-2.3, 8, l2), (-1.6, 13, l1)):
        a.line(10, 15, 10 + math.cos(ang) * ln, 15 + math.sin(ang) * ln, m, 3)
    a.poly([(3, 15), (17, 15), (15, 25), (5, 25)], pot)
    a.rect(2, 14, 16, 3, rim)
    a.rect(4, 14, 12, 1, soil)
    T('plant', a)

    # heart
    a = Art(16, 14)
    hm = a.mat('rose')
    a.ellipse(4.5, 4.5, 4, 4, hm)
    a.ellipse(11.5, 4.5, 4, 4, hm)
    a.poly([(0.6, 5.5), (15.4, 5.5), (8, 13.5)], hm)
    T('heart', a)

    # little lamp
    a = Art(18, 24)
    shade_m, base, glow = a.mat('butter'), a.mat('ink'), a.mat('fire1', shade=False)
    a.poly([(4, 2), (14, 2), (17, 11), (1, 11)], shade_m)
    a.rect(6, 11, 6, 1, glow)
    a.rect(8, 12, 2, 9, base)
    a.ellipse(9, 22, 6, 1.8, base)
    T('lamp', a)


# ---------------------------------------------------------------------------
# Accessories (drawn for a head ~24px wide, facing right)
# ---------------------------------------------------------------------------
def ACC(name, art):
    art.save(os.path.join(OUT, 'acc', f'{name}.png'))


def accessories():
    a = Art(20, 15)
    hat, band = a.mat('ink'), a.mat('red')
    a.rect(4, 1, 12, 11, hat)
    a.rect(4, 8, 12, 2, band)
    a.ellipse(10, 12.5, 10, 2.2, hat)
    ACC('tophat', a)

    a = Art(20, 12)
    gold, gem1, gem2 = a.mat('gold'), a.mat('red'), a.mat('blue')
    a.poly([(1, 11), (1, 3), (5, 7), (10, 0), (15, 7), (19, 3), (19, 11)], gold)
    a.ellipse(10, 8, 1.6, 1.6, gem1)
    a.px(4, 9, gem2)
    a.px(15, 9, gem2)
    ACC('crown', a)

    a = Art(22, 15)
    knit, stripe, pom = a.mat('blue'), a.mat('sky'), a.mat('white')
    a.ellipse(11, 12, 10, 9, knit)
    a.clear(lambda x, y: y > 13)
    a.rect(1, 10, 20, 4, stripe)
    a.ellipse(11, 2.5, 2.8, 2.6, pom)
    ACC('beanie', a)

    a = Art(24, 24)
    robe, brim, star = a.mat('purple'), a.mat('grape'), a.mat('butter', shade=False)
    a.poly([(4, 20), (20, 20), (15, 6), (19, 1), (12, 3), (9, 9)], robe)
    a.ellipse(12, 21, 12, 2.6, brim)
    for x, y in ((10, 14), (14, 10), (13, 17), (16, 15)):
        a.px(x, y, star)
    ACC('wizard', a)

    a = Art(14, 9)
    rib, knot = a.mat('pink'), a.mat('rose')
    a.poly([(0, 0), (6, 3), (6, 5), (0, 8)], rib)
    a.poly([(14, 0), (8, 3), (8, 5), (14, 8)], rib)
    a.ellipse(7, 4, 2, 2, knot)
    ACC('bow', a)

    a = Art(26, 7)
    fr, lens, shine = a.mat('black', shade=False), a.mat('ink'), a.mat('white', shade=False)
    a.rect(0, 0, 26, 2, fr)
    a.ellipse(6, 3.2, 6, 3.4, lens)
    a.ellipse(19.5, 3.2, 6, 3.4, lens)
    a.px(3, 2, shine)
    a.px(16, 2, shine)
    ACC('shades', a)

    a = Art(26, 9)
    fr, lens = a.mat('ink', shade=False), a.mat('glass', shade=False, alpha=110)
    a.ring(6, 4.5, 5.6, 4.4, 1.2, fr)
    a.ring(19.5, 4.5, 5.6, 4.4, 1.2, fr)
    a.ellipse(6, 4.5, 4.4, 3.2, lens)
    a.ellipse(19.5, 4.5, 4.4, 3.2, lens)
    a.line(11, 3, 14, 3, fr)
    ACC('glasses', a)

    a = Art(30, 16)
    s1, s2 = a.mat('red'), a.mat('cream', shade=False)
    a.ellipse(15, 4, 14.5, 3.8, s1)
    a.poly([(6, 4), (12, 4), (11, 15), (5, 15)], s1)
    for y in (8, 12):
        a.line(5.5, y, 11.5, y, s2)
    for x in (5, 13, 21):
        a.line(x, 2, x + 2, 6, s2)
    ACC('scarf', a)

    a = Art(26, 9)
    vine, f1, f2, f3, c = a.mat('leaf'), a.mat('pink'), a.mat('butter'), a.mat('white'), a.mat('orange', shade=False)
    a.ellipse(13, 6, 12.5, 2.4, vine)
    for i, (x, m) in enumerate(((3, f1), (8, f2), (13, f3), (18, f1), (23, f2))):
        a.ellipse(x, 4, 2.6, 2.6, m)
        a.px(x, 4, c)
    ACC('flowercrown', a)

    a = Art(30, 22)
    band, cup, pad = a.mat('ink'), a.mat('mint'), a.mat('green')
    a.ring(15, 14, 13, 13, 2.2, band)
    a.clear(lambda x, y: y > 14 and a.m[y, x] == band)
    a.ellipse(3.5, 15, 3.5, 5.5, cup)
    a.ellipse(26.5, 15, 3.5, 5.5, cup)
    a.rect(1, 14, 2, 3, pad)
    a.rect(27, 14, 2, 3, pad)
    ACC('headphones', a)

    a = Art(24, 18)
    red, trim, pom = a.mat('red'), a.mat('white'), a.mat('white')
    a.poly([(3, 14), (21, 14), (17, 5), (23, 9), (14, 0), (7, 4)], red)
    a.ellipse(12, 15, 11, 2.8, trim)
    a.ellipse(22, 10, 2.4, 2.4, pom)
    ACC('santa', a)

    a = Art(28, 14)
    cloth, dot = a.mat('blue'), a.mat('white', shade=False)
    a.ellipse(14, 3, 13.5, 3, cloth)
    a.poly([(6, 2), (22, 2), (14, 13)], cloth)
    for x, y in ((10, 4), (14, 7), (18, 4), (14, 2), (6, 2), (22, 2)):
        a.px(x, y, dot)
    ACC('bandana', a)


# ---------------------------------------------------------------------------
# Icons (18x18)
# ---------------------------------------------------------------------------
def ICON(name, art):
    art.save(os.path.join(OUT, 'icons', f'{name}.png'))


def icons():
    a = Art(18, 18)
    roof, wall, door, win = a.mat('rose'), a.mat('cream'), a.mat('brown'), a.mat('sky')
    a.rect(3, 8, 12, 9, wall)
    a.poly([(0, 9), (9, 1), (18, 9)], roof)
    a.rect(7, 11, 4, 6, door)
    a.rect(12, 10, 2, 2, win)
    ICON('home', a)

    a = Art(18, 16)
    fur, ear, eye, nose = a.mat('lav'), a.mat('pink', shade=False), a.mat('black', shade=False), a.mat('rose', shade=False)
    a.ellipse(9, 10, 8.4, 6, fur)
    a.poly([(1.5, 7), (3, 0), (8, 5)], fur)
    a.poly([(16.5, 7), (15, 0), (10, 5)], fur)
    a.px(4, 4, ear)
    a.px(13, 4, ear)
    a.rect(5, 9, 2, 2, eye)
    a.rect(11, 9, 2, 2, eye)
    a.px(9, 12, nose)
    ICON('cat', a)

    a = Art(20, 15)
    env, flap, seal = a.mat('paper'), a.mat('cream'), a.mat('rose')
    a.rect(0, 1, 20, 14, env)
    a.poly([(0, 1), (20, 1), (10, 9)], flap)
    a.ellipse(10, 8.5, 2.4, 2.2, seal)
    ICON('letter', a)

    a = Art(16, 18)
    n = a.mat('purple')
    a.ellipse(4, 14, 3.6, 3, n)
    a.ellipse(12.5, 12, 3.6, 3, n)
    a.rect(6, 2, 2, 12, n)
    a.rect(14, 1, 2, 11, n)
    a.poly([(6, 1), (16, -1), (16, 4), (6, 6)], n)
    ICON('music', a)

    a = Art(20, 16)
    body, lens, lens2, top, flash = a.mat('ink'), a.mat('grey'), a.mat('sky'), a.mat('dgrey'), a.mat('butter', shade=False)
    a.rect(0, 4, 20, 12, body)
    a.rect(6, 1, 8, 4, top)
    a.ellipse(10, 10, 5, 5, lens)
    a.ellipse(10, 10, 3, 3, lens2)
    a.rect(15, 6, 3, 2, flash)
    ICON('camera', a)

    a = Art(18, 18)
    wood, tip, lead, eraser, band = a.mat('butter'), a.mat('tan'), a.mat('ink', shade=False), a.mat('pink'), a.mat('grey')
    a.line(14, 3, 5, 12, wood, 5)
    a.line(16, 1, 15, 2, eraser, 4)
    a.line(14.5, 2.5, 13.5, 3.5, band, 4)
    a.poly([(2.5, 11), (6, 15), (0, 17.5)], tip)
    a.px(0, 17, lead)
    a.px(1, 16, lead)
    ICON('doodle', a)

    a = Art(18, 17)
    bub, q = a.mat('mint'), a.mat('dgreen', shade=False)
    a.ellipse(9, 7.5, 8.6, 7, bub)
    a.poly([(3, 12), (8, 13), (1, 17)], bub)
    for x, y in ((7, 4), (8, 3), (9, 3), (10, 3), (11, 4), (11, 5), (10, 6), (9, 7), (9, 8), (9, 11)):
        a.px(x, y, q)
    ICON('daily', a)

    a = Art(18, 18)
    page, head, ring_, mark = a.mat('paper'), a.mat('rose'), a.mat('ink', shade=False), a.mat('red', shade=False)
    a.rect(0, 3, 18, 15, page)
    a.rect(0, 3, 18, 5, head)
    a.rect(4, 1, 2, 4, ring_)
    a.rect(12, 1, 2, 4, ring_)
    for x in (3, 7, 11):
        for y in (10, 14):
            a.rect(x, y, 2, 2, a.mat('grey', shade=False))
    a.rect(14, 13, 3, 3, mark)
    ICON('dates', a)

    a = Art(19, 19)
    back, front, pic, sun = a.mat('cream'), a.mat('white'), a.mat('sky', shade=False), a.mat('butter', shade=False)
    a.poly([(5, 0), (19, 3), (16, 18), (2, 15)], back)
    a.rect(0, 3, 14, 16, front)
    a.rect(2, 5, 10, 9, pic)
    a.ellipse(9, 8, 1.8, 1.8, sun)
    a.poly([(2, 14), (6, 9), (9, 12), (12, 10), (12, 14)], a.mat('green', shade=False))
    ICON('memories', a)

    a = Art(22, 14)
    pad, btn, dpad = a.mat('lav'), a.mat('rose', shade=False), a.mat('ink', shade=False)
    a.ellipse(5, 8, 5, 5.6, pad)
    a.ellipse(17, 8, 5, 5.6, pad)
    a.rect(5, 3, 12, 9, pad)
    a.rect(3, 7, 5, 1, dpad)
    a.rect(5, 5, 1, 5, dpad)
    a.px(16, 6, btn)
    a.px(18, 8, btn)
    ICON('games', a)

    a = Art(18, 18)
    gear, hole = a.mat('grey'), a.mat('ink', shade=False)
    a.ellipse(9, 9, 6.5, 6.5, gear)
    for i in range(8):
        ang = i / 8 * math.tau
        a.ellipse(9 + math.cos(ang) * 7, 9 + math.sin(ang) * 7, 1.9, 1.9, gear)
    a.ellipse(9, 9, 2.4, 2.4, hole)
    a.clear(lambda x, y: (x + 0.5 - 9) ** 2 + (y + 0.5 - 9) ** 2 < 1.4)
    ICON('settings', a)

    a = Art(14, 20)
    body, grill, ant, led = a.mat('butter'), a.mat('ink', shade=False), a.mat('ink'), a.mat('red', shade=False)
    a.rect(1, 6, 12, 14, body)
    a.rect(9, 0, 2, 7, ant)
    for y in (12, 14, 16):
        a.rect(3, y, 8, 1, grill)
    a.rect(3, 8, 3, 2, led)
    ICON('walkie', a)

    a = Art(16, 14)
    hm = a.mat('rose')
    a.ellipse(4.5, 4.5, 4, 4, hm)
    a.ellipse(11.5, 4.5, 4, 4, hm)
    a.poly([(0.6, 5.5), (15.4, 5.5), (8, 13.5)], hm)
    a.px(4, 3, a.mat('white', shade=False))
    ICON('heart', a)

    a = Art(18, 18)
    glow, dot = a.mat('pink', shade=False, alpha=150), a.mat('red')
    a.ellipse(9, 9, 8, 8, glow)
    a.ellipse(9, 9, 4, 4, dot)
    ICON('laser', a)

    a = Art(16, 18)
    moon = a.mat('butter')
    a.ellipse(8, 9, 7.5, 8.5, moon)
    a.clear(lambda x, y: (x + 0.5 - 12) ** 2 + (y + 0.5 - 6) ** 2 < 36)
    a.px(13, 13, a.mat('white', shade=False))
    ICON('moon', a)

    a = Art(18, 18)
    st = a.mat('butter')
    pts = []
    for i in range(10):
        r = 9 if i % 2 == 0 else 3.6
        ang = -math.pi / 2 + i * math.pi / 5
        pts.append((9 + math.cos(ang) * r, 9.5 + math.sin(ang) * r))
    a.poly(pts, st)
    ICON('star', a)

    a = Art(18, 18)
    pad_m = a.mat('pink')
    a.ellipse(9, 12, 5.5, 4.6, pad_m)
    for x, y in ((3, 6), (7, 3), (11, 3), (15, 6)):
        a.ellipse(x, y, 2.2, 2.6, pad_m)
    ICON('paw', a)

    a = Art(18, 18)
    bulb, base, shine = a.mat('butter'), a.mat('grey'), a.mat('white', shade=False)
    a.ellipse(9, 7, 6.5, 6.5, bulb)
    a.rect(6, 12, 6, 5, base)
    a.px(6, 4, shine)
    ICON('lamp', a)

    a = Art(18, 16)
    arm, arm2 = a.mat('lav'), a.mat('pink')
    a.ellipse(6, 8, 5.5, 7, arm)
    a.ellipse(12, 8, 5.5, 7, arm2)
    a.ellipse(9, 6, 3, 3, a.mat('rose'))
    ICON('hug', a)


if __name__ == '__main__':
    anchors = build_cat()
    toys()
    accessories()
    icons()
    for k, v in anchors.items():
        print(k, 'eyes', len(v.get('eyes', [])), 'ears', v.get('ears'), 'face', v.get('face'), 'size', v['w'], v['h'])
