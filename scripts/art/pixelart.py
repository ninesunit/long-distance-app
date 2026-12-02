"""Tiny procedural pixel-art kit.

Shapes are painted into a material map; render() then adds a dark plum
outline and automatic 3-step shading lit from the top-left, which keeps
every hand-authored sprite consistent with the cat's look."""
import numpy as np
from PIL import Image

OUTLINE = (42, 20, 56)


def hexc(h):
    h = h.lstrip('#')
    return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))


def mix(a, b, t):
    return tuple(int(round(a[i] * (1 - t) + b[i] * t)) for i in range(3))


PAL = {k: hexc(v) for k, v in dict(
    cream='#fff4e0', white='#ffffff', pink='#f6b3c4', rose='#e8718f', red='#e0525e', wine='#a83a55',
    butter='#ffd97d', gold='#f4c24f', orange='#f6a05a', salmon='#ff9a7a', tan='#e0aa6e', brown='#9a6440',
    dbrown='#5f3b2c', mint='#a6e6c8', green='#74c77f', dgreen='#3f8a5c', leaf='#5aaa63', sky='#9fd2f5',
    blue='#5f95e0', navy='#3c4b91', lav='#cfc6e2', purple='#9b7fd6', grape='#6d55b0', grey='#bab5cc',
    dgrey='#7d7695', ink='#3a2e4a', black='#231a2e', water='#a8dcf5', deepwater='#6fb8e8', terra='#d67650',
    nori='#2f3b33', skin='#f2a7b8', glass='#cfeaff', fire1='#fff1a8', fire2='#ffc24a', fire3='#ff7a3a',
    fire4='#e8453c', stone='#9c97a8', paper='#fbf3df',
).items()}


class Art:
    def __init__(self, w, h):
        self.w, self.h = w, h
        self.m = np.full((h, w), -1, int)
        self.mats = []

    def mat(self, color, shade=True, alpha=255, edge=False):
        c = PAL[color] if isinstance(color, str) else color
        self.mats.append(dict(c=c, shade=shade, a=alpha, edge=edge))
        return len(self.mats) - 1

    # --- painting primitives -------------------------------------------------
    def px(self, x, y, m):
        x, y = int(round(x)), int(round(y))
        if 0 <= x < self.w and 0 <= y < self.h:
            self.m[y, x] = m

    def rect(self, x, y, w, h, m):
        for yy in range(int(y), int(y + h)):
            for xx in range(int(x), int(x + w)):
                self.px(xx, yy, m)

    def ellipse(self, cx, cy, rx, ry, m):
        for yy in range(self.h):
            for xx in range(self.w):
                dx = (xx + 0.5 - cx) / max(rx, 0.01)
                dy = (yy + 0.5 - cy) / max(ry, 0.01)
                if dx * dx + dy * dy <= 1.0:
                    self.m[yy, xx] = m

    def ring(self, cx, cy, rx, ry, t, m):
        for yy in range(self.h):
            for xx in range(self.w):
                dx = (xx + 0.5 - cx)
                dy = (yy + 0.5 - cy)
                o = (dx / rx) ** 2 + (dy / ry) ** 2
                i = (dx / max(rx - t, 0.1)) ** 2 + (dy / max(ry - t, 0.1)) ** 2
                if o <= 1.0 and i > 1.0:
                    self.m[yy, xx] = m

    def poly(self, pts, m):
        xs = [p[0] for p in pts]
        ys = [p[1] for p in pts]
        for yy in range(max(0, int(min(ys))), min(self.h, int(max(ys)) + 1)):
            for xx in range(max(0, int(min(xs))), min(self.w, int(max(xs)) + 1)):
                if _inside(xx + 0.5, yy + 0.5, pts):
                    self.m[yy, xx] = m

    def line(self, x0, y0, x1, y1, m, width=1):
        n = int(max(abs(x1 - x0), abs(y1 - y0)) * 2) + 1
        for i in range(n + 1):
            t = i / n
            x = x0 + (x1 - x0) * t
            y = y0 + (y1 - y0) * t
            if width <= 1:
                self.px(x, y, m)
            else:
                r = width / 2
                for yy in range(int(y - r), int(y + r) + 1):
                    for xx in range(int(x - r), int(x + r) + 1):
                        if (xx + 0.5 - x) ** 2 + (yy + 0.5 - y) ** 2 <= r * r:
                            self.px(xx, yy, m)

    def clear(self, mask_fn):
        for yy in range(self.h):
            for xx in range(self.w):
                if mask_fn(xx, yy):
                    self.m[yy, xx] = -1

    # --- rendering -------------------------------------------------------------
    def render(self, outline=True):
        h, w = self.h, self.w
        out = np.zeros((h + 2, w + 2, 4), np.uint8)
        m = np.full((h + 2, w + 2), -1, int)
        m[1:-1, 1:-1] = self.m
        H, W = h + 2, w + 2

        def same(y, x, k):
            return 0 <= y < H and 0 <= x < W and m[y, x] == k

        for y in range(H):
            for x in range(W):
                k = m[y, x]
                if k < 0:
                    continue
                mt = self.mats[k]
                c = mt['c']
                if mt['shade']:
                    top = not same(y - 1, x, k)
                    left = not same(y, x - 1, k)
                    bot = not same(y + 1, x, k)
                    right = not same(y, x + 1, k)
                    bot2 = not same(y + 2, x, k)
                    right2 = not same(y, x + 2, k)
                    if bot or right:
                        c = mix(c, OUTLINE, 0.28)
                    elif bot2 or right2:
                        c = mix(c, OUTLINE, 0.12)
                    elif top or left:
                        c = mix(c, (255, 255, 255), 0.42)
                if mt['edge']:
                    for dy, dx in ((1, 0), (0, 1)):
                        yy, xx = y + dy, x + dx
                        if 0 <= yy < H and 0 <= xx < W and m[yy, xx] >= 0 and m[yy, xx] != k:
                            c = mix(c, OUTLINE, 0.45)
                out[y, x] = (*c, mt['a'])
        if outline:
            filled = m >= 0
            for y in range(H):
                for x in range(W):
                    if filled[y, x]:
                        continue
                    for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                        yy, xx = y + dy, x + dx
                        if 0 <= yy < H and 0 <= xx < W and filled[yy, xx] and self.mats[m[yy, xx]]['a'] > 0:
                            out[y, x] = (*OUTLINE, 255)
                            break
        return out

    def save(self, path, outline=True):
        img = Image.fromarray(self.render(outline))
        img.save(path)
        return img


def _inside(x, y, pts):
    c = False
    n = len(pts)
    for i in range(n):
        x1, y1 = pts[i]
        x2, y2 = pts[(i + 1) % n]
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1 + 1e-9) + x1:
            c = not c
    return c
