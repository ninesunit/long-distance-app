// Desktop pieces for the couple features: the clock and distance sign, a
// trinket the cat just found, and parcels sent over by the partner.

import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ld } from '../lib/api';
import { play } from '../lib/sfx';
import { iconPath, toyPath } from '../lib/sprites';
import { toolIcon } from './engine/care';
import { ENVELOPE, FILE, PARCEL, trinketById, trinketUrl } from '../lib/trinkets';
import { distanceKm, hourIn, hoursApart, timeIn, wxLabel } from '../lib/couple';
import type { Gift, Note, Person, Rec } from '@shared/types';

// ---------------------------------------------------------------------------
// Clock and distance sign
// ---------------------------------------------------------------------------

function Sky({ tz }: { tz?: string }) {
  const h = hourIn(tz);
  const day = h >= 6 && h < 18;
  if (!day) return <img className="px ov-clock-sky" src={iconPath('moon')} />;
  // a little pixel sun
  return (
    <svg className="ov-clock-sky" viewBox="0 0 11 11" shapeRendering="crispEdges">
      <path fill="#f2a93b" d="M5 0h1v2H5zM5 9h1v2H5zM0 5h2v1H0zM9 5h2v1H9zM1 1h1v1H1zM9 1h1v1H9zM1 9h1v1H1zM9 9h1v1H9z" />
      <path fill="#2a1438" d="M4 2h3v1h1v1h1v3H8v1H7v1H4V8H3V7H2V4h1V3h1z" />
      <path fill="#ffd97d" d="M4 3h3v1h1v3H7v1H4V7H3V4h1z" />
      <path fill="#fff6c9" d="M4 4h1v1H4z" />
    </svg>
  );
}

function Row({ name, p, me }: { name: string; p?: Person; me?: boolean }) {
  const tz = p?.tz;
  const diff = me ? 0 : hoursApart(tz);
  return (
    <div className="ov-clock-row">
      <Sky tz={tz} />
      <b>{name}</b>
      <span className="ov-clock-time">{timeIn(tz)}</span>
      {!me && diff !== 0 && <i>{diff > 0 ? `+${diff}h` : `${diff}h`}</i>}
      {p?.wx && Date.now() - p.wx.at < 3 * 3_600_000 && (
        <span className="ov-clock-wx" title={wxLabel(p.wx.code)}>
          {Math.round(p.wx.temp)}°
        </span>
      )}
    </div>
  );
}

export function ClockBadge(props: { me?: Person; partner?: Person; partnerName: string; onHide: () => void }) {
  const [, setTick] = useState(0);
  const [pos, setPos] = useState<{ x: number; y: number }>(() => {
    try {
      const p = JSON.parse(localStorage.getItem('ld-clock-pos') || '');
      if (typeof p.x === 'number') return { x: Math.min(p.x, innerWidth - 120), y: Math.min(p.y, innerHeight - 60) };
    } catch {}
    return { x: 24, y: 24 };
  });
  const drag = useRef<{ ox: number; oy: number } | null>(null);
  useEffect(() => {
    const i = setInterval(() => setTick((n) => n + 1), 15_000);
    return () => clearInterval(i);
  }, []);
  const { me, partner } = props;
  const km = me?.lat != null && me?.lon != null && partner?.lat != null && partner?.lon != null ? distanceKm({ lat: me.lat, lon: me.lon }, { lat: partner.lat, lon: partner.lon }) : null;
  return (
    <motion.div
      className="ov-clock"
      data-hit
      style={{ left: pos.x, top: pos.y }}
      initial={{ opacity: 0, y: -12, scale: 0.9 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, scale: 0.9 }}
      transition={{ type: 'spring', stiffness: 380, damping: 26 }}
      title="Drag to move. Right-click to hide."
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        drag.current = { ox: e.clientX - pos.x, oy: e.clientY - pos.y };
      }}
      onPointerMove={(e) => {
        if (!drag.current) return;
        setPos({ x: Math.max(0, Math.min(innerWidth - 80, e.clientX - drag.current.ox)), y: Math.max(0, Math.min(innerHeight - 40, e.clientY - drag.current.oy)) });
      }}
      onPointerUp={() => {
        drag.current = null;
        localStorage.setItem('ld-clock-pos', JSON.stringify(pos));
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        props.onHide();
      }}
    >
      <Row name="You" p={me} me />
      <Row name={props.partnerName} p={partner} />
      <div className="ov-clock-foot">
        {km != null ? (
          <>
            <img className="px" src={iconPath('heart')} />
            {km < 1 ? 'right next to each other' : `${Math.round(km).toLocaleString('en-US')} km apart`}
          </>
        ) : (
          <span>Add your cities in Settings for the distance</span>
        )}
      </div>
    </motion.div>
  );
}

