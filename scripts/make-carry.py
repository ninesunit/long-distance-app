# Builds the "carried" cat pose (picked up under the front legs, body hanging,
# back legs and tail dangling) from the sit pose, in the same palette so every
# coat recolours it. Writes carry.png, carry_blink.png, carry_happy.png and
# adds the pose to anchors.json.
#
#   python scripts/make-carry.py

import json
import os
from PIL import Image

D = os.path.join(os.path.dirname(__file__), '..', 'assets', 'sprites', 'cat')
INK = (42, 20, 56, 255)
LIGHT = (205, 196, 220, 255)
MID = (171, 161, 196, 255)
SHADE = (164, 153, 190, 255)
DARK = (123, 112, 159, 255)
HI = (246, 242, 250, 255)
CLEAR = (0, 0, 0, 0)

HEAD_ROWS = 28  # sit rows 0..27: head and the top of the chest


def build(src: Image.Image):
    sw, sh = src.size
    W, H = sw, 70
    out = Image.new('RGBA', (W, H), CLEAR)
    px = out.load()
    s = src.load()

    def put(x, y, c):
        if 0 <= x < W and 0 <= y < H:
            px[x, y] = c

    # the head, without the sitting haunch that bulges out on the left
    for y in range(HEAD_ROWS):
        for x in range(sw):
            if y >= 19 and x < 14:
                continue
            px[x, y] = s[x, y]

    L0, R0 = 13, 40  # body edges under the cheeks
    cx = (L0 + R0) // 2

    def body_row(y, l, r):
        for x in range(l, r + 1):
            if x in (l, r):
                c = INK
            elif x == l + 1:
                c = MID
            elif x >= r - 1:
                c = DARK
            elif x >= r - 3:
                c = SHADE
            else:
                c = LIGHT
            put(x, y, c)

    # a long hanging body
    prof = [(0, 0)] * 2 + [(-1, 1)] * 16
    y = 22
    for dl, dr in prof:
        body_row(y, L0 + dl, R0 + dr)
        y += 1
    L, R = L0 - 1, R0 + 1
    for inset in [1, 2, 4, 7]:
        body_row(y, L + inset, R - inset)
        y += 1
    for x in range(L + 8, R - 7):
        put(x, y, INK)
    bottom = y

    # front legs hang down the chest
    def foreleg(x0, y0, y1):
        for yy in range(y0, y1):
            put(x0, yy, INK)
            put(x0 + 4, yy, INK)
            if yy > y0 + 2:
                put(x0 + 3, yy, SHADE)
        put(x0, y1, INK)
        for x in range(x0 + 1, x0 + 4):
            put(x, y1, HI)
        put(x0 + 4, y1, INK)
        for x in range(x0 + 1, x0 + 4):
            put(x, y1 + 1, INK)
        put(x0 + 2, y1, LIGHT)

    foreleg(cx - 7, 26, 35)
    foreleg(cx + 3, 26, 35)

    # tail hangs between the back legs and curls at the tip
    for k in range(13):
        tx = cx + (1 if k > 8 else 0)
        ty = bottom - 1 + k
        put(tx - 2, ty, INK)
        put(tx - 1, ty, SHADE)
        put(tx, ty, MID)
        put(tx + 1, ty, DARK)
        put(tx + 2, ty, INK)
    ty = bottom + 12
    for x in range(cx - 1, cx + 5):
        put(x, ty, INK)
    put(cx + 3, ty - 1, INK)
    put(cx + 2, ty - 1, DARK)

    # back legs dangle from the rump
    def leg(x0, length):
        for k in range(length):
            yy = bottom - 3 + k
            put(x0, yy, INK)
            put(x0 + 1, yy, SHADE)
            put(x0 + 2, yy, LIGHT)
            put(x0 + 3, yy, LIGHT)
            put(x0 + 4, yy, SHADE)
            put(x0 + 5, yy, INK)
        yy = bottom - 3 + length
        put(x0, yy, INK)
        for x in range(x0 + 1, x0 + 5):
            put(x, yy, HI)
        put(x0 + 5, yy, INK)
        for x in range(x0 + 1, x0 + 5):
            put(x, yy + 1, INK)

    leg(cx - 10, 8)
    leg(cx + 5, 8)
    foot = bottom + 6
    return out.crop((0, 0, W, bottom + 14)), foot


def main():
    anchors_path = os.path.join(D, 'anchors.json')
    anchors = json.load(open(anchors_path))
    foot = None
    for suffix in ['', '_blink', '_happy']:
        src = Image.open(os.path.join(D, f'sit{suffix}.png')).convert('RGBA')
        im, foot = build(src)
        im.save(os.path.join(D, f'carry{suffix}.png'))
    a = dict(anchors['sit'])
    a['foot'] = foot
    a['w'], a['h'] = im.size
    anchors['carry'] = a
    json.dump(anchors, open(anchors_path, 'w'), indent=1)
    print('carry', im.size, 'foot', foot)


if __name__ == '__main__':
    main()
