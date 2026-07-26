import { parseGIF, decompressFrames } from 'gifuct-js';

// Canvas drawImage can't animate a GIF (it only ever draws frame 0). So we decode
// an animated GIF once into an in-memory horizontal atlas (frames laid left→right)
// that CAN be drawn frame-by-frame. Static PNG poses use the same Sheet shape with
// a single frame, so the renderer treats every cat state identically.

export interface SpriteAtlas {
  canvas: HTMLCanvasElement;
  frameW: number;
  frameH: number;
  frames: number;
  delays: number[]; // per-frame duration (ms) straight from the GIF
}

export interface Sheet {
  image: CanvasImageSource; // an atlas canvas OR a single-frame image
  frameW: number;
  frameH: number;
  frames: number;
  fps: number;
}

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

// Decode an (animated) GIF into a horizontal sprite atlas, compositing partial
// frames + honouring GIF disposal so each atlas cell is a complete frame.
export async function buildGifAtlas(url: string): Promise<SpriteAtlas> {
  const res = await fetch(url);
  const buf = await res.arrayBuffer();
  const gif = parseGIF(buf);
  const frames = decompressFrames(gif, true);
  const W = gif.lsd.width;
  const H = gif.lsd.height;

  const stage = document.createElement('canvas');
  stage.width = W;
  stage.height = H;
  const sctx = stage.getContext('2d')!;

  const atlas = document.createElement('canvas');
  atlas.width = Math.max(1, W * frames.length);
  atlas.height = H;
  const actx = atlas.getContext('2d')!;

  frames.forEach((frame, i) => {
    const { dims, patch, disposalType } = frame;
    const before = disposalType === 3 ? sctx.getImageData(0, 0, W, H) : null;

    // Composite the frame patch over the stage (drawImage alpha-blends, so
    // transparent patch pixels keep whatever the previous frame left there).
    const tmp = document.createElement('canvas');
    tmp.width = dims.width;
    tmp.height = dims.height;
    tmp.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(patch), dims.width, dims.height), 0, 0);
    sctx.drawImage(tmp, dims.left, dims.top);

    // Snapshot the fully-composited frame into its atlas cell.
    actx.drawImage(stage, i * W, 0);

    // Prepare the stage for the next frame per GIF disposal method.
    if (disposalType === 2) sctx.clearRect(dims.left, dims.top, dims.width, dims.height);
    else if (disposalType === 3 && before) sctx.putImageData(before, 0, 0);
  });

  return { canvas: atlas, frameW: W, frameH: H, frames: frames.length, delays: frames.map((f) => f.delay) };
}

export function atlasToSheet(a: SpriteAtlas, fps = 4): Sheet {
  return { image: a.canvas, frameW: a.frameW, frameH: a.frameH, frames: a.frames, fps };
}

export async function staticSheet(url: string): Promise<Sheet> {
  const img = await loadImage(url);
  return { image: img, frameW: img.naturalWidth || 1, frameH: img.naturalHeight || 1, frames: 1, fps: 1 };
}

// Advances a Sheet's current frame by elapsed time and draws it. One Animator per
// on-screen sprite; swap its `sheet` to change animation state.
export class Animator {
  private acc = 0;
  private frame = 0;
  sheet: Sheet;

  constructor(sheet: Sheet) {
    this.sheet = sheet;
  }

  setSheet(sheet: Sheet) {
    if (sheet === this.sheet) return;
    this.sheet = sheet;
    this.acc = 0;
    this.frame = 0;
  }

  update(dtMs: number) {
    if (this.sheet.frames <= 1) return;
    const frameDur = 1000 / this.sheet.fps;
    this.acc += dtMs;
    while (this.acc >= frameDur) {
      this.acc -= frameDur;
      this.frame = (this.frame + 1) % this.sheet.frames;
    }
  }

  // Draw centred at (cx, cy), scaled to (w, h), optionally horizontally flipped.
  draw(ctx: CanvasRenderingContext2D, cx: number, cy: number, w: number, h: number, flip = false) {
    const { image, frameW, frameH, frames } = this.sheet;
    const f = Math.min(this.frame, frames - 1);
    ctx.imageSmoothingEnabled = false; // crisp pixel edges
    ctx.save();
    ctx.translate(cx, cy);
    if (flip) ctx.scale(-1, 1);
    ctx.drawImage(image, f * frameW, 0, frameW, frameH, -w / 2, -h / 2, w, h);
    ctx.restore();
  }
}
