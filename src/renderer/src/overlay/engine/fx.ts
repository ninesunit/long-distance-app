// Pixel particles: hearts, sparkles, crumbs, water drops, zzz, music notes,
// dust puffs and confetti. All drawn as crisp pixel shapes.

import { img, iconPath } from '../../lib/sprites';

export type PKind = 'heart' | 'sparkle' | 'crumb' | 'drop' | 'zzz' | 'note' | 'dust' | 'confetti' | 'star' | 'ember';

interface P {
  kind: PKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  size: number;
  rot: number;
  vr: number;
  color: string;
  g: number;
}

const COLORS: Record<PKind, string[]> = {
  heart: ['#f27c9a', '#ff9fb6', '#e8718f'],
  sparkle: ['#fff1a8', '#ffffff', '#ffd97d'],
  crumb: ['#e0aa6e', '#c88b4f', '#f6d6a0'],
  drop: ['#a8dcf5', '#6fb8e8', '#d4f0ff'],
  zzz: ['#cfc6e2'],
  note: ['#9b7fd6', '#f27c9a', '#5f95e0'],
  dust: ['#e9e3f2', '#d6cfe6'],
  confetti: ['#f27c9a', '#ffd97d', '#a6e6c8', '#9fd2f5', '#cfc6e2'],
  star: ['#fff6c9', '#ffffff'],
  ember: ['#ffc24a', '#ff7a3a', '#fff1a8'],
};

const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T>(a: T[]) => a[Math.floor(Math.random() * a.length)];

export class Particles {
  list: P[] = [];

  emit(kind: PKind, x: number, y: number, n = 1, o: Partial<P> & { spread?: number; speed?: number } = {}) {
    for (let i = 0; i < n; i++) {
      const spread = o.spread ?? 1;
      const speed = o.speed ?? 1;
      const base: P = {
        kind,
        x: x + rnd(-8, 8) * spread,
        y: y + rnd(-4, 4) * spread,
        vx: rnd(-30, 30) * speed,
        vy: rnd(-70, -30) * speed,
        life: 0,
        max: rnd(0.9, 1.6),
        size: 1,
        rot: 0,
        vr: 0,
        color: pick(COLORS[kind]),
        g: 0,
      };
      switch (kind) {
        case 'crumb':
          base.vy = rnd(-120, -40) * speed;
          base.vx = rnd(-60, 60) * speed;
          base.g = 500;
          base.max = rnd(0.5, 0.9);
          break;
        case 'drop':
          base.vy = rnd(-60, 10) * speed;
          base.g = 400;
          base.max = rnd(0.5, 1);
          break;
        case 'zzz':
          base.vx = rnd(8, 22);
          base.vy = rnd(-32, -22);
          base.max = 2.4;
          break;
        case 'dust':
          base.vx = rnd(-90, 90) * speed;
          base.vy = rnd(-30, -5);
          base.max = rnd(0.4, 0.7);
          base.size = rnd(1, 2);
          break;
        case 'confetti':
          base.vx = rnd(-220, 220) * speed;
          base.vy = rnd(-420, -160) * speed;
          base.g = 520;
          base.max = rnd(1.4, 2.4);
          base.vr = rnd(-8, 8);
          break;
        case 'star':
          base.vx = rnd(-10, 10);
          base.vy = rnd(30, 80);
          base.max = rnd(2.5, 4.5);
          break;
        case 'ember':
          base.vx = rnd(-14, 14);
          base.vy = rnd(-70, -35);
          base.max = rnd(0.6, 1.2);
          break;
        case 'heart':
          base.vx = rnd(-26, 26) * speed;
          base.vy = rnd(-80, -45) * speed;
          base.size = rnd(0.8, 1.25);
          break;
      }
      Object.assign(base, o);
      this.list.push(base);
    }
    if (this.list.length > 600) this.list.splice(0, this.list.length - 600);
  }

  update(dt: number) {
    for (const p of this.list) {
      p.life += dt;
      p.vy += p.g * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vr * dt;
      if (p.kind === 'heart' || p.kind === 'zzz' || p.kind === 'note') p.x += Math.sin(p.life * 4 + p.max * 10) * 0.4;
    }
    this.list = this.list.filter((p) => p.life < p.max);
  }

  draw(ctx: CanvasRenderingContext2D, px: number) {
    for (const p of this.list) {
      const k = p.life / p.max;
      const a = k < 0.15 ? k / 0.15 : 1 - Math.max(0, (k - 0.6) / 0.4);
      ctx.globalAlpha = Math.max(0, a);
      const s = px * p.size;
      const x = Math.round(p.x);
      const y = Math.round(p.y);
      switch (p.kind) {
        case 'heart': {
          const h = img(iconPath('heart'));
          if (h) {
            const w = h.width * s * 0.75;
            ctx.drawImage(h, x - w / 2, y - w / 2, w, (h.height / h.width) * w);
          }
          break;
        }
        case 'note': {
          const n = img(iconPath('music'));
          if (n) ctx.drawImage(n, x, y, n.width * s * 0.6, n.height * s * 0.6);
          break;
        }
        case 'zzz':
          ctx.fillStyle = '#2a1438';
          ctx.font = `${Math.round(8 * px * (0.8 + k * 0.6))}px "Pixelify Sans"`;
          ctx.fillText('z', x + px, y + px);
          ctx.fillStyle = '#efe9fb';
          ctx.fillText('z', x, y);
          break;
        case 'sparkle':
        case 'star': {
          ctx.fillStyle = p.color;
          const t = Math.sin(p.life * 12) > 0 ? 1 : 0.6;
          ctx.fillRect(x - s, y - 3 * s * t, 2 * s, 6 * s * t);
          ctx.fillRect(x - 3 * s * t, y - s, 6 * s * t, 2 * s);
          break;
        }
        case 'confetti':
          ctx.save();
          ctx.translate(x, y);
          ctx.rotate(p.rot);
          ctx.fillStyle = p.color;
          ctx.fillRect(-2 * s, -s, 4 * s, 2 * s);
          ctx.restore();
          break;
        case 'dust':
          ctx.fillStyle = p.color;
          ctx.fillRect(x - s * 2, y - s * 2, 4 * s * (1 - k * 0.5), 4 * s * (1 - k * 0.5));
          break;
        default:
          ctx.fillStyle = p.color;
          ctx.fillRect(x - s, y - s, 2 * s, 2 * s);
      }
    }
    ctx.globalAlpha = 1;
  }
}