// ---------------------------------------------------------------------------
// A trinket the cat just found
// ---------------------------------------------------------------------------

export interface Found {
  item: string;
  x: number;
  key: number;
}

export function FoundGift(props: { found: Found; ground: number; catName: string; partnerName: string | null; onKeep: () => void; onSend: () => void }) {
  const t = trinketById(props.found.item);
  const [open, setOpen] = useState(false);
  const left = Math.max(110, Math.min(innerWidth - 110, props.found.x));
  return (
    <motion.div
      className="ov-found"
      data-hit
      style={{ left, bottom: innerHeight - props.ground + 2 }}
      initial={{ opacity: 0, y: -40, scale: 0.4 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: -24, scale: 0.6 }}
      transition={{ type: 'spring', stiffness: 260, damping: 14 }}
    >
      <AnimatePresence>
        {open && (
          <motion.div className="ov-found-card" initial={{ opacity: 0, y: 8, scale: 0.9 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 6, scale: 0.94 }}>
            <b>
              {props.catName} found a {t.label}
            </b>
            <div className="ov-found-btns">
              {props.partnerName && (
                <button className="send" onClick={props.onSend}>
                  Send to {props.partnerName}
                </button>
              )}
              <button onClick={props.onKeep}>Keep it</button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      <motion.button
        className="ov-found-item"
        onClick={() => {
          setOpen((v) => !v);
          play('pop');
        }}
        animate={{ y: [0, -5, 0] }}
        transition={{ repeat: Infinity, duration: 1.5, ease: 'easeInOut' }}
        whileHover={{ scale: 1.12 }}
        title={`${props.catName} found something`}
      >
        <img className="px" src={trinketUrl(t, 4)} />
        <span className="ov-found-glint" />
      </motion.button>
    </motion.div>
  );
}

// ---------------------------------------------------------------------------
// Parcels from the partner
// ---------------------------------------------------------------------------

export function Parcel(props: { rec: Rec<Gift>; x: number; ground: number; from: string; onOpened: () => void }) {
  const g = props.rec.data;
  const [open, setOpen] = useState(false);
  const left = Math.max(150, Math.min(innerWidth - 150, props.x));
  const t = g.kind === 'trinket' ? trinketById(g.item) : null;
  const file = g.kind === 'file' && g.blob ? g : null;
  const [fileState, setFileState] = useState<'idle' | 'saving' | 'saved' | 'waiting'>('idle');
  const saveFile = async () => {
    if (!file) return;
    setFileState('saving');
    const r = await ld.saveFile(file.blob!, file.name || 'file');
    if (r === 'missing') setFileState('waiting');
    else if (r === 'saved') {
      setFileState('saved');
      play('success');
    } else setFileState('idle');
  };
  const openIt = () => {
    if (open) return;
    setOpen(true);
    play('sparkle');
    ld.patch('gifts', props.rec.id, { openedAt: Date.now() });
  };
  const host = (() => {
    try {
      return g.url ? new URL(g.url).hostname.replace(/^www\./, '') : '';
    } catch {
      return '';
    }
  })();
  return (
    <motion.div
      className="ov-parcel"
      data-hit
      style={{ left, bottom: innerHeight - props.ground + 2 }}
      initial={{ opacity: 0, y: -innerHeight * 0.7, rotate: -18 }}
      animate={{ opacity: 1, y: 0, rotate: [-18, 10, -5, 0] }}
      exit={{ opacity: 0, scale: 0.6, y: -20 }}
      transition={{ type: 'spring', stiffness: 90, damping: 11 }}
    >
      <AnimatePresence>
        {open && (
          <motion.div className="ov-parcel-card" initial={{ opacity: 0, y: 12, scale: 0.85 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ type: 'spring', stiffness: 360, damping: 22 }}>
            {file ? (
              <>
                <motion.img className="px ov-parcel-trinket" src={trinketUrl(FILE, 5)} initial={{ rotate: -20, scale: 0.3 }} animate={{ rotate: 0, scale: 1 }} transition={{ type: 'spring', stiffness: 300, damping: 10 }} />
                <b>A file from {props.from}</b>
                <span className="ov-parcel-url" title={file.name}>
                  {file.name} <i>{fmtSize(file.size ?? 0)}</i>
                </span>
                {fileState === 'waiting' && <span className="ov-parcel-note">Still coming over. Try again in a moment.</span>}
                <div className="ov-found-btns">
                  <button className="send" onClick={saveFile} disabled={fileState === 'saving'}>
                    {fileState === 'saved' ? 'Saved' : fileState === 'saving' ? 'Saving' : 'Save it'}
                  </button>
                  <button onClick={props.onOpened}>Close</button>
                </div>
              </>
            ) : t ? (
              <>
                <motion.img className="px ov-parcel-trinket" src={trinketUrl(t, 6)} initial={{ rotate: -30, scale: 0.3 }} animate={{ rotate: 0, scale: 1 }} transition={{ type: 'spring', stiffness: 300, damping: 10 }} />
                <b>A {t.label}</b>
                <span>from {props.from}. It is on your shelf now.</span>
                <div className="ov-found-btns">
                  <button className="send" onClick={props.onOpened}>
                    Aww, thank you
                  </button>
                </div>
              </>
            ) : (
              <>
                <b>{g.url ? `A link from ${props.from}` : `A note from ${props.from}`}</b>
                {g.url ? <span className="ov-parcel-url">{host || g.url}</span> : <p className="ov-parcel-text">{g.text}</p>}
                <div className="ov-found-btns">
                  {g.url && (
                    <button
                      className="send"
                      onClick={() => {
                        ld.openWeb(g.url!);
                        props.onOpened();
                      }}
                    >
                      Open it
                    </button>
                  )}
                  <button
                    onClick={() => {
                      ld.copy(g.url ?? g.text ?? '');
                      play('success');
                      props.onOpened();
                    }}
                  >
                    Copy
                  </button>
                  <button onClick={props.onOpened}>Close</button>
                </div>
              </>
            )}
          </motion.div>
        )}
      </AnimatePresence>
      {!open && (
        <motion.button className="ov-parcel-box" onClick={openIt} whileHover={{ scale: 1.1, rotate: -4 }} whileTap={{ scale: 0.9 }} title={`From ${props.from}. Click to open`}>
          <img className="px" src={trinketUrl(g.kind === 'file' ? FILE : PARCEL, 4)} />
          <span>from {props.from}</span>
        </motion.button>
      )}
    </motion.div>
  );
}

const fmtSize = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : n >= 1e3 ? `${Math.round(n / 1e3)} KB` : `${n} B`);

// ---------------------------------------------------------------------------
// A letter the cat set down on the desktop
// ---------------------------------------------------------------------------

export function DeskLetter(props: { rec: Rec<Note>; x: number; ground: number; from: string; onOpen: () => void }) {
  const n = props.rec.data;
  const sealed = !!n.openAt && n.openAt > Date.now();
  const left = Math.max(70, Math.min(innerWidth - 70, props.x));
  return (
    <motion.button
      className="ov-desk-letter"
      data-hit
      style={{ left, bottom: innerHeight - props.ground + 2 }}
      initial={{ opacity: 0, y: -30, rotate: -20, scale: 0.6 }}
      animate={{ opacity: 1, y: 0, rotate: [-20, 8, -3, 0], scale: 1 }}
      exit={{ opacity: 0, y: -40, scale: 0.6, rotate: 10 }}
      transition={{ type: 'spring', stiffness: 220, damping: 13 }}
      whileHover={{ y: -6, rotate: -4 }}
      whileTap={{ scale: 0.92 }}
      onClick={props.onOpen}
      title={sealed ? `A sealed letter from ${props.from}` : `A letter from ${props.from}. Click to read`}
    >
      <motion.img className="px" src={trinketUrl(ENVELOPE, 4)} animate={{ y: [0, -3, 0] }} transition={{ repeat: Infinity, duration: 2, ease: 'easeInOut' }} />
      <span>{sealed ? 'sealed' : `from ${props.from}`}</span>
    </motion.button>
  );
}

// ---------------------------------------------------------------------------
// Right-click on the cat: a little care menu
// ---------------------------------------------------------------------------

export type CatAction = 'pet' | 'feed' | 'water' | 'play' | 'brush' | 'bath' | 'treat' | 'trick' | 'nap' | 'send';

export function CatMenu(props: { x: number; y: number; catName: string; partnerName: string | null; onAction: (a: CatAction) => void; onClose: () => void }) {
  const items: { id: CatAction; label: string; src: string }[] = [
    { id: 'pet', label: 'Pet', src: iconPath('heart') },
    { id: 'feed', label: 'Food', src: toolIcon('food') },
    { id: 'water', label: 'Water', src: toolIcon('water') },
    { id: 'treat', label: 'Treat', src: toolIcon('treat') },
    { id: 'play', label: 'Wand', src: toolIcon('wand') },
    { id: 'brush', label: 'Brush', src: toolIcon('brush') },
    { id: 'bath', label: 'Bath', src: toolIcon('sponge') },
    { id: 'nap', label: 'Nap', src: toyPath('pillow') },
  ];
  if (props.partnerName) items.push({ id: 'send', label: `To ${props.partnerName.split(' ')[0].slice(0, 9)}`, src: iconPath('hug') });
  useEffect(() => {
    // a safety net: it closes by itself if left alone for a while
    const t = setTimeout(props.onClose, 20000);
    const key = (e: KeyboardEvent) => e.key === 'Escape' && props.onClose();
    window.addEventListener('keydown', key);
    return () => {
      clearTimeout(t);
      window.removeEventListener('keydown', key);
    };
  }, []);
  const w = 4 * 64 + 16;
  const left = Math.max(8, Math.min(innerWidth - w - 8, props.x - w / 2));
  const top = Math.max(8, props.y - (Math.ceil(items.length / 4) * 64 + 48));
  return (
    <motion.div
      className="ov-catmenu"
      data-hit
      style={{ left, top, width: w }}
      initial={{ opacity: 0, y: 10, scale: 0.85 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 6, scale: 0.9 }}
      transition={{ type: 'spring', stiffness: 460, damping: 26 }}
      onContextMenu={(e) => {
        e.preventDefault();
        props.onClose();
      }}
    >
      <div className="ov-catmenu-head">
        <b className="ov-catmenu-title">{props.catName}</b>
        <button className="ov-catmenu-x" onClick={props.onClose} title="Close (or click anywhere else)" aria-label="Close">
          <svg viewBox="0 0 8 7" width="11" height="10" shapeRendering="crispEdges" fill="currentColor"><rect x="0" y="0" width="2" height="1" /><rect x="6" y="0" width="2" height="1" /><rect x="1" y="1" width="2" height="1" /><rect x="5" y="1" width="2" height="1" /><rect x="2" y="2" width="2" height="1" /><rect x="4" y="2" width="2" height="1" /><rect x="3" y="3" width="2" height="1" /><rect x="3" y="3" width="2" height="1" /><rect x="4" y="4" width="2" height="1" /><rect x="2" y="4" width="2" height="1" /><rect x="5" y="5" width="2" height="1" /><rect x="1" y="5" width="2" height="1" /><rect x="6" y="6" width="2" height="1" /><rect x="0" y="6" width="2" height="1" /></svg>
        </button>
      </div>
      <div className="ov-catmenu-grid">
        {items.map((it, i) => (
          <motion.button
            key={it.id}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.02 * i }}
            whileHover={{ y: -3 }}
            whileTap={{ scale: 0.9 }}
            onClick={() => props.onAction(it.id)}
          >
            {/* every icon at the same pixel size, so the small sprites are not blown up */}
            <span className="ov-catmenu-ico">
              <img className="px" src={it.src} onLoad={(e) => (e.currentTarget.style.width = `${Math.min(40, e.currentTarget.naturalWidth * 1.5)}px`)} />
            </span>
            <span>{it.label}</span>
          </motion.button>
        ))}
      </div>
    </motion.div>
  );
}
