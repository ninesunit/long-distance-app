import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ld, uid, sendLive, useCollection, useIdentity, useLive, useStatus, blobUrl, whose } from '../../lib/api';
import { play } from '../../lib/sfx';
import { Empty, PageHeader } from '../../ui/kit';
import { ago } from '../../lib/time';
import type { Doodle, HubPage } from '@shared/types';

interface Stroke {
  id: string;
  by: string;
  color: string;
  size: number;
  erase: boolean;
  pts: number[]; // x,y pairs in board coordinates
}

const W = 1200;
const H = 720;
const COLORS = ['#2a1438', '#f27c9a', '#e0525e', '#f6a05a', '#ffd97d', '#74c77f', '#5f95e0', '#9b7fd6', '#ffffff'];
const SIZES = [3, 7, 14, 26];

// Strokes survive page switches while the app runs.
let board: Stroke[] = [];

export default function DoodlePage(_: { arg?: any; go: (p: HubPage, a?: any) => void }) {
  const id = useIdentity();
  const me = id?.deviceId ?? '';
  const status = useStatus();
  const connected = status?.link === 'connected';
  const canvas = useRef<HTMLCanvasElement>(null);
  const [color, setColor] = useState(COLORS[1]);
  const [size, setSize] = useState(SIZES[1]);
  const [erase, setErase] = useState(false);
  const [partnerCursor, setPartnerCursor] = useState<{ x: number; y: number } | null>(null);
  const [partnerHere, setPartnerHere] = useState(false);
  const [saved, setSaved] = useState(false);
  const { recs } = useCollection<Doodle>('doodles');
  const doodles = recs.slice().sort((a, b) => b.data.at - a.data.at);
  const drawing = useRef<Stroke | null>(null);
  const pending = useRef<number[]>([]);
  const remote = useRef(new Map<string, Stroke>());

  const ctx = () => canvas.current!.getContext('2d')!;

  const drawSeg = (s: Stroke, from: number) => {
    const c = ctx();
    c.save();
    c.globalCompositeOperation = s.erase ? 'destination-out' : 'source-over';
    c.strokeStyle = s.color;
    c.lineWidth = s.size;
    c.lineCap = 'round';
    c.lineJoin = 'round';
    c.beginPath();
    const p = s.pts;
    const start = Math.max(0, from - 2);
    c.moveTo(p[start], p[start + 1]);
    if (p.length === 2) c.lineTo(p[0] + 0.01, p[1]);
    for (let i = start + 2; i < p.length; i += 2) c.lineTo(p[i], p[i + 1]);
    c.stroke();
    c.restore();
  };

  const redraw = () => {
    const c = ctx();
    c.clearRect(0, 0, W, H);
    for (const s of board) drawSeg(s, 0);
  };

  useEffect(() => {
    redraw();
    sendLive({ t: 'doodle', op: 'stroke', data: { hello: true }, by: me });
    sendLive({ t: 'presence', page: 'doodle', by: me });
    const flush = setInterval(() => {
      const s = drawing.current;
      if (s && pending.current.length) {
        sendLive({ t: 'doodle', op: 'stroke', data: { id: s.id, color: s.color, size: s.size, erase: s.erase, pts: pending.current }, by: me });
        pending.current = [];
      }
    }, 40);
    return () => {
      clearInterval(flush);
      sendLive({ t: 'presence', page: null, by: me });
    };
  }, []);

  useLive((m) => {
    if (m.t === 'presence') setPartnerHere(m.page === 'doodle');
    if (m.t !== 'doodle') return;
    if (m.op === 'cursor') {
      setPartnerCursor(m.data);
      setPartnerHere(true);
      return;
    }
    if (m.op === 'clear') {
      board = [];
      redraw();
      play('whoosh');
      return;
    }
    const d = m.data;
    if (d.hello) {
      setPartnerHere(true);
      if (board.length) sendLive({ t: 'doodle', op: 'stroke', data: { sync: board }, by: me });
      return;
    }
    if (d.sync) {
      if (!board.length) {
        board = d.sync;
        redraw();
      }
      return;
    }
    if (d.undo) {
      board = board.filter((s) => s.id !== d.undo);
      redraw();
      return;
    }
    let s = remote.current.get(d.id);
    if (!s) {
      s = { id: d.id, by: m.by, color: d.color, size: d.size, erase: d.erase, pts: [] };
      remote.current.set(d.id, s);
      board.push(s);
    }
    const from = s.pts.length;
    s.pts.push(...d.pts);
    drawSeg(s, from);
  });

  const toBoard = (e: React.PointerEvent) => {
    const r = canvas.current!.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * W, ((e.clientY - r.top) / r.height) * H];
  };

  let lastCursor = 0;
  return (
    <div>
      <PageHeader
        icon="doodle"
        title="Doodle together"
        sub={connected ? (partnerHere ? `${id?.partnerName ?? 'Your partner'} is drawing with you` : `Strokes appear live on ${id?.partnerName ?? 'your partner'}'s screen when they open this page`) : 'Draw now, save it to share later'}
      >
        <button
          className="btn"
          onClick={() => {
            board = [];
            redraw();
            sendLive({ t: 'doodle', op: 'clear', data: null, by: me });
            play('whoosh');
          }}
        >
          Clear
        </button>
        <button
          className="btn primary"
          onClick={async () => {
            const out = document.createElement('canvas');
            out.width = W;
            out.height = H;
            const o = out.getContext('2d')!;
            o.fillStyle = '#fffaf2';
            o.fillRect(0, 0, W, H);
            o.drawImage(canvas.current!, 0, 0);
            const blob: Blob = await new Promise((r) => out.toBlob((b) => r(b!), 'image/png'));
            const bid = await ld.putBlob(new Uint8Array(await blob.arrayBuffer()), 'png');
            await ld.put('doodles', uid(), { blob: bid, by: me, at: Date.now() } satisfies Doodle);
            play('success');
            setSaved(true);
            setTimeout(() => setSaved(false), 1600);
          }}
        >
          {saved ? 'Saved' : 'Save to gallery'}
        </button>
      </PageHeader>

      <div className="doodle-wrap card">
        <div className="doodle-tools">
          {COLORS.map((c) => (
            <motion.button
              key={c}
              className={`swatch ${color === c && !erase ? 'on' : ''}`}
              style={{ background: c }}
              onClick={() => {
                setColor(c);
                setErase(false);
              }}
              whileHover={{ scale: 1.15 }}
              whileTap={{ scale: 0.9 }}
            />
          ))}
          <div className="tool-sep" />
          {SIZES.map((s) => (
            <button key={s} className={`size ${size === s ? 'on' : ''}`} onClick={() => setSize(s)}>
              <i style={{ width: Math.min(22, s), height: Math.min(22, s), background: erase ? 'var(--faint)' : color }} />
            </button>
          ))}
          <div className="tool-sep" />
          <button className={`btn sm ${erase ? 'lav' : 'ghost'}`} onClick={() => setErase((v) => !v)}>
            Eraser
          </button>
          <button
            className="btn sm ghost"
            onClick={() => {
              for (let i = board.length - 1; i >= 0; i--) {
                if (board[i].by === me) {
                  const sid = board[i].id;
                  board.splice(i, 1);
                  redraw();
                  sendLive({ t: 'doodle', op: 'stroke', data: { undo: sid }, by: me });
                  play('pop');
                  break;
                }
              }
            }}
          >
            Undo
          </button>
        </div>
        <div className="doodle-board">
          <canvas
            ref={canvas}
            width={W}
            height={H}
            onPointerDown={(e) => {
              (e.target as HTMLElement).setPointerCapture(e.pointerId);
              const [x, y] = toBoard(e);
              const s: Stroke = { id: uid(), by: me, color, size, erase, pts: [x, y] };
              drawing.current = s;
              board.push(s);
              pending.current = [x, y];
              drawSeg(s, 0);
            }}
            onPointerMove={(e) => {
              const [x, y] = toBoard(e);
              const now = performance.now();
              if (now - lastCursor > 60) {
                lastCursor = now;
                sendLive({ t: 'doodle', op: 'cursor', data: { x: x / W, y: y / H }, by: me });
              }
              const s = drawing.current;
              if (!s) return;
              const from = s.pts.length;
              s.pts.push(x, y);
              pending.current.push(x, y);
              drawSeg(s, from);
            }}
            onPointerUp={() => {
              const s = drawing.current;
              if (s && pending.current.length) sendLive({ t: 'doodle', op: 'stroke', data: { id: s.id, color: s.color, size: s.size, erase: s.erase, pts: pending.current }, by: me });
              pending.current = [];
              drawing.current = null;
            }}
          />
          <AnimatePresence>
            {partnerCursor && partnerHere && (
              <motion.div
                className="partner-cursor"
                initial={{ opacity: 0, scale: 0.6 }}
                animate={{ opacity: 1, scale: 1, left: `${partnerCursor.x * 100}%`, top: `${partnerCursor.y * 100}%` }}
                exit={{ opacity: 0 }}
                transition={{ type: 'spring', stiffness: 600, damping: 40 }}
              >
                <svg viewBox="0 0 16 16"><path d="M2 1l11 6-5 1.5L6 14z" /></svg>
                <span>{id?.partnerName}</span>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>

      <section className="card album">
        <div className="row section-head">
          <h3>Saved doodles</h3>
        </div>
        {doodles.length === 0 ? (
          <Empty icon="doodle" title="Nothing saved yet" body="Save a drawing and it is kept on both computers." />
        ) : (
          <div className="album-grid doodles">
            {doodles.map((d) => (
              <motion.div key={d.id} className="album-item doodle-item" layout whileHover={{ scale: 1.04 }}>
                <img src={blobUrl(d.data.blob)} />
                <span>
                  {whose(d.data.by) === 'me' ? 'you' : id?.partnerName}, {ago(d.data.at)}
                </span>
                <button className="x" onClick={() => ld.del('doodles', d.id)} title="Delete">
                  <svg viewBox="0 0 10 10"><path d="M2 2l6 6M8 2l-6 6" /></svg>
                </button>
              </motion.div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
