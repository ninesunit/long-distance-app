#!/usr/bin/env python3
"""Turn a ForgeGUI "pixel art" render (large, soft, pseudo-pixels on a flat
background) into a clean native-resolution sprite with real transparency.

  pixelize.py in.png out.png [--grid N] [--bg auto|white|none] [--max 96]

Steps: estimate the pseudo-pixel size, sample each cell by its median colour,
flood-fill the background from the borders to alpha, snap to a small palette,
crop to content."""
import sys, argparse
import numpy as np
from PIL import Image

def estimate_grid(a, args_min=8.0):
    g = a[..., :3].astype(np.int32)
    dx = np.abs(np.diff(g, axis=1)).sum(axis=2).sum(axis=0)
    dy = np.abs(np.diff(g, axis=0)).sum(axis=2).sum(axis=1)
    res = []
    for p in np.arange(args_min, 40.0, 0.125):
        score = 0
        for sig in (dx, dy):
            idx = np.arange(len(sig))
            # energy concentrated near multiples of p (any phase)
            ph = np.linspace(0, p, 16, endpoint=False)
            s = max(sig[(np.abs(((idx - o) % p)) < 1.0) | (np.abs(((idx - o) % p) - p) < 1.0)].sum() / (len(sig) / p) for o in ph)
            score += s
        res.append((score, p))
    mx = max(r[0] for r in res)
    # harmonics (2p, 3p) score about as well as p; take the smallest strong period
    for sc, p in res:
        if sc >= 0.85 * mx:
            cands = [r for r in res if abs(r[1] - p) < 1.0]
            return max(cands)[1]
    return max(res)[1]

def best_phase(sig, p):
    idx = np.arange(len(sig))
    phs = np.linspace(0, p, 32, endpoint=False)
    sc = [sig[(np.abs(((idx - o) % p)) < 1.0)].sum() for o in phs]
    return phs[int(np.argmax(sc))]

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('inp'); ap.add_argument('out')
    ap.add_argument('--grid', type=float, default=0)
    ap.add_argument('--bg', default='auto')
    ap.add_argument('--tol', type=int, default=40)
    ap.add_argument('--colors', type=int, default=48)
    ap.add_argument('--keep-bg', action='store_true')
    ap.add_argument("--min", type=float, default=8.0)
    ap.add_argument("--exact", action="store_true")
    args = ap.parse_args()
    im = Image.open(args.inp).convert('RGBA')
    a = np.array(im)
    H, W = a.shape[:2]
    p0 = args.grid or estimate_grid(a, args.min)
    g = a[..., :3].astype(np.int32)
    dx = np.abs(np.diff(g, axis=1)).sum(axis=2).sum(axis=0)
    dy = np.abs(np.diff(g, axis=0)).sum(axis=2).sum(axis=1)
    # refine: choose the period/phase whose nearest-neighbour reconstruction
    # best matches the source image
    small = g[::2, ::2].astype(np.float32)
    def err(p, ox, oy):
        cx = np.clip(((np.arange(W) - ox) // p) * p + ox + p / 2, 0, W - 1).astype(int)
        cy = np.clip(((np.arange(H) - oy) // p) * p + oy + p / 2, 0, H - 1).astype(int)
        rec = g[cy[::2]][:, cx[::2]]
        return float(np.abs(rec - small).mean())
    best = None
    w = 0.0 if args.exact else (0.6 if args.grid else 1.5)
    for p in (np.arange(max(3, p0 - w), p0 + w, 0.03125) if w else [p0]):
        ox = best_phase(dx, p) + 1; oy = best_phase(dy, p) + 1
        e = err(p, ox, oy)
        if best is None or e < best[0]:
            best = (e, p, ox, oy)
    _, p, ox, oy = best
    xs = np.arange(ox - p * np.ceil(ox / p), W, p)
    ys = np.arange(oy - p * np.ceil(oy / p), H, p)
    out = np.zeros((len(ys) - 1, len(xs) - 1, 4), np.uint8)
    for j in range(len(ys) - 1):
        for i in range(len(xs) - 1):
            x0, x1 = int(max(0, xs[i] + p * 0.25)), int(min(W, xs[i + 1] - p * 0.25))
            y0, y1 = int(max(0, ys[j] + p * 0.25)), int(min(H, ys[j + 1] - p * 0.25))
            if x1 <= x0 or y1 <= y0:
                continue
            cell = a[y0:y1, x0:x1].reshape(-1, 4)
            out[j, i] = np.median(cell, axis=0).astype(np.uint8)
    # background removal by flood fill from border
    h, w = out.shape[:2]
    if not args.keep_bg:
        rgb = out[..., :3].astype(np.int32)
        border = np.concatenate([rgb[0], rgb[-1], rgb[:, 0], rgb[:, -1]])
        vals, counts = np.unique(border.reshape(-1, 3) // 8, axis=0, return_counts=True)
        bgc = vals[np.argmax(counts)] * 8 + 4
        if args.bg == 'white':
            bgc = np.array([255, 255, 255])
        near = np.abs(rgb - bgc).sum(axis=2) < args.tol
        mask = np.zeros((h, w), bool)
        stack = [(y, x) for y in range(h) for x in (0, w - 1)] + [(y, x) for x in range(w) for y in (0, h - 1)]
        while stack:
            y, x = stack.pop()
            if 0 <= y < h and 0 <= x < w and not mask[y, x] and near[y, x]:
                mask[y, x] = True
                stack += [(y + 1, x), (y - 1, x), (y, x + 1), (y, x - 1)]
        out[mask, 3] = 0
    # palette snap (quantize opaque pixels only)
    opaque = out[..., 3] > 0
    if opaque.any() and args.colors:
        q = Image.fromarray(out[..., :3]).quantize(colors=args.colors, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE).convert('RGB')
        out[..., :3] = np.array(q)
    ys_, xs_ = np.where(out[..., 3] > 0)
    if len(ys_):
        out = out[ys_.min():ys_.max() + 1, xs_.min():xs_.max() + 1]
    Image.fromarray(out).save(args.out)
    print(f'{args.inp}: grid={p:.2f} -> {out.shape[1]}x{out.shape[0]}')

main()
