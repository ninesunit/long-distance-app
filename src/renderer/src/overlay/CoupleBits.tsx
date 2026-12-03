// Desktop pieces for the couple features: the clock and distance sign, a
// trinket the cat just found, and parcels sent over by the partner.

import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ld } from '../lib/api';
import { play } from '../lib/sfx';
import { iconPath } from '../lib/sprites';
import { PARCEL, trinketById, trinketUrl } from '../lib/trinkets';
import { distanceKm, hourIn, hoursApart, timeIn, wxLabel } from '../lib/couple';
import type { Gift, Person, Rec } from '@shared/types';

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
            {t ? (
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
          <img className="px" src={trinketUrl(PARCEL, 4)} />
          <span>from {props.from}</span>
        </motion.button>
      )}
    </motion.div>
  );
}
