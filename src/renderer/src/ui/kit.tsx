import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { iconPath, drawCat, preloadAll, catFrame } from '../lib/sprites';
import { canvasSize } from '../lib/catdraw';
import { play } from '../lib/sfx';

export function Icon({ name, size = 22, className = '' }: { name: string; size?: number; className?: string }) {
  return <img className={`px ${className}`} src={iconPath(name)} style={{ width: size, height: 'auto' }} draggable={false} />;
}

export function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label?: string }) {
  return (
    <button
      className={`toggle ${on ? 'on' : ''}`}
      role="switch"
      aria-checked={on}
      aria-label={label}
      data-sfx="none"
      onClick={() => {
        play(on ? 'toggleOff' : 'toggleOn');
        onChange(!on);
      }}
    >
      <motion.span layout transition={{ type: 'spring', stiffness: 700, damping: 30 }} />
    </button>
  );
}

export function Slider({
  value,
  onChange,
  min = 0,
  max = 1,
  step = 0.01,
  onCommit,
}: {
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  step?: number;
  onCommit?: (v: number) => void;
}) {
  const pct = ((value - min) / (max - min)) * 100;
  return (
    <input
      className="slider"
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      style={{ ['--p' as any]: `${pct}%` }}
      onChange={(e) => onChange(Number(e.target.value))}
      onPointerUp={(e) => onCommit?.(Number((e.target as HTMLInputElement).value))}
    />
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: { id: T; label: ReactNode; title?: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="seg">
      {options.map((o) => (
        <button key={o.id} className={o.id === value ? 'on' : ''} title={o.title} onClick={() => onChange(o.id)}>
          {o.id === value && <motion.span layoutId={`seg-${options.map((x) => x.id).join('')}`} className="seg-bg" transition={{ type: 'spring', stiffness: 500, damping: 34 }} />}
          <span className="seg-label">{o.label}</span>
        </button>
      ))}
    </div>
  );
}

export function Modal({ open, onClose, children, width = 460 }: { open: boolean; onClose: () => void; children: ReactNode; width?: number }) {
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [open, onClose]);
  return (
    <AnimatePresence>
      {open && (
        <motion.div className="modal-back" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onMouseDown={onClose}>
          <motion.div
            className="modal card"
            style={{ width }}
            onMouseDown={(e) => e.stopPropagation()}
            initial={{ opacity: 0, y: 30, scale: 0.94 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 20, scale: 0.96 }}
            transition={{ type: 'spring', stiffness: 380, damping: 28 }}
          >
            {children}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function Bar({ value, color, label, icon }: { value: number; color: string; label: string; icon?: string }) {
  const low = value < 25;
  return (
    <div className={`statbar ${low ? 'low' : ''}`}>
      <div className="statbar-top">
        {icon && <Icon name={icon} size={16} />}
        <span>{label}</span>
        <b>{Math.round(value)}</b>
      </div>
      <div className="statbar-track">
        <motion.div
          className="statbar-fill"
          style={{ background: color }}
          initial={{ width: 0 }}
          animate={{ width: `${Math.max(2, value)}%` }}
          transition={{ type: 'spring', stiffness: 90, damping: 18 }}
        />
        <div className="statbar-ticks" />
      </div>
    </div>
  );
}

/** Animated cat preview (idles, blinks, breathes) for the hub. */
export function CatPreview({
  accessory,
  scale = 4,
  pose: forcedPose,
  className = '',
  onClick,
  breed,
  chonk = 0,
  dirt = 0,
  growth = 1,
  elder = false,
}: {
  accessory: string | null;
  breed?: string;
  /** 0..1, how well fed it looks. */
  chonk?: number;
  dirt?: number;
  /** 0 kitten .. 1 grown. */
  growth?: number;
  elder?: boolean;
  scale?: number;
  pose?: string;
  className?: string;
  onClick?: () => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [happyUntil, setHappyUntil] = useState(0);
  const happyRef = useRef(0);
  happyRef.current = happyUntil;
  const accRef = useRef(accessory);
  accRef.current = accessory;
  const breedRef = useRef(breed);
  breedRef.current = breed;
  const chonkRef = useRef(chonk);
  chonkRef.current = chonk;
  const dirtRef = useRef(dirt);
  dirtRef.current = dirt;
  const growRef = useRef({ growth, elder });
  growRef.current = { growth, elder };
  useEffect(() => {
    let raf = 0;
    let t0 = performance.now();
    let blinkAt = t0 + 2000;
    const off = document.createElement('canvas');
    off.width = 128;
    off.height = 96;
    const oc = off.getContext('2d')!;
    preloadAll();
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      const c = ref.current;
      if (!c) return;
      const ctx = c.getContext('2d')!;
      const happy = now < happyRef.current;
      let pose = forcedPose ?? (happy ? 'sit_happy' : 'sit');
      if (!happy && now > blinkAt) {
        pose = `${pose}_blink`;
        if (now > blinkAt + 140) blinkAt = now + 2500 + Math.random() * 3000;
      }
      oc.clearRect(0, 0, off.width, off.height);
      const g = growRef.current;
      const a = drawCat(oc, pose, accRef.current, breedRef.current, { dirt: dirtRef.current, chonk: chonkRef.current, growth: g.growth, elder: g.elder, time: (now - t0) / 1000 });
      void canvasSize;
      const dpr = devicePixelRatio || 1;
      const W = c.clientWidth * dpr;
      const H = c.clientHeight * dpr;
      if (c.width !== W) c.width = W;
      if (c.height !== H) c.height = H;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, W, H);
      ctx.imageSmoothingEnabled = false;
      const breathe = 1 + 0.02 * Math.sin((now - t0) / 600);
      const bounce = happy ? Math.abs(Math.sin((now - t0) / 120)) * 3 : 0;
      // never bigger than the box: leave room above the ears for a hat
      const ch = chonkRef.current;
      // size by the grown-up cat, so a kitten looks small in the same box
      const ref0 = catFrame(1, ch);
      void a;
      const fit = Math.min(scale, (c.clientHeight - 10) / (ref0.h + 18), c.clientWidth / (ref0.w * 1.1));
      const s = Math.max(0.5, fit) * dpr;
      ctx.translate(W / 2, H - 6 * dpr - bounce * dpr);
      const k = a.scale ?? 1;
      ctx.scale(s * k * (a.scaleX ?? 1), s * k * breathe);
      ctx.drawImage(off, -Math.round(a.w / 2), -(a.foot + 1));
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [scale, forcedPose]);
  return (
    <canvas
      ref={ref}
      className={`px cat-preview ${className}`}
      onClick={() => {
        setHappyUntil(performance.now() + 1800);
        play('purr', 600, 1.4);
        onClick?.();
      }}
    />
  );
}

export function Empty({ icon, title, body, children }: { icon: string; title: string; body?: string; children?: ReactNode }) {
  return (
    <motion.div className="empty" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}>
      <motion.div animate={{ y: [0, -6, 0] }} transition={{ repeat: Infinity, duration: 2.4, ease: 'easeInOut' }}>
        <Icon name={icon} size={52} />
      </motion.div>
      <h3>{title}</h3>
      {body && <p className="muted">{body}</p>}
      {children}
    </motion.div>
  );
}

export function PageHeader({ icon, title, sub, children }: { icon: string; title: string; sub?: ReactNode; children?: ReactNode }) {
  return (
    <div className="page-head">
      <motion.div
        className="page-head-icon"
        initial={{ rotate: -14, scale: 0.6 }}
        animate={{ rotate: 0, scale: 1 }}
        transition={{ type: 'spring', stiffness: 400, damping: 14 }}
      >
        <Icon name={icon} size={30} />
      </motion.div>
      <div className="grow">
        <h1>{title}</h1>
        {sub && <div className="muted page-sub">{sub}</div>}
      </div>
      {children}
    </div>
  );
}

/** Container that staggers its children in. */
export const stagger = {
  hidden: {},
  show: { transition: { staggerChildren: 0.045, delayChildren: 0.05 } },
};
export const rise = {
  hidden: { opacity: 0, y: 14 },
  show: { opacity: 1, y: 0, transition: { type: 'spring', stiffness: 380, damping: 30 } },
};

export function Spinner({ size = 18 }: { size?: number }) {
  return (
    <span className="spinner" style={{ width: size, height: size }}>
      <i />
      <i />
      <i />
      <i />
    </span>
  );
}
