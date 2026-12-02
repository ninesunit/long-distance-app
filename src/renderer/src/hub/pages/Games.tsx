import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ld, sendLive, useBus, useIdentity, useLive, usePrefs, useStatus } from '../../lib/api';
import { play } from '../../lib/sfx';
import { Icon, PageHeader, Segmented, rise, stagger } from '../../ui/kit';
import Confetti from '../../ui/Confetti';
import type { HubPage } from '@shared/types';

type GameId = 'c4' | 'ttt';

const SPEC: Record<GameId, { cols: number; rows: number; win: number; gravity: boolean }> = {
  c4: { cols: 7, rows: 6, win: 4, gravity: true },
  ttt: { cols: 3, rows: 3, win: 3, gravity: false },
};

type Cell = 0 | 1 | 2; // 1 = first player, 2 = second

interface GState {
  game: GameId;
  board: Cell[];
  turn: 1 | 2;
  n: number;
  mySide: 1 | 2;
  vs: 'partner' | 'cat';
  winner: 0 | 1 | 2 | 3; // 3 = draw
  line: number[];
  last: number;
}

function emptyBoard(g: GameId): Cell[] {
  return Array(SPEC[g].cols * SPEC[g].rows).fill(0);
}

function dropIndex(g: GameId, b: Cell[], col: number): number {
  const { cols, rows } = SPEC[g];
  for (let r = rows - 1; r >= 0; r--) if (!b[r * cols + col]) return r * cols + col;
  return -1;
}

function checkWin(g: GameId, b: Cell[]): { w: 0 | 1 | 2 | 3; line: number[] } {
  const { cols, rows, win } = SPEC[g];
  const dirs = [
    [1, 0],
    [0, 1],
    [1, 1],
    [1, -1],
  ];
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const v = b[r * cols + c];
      if (!v) continue;
      for (const [dc, dr] of dirs) {
        const line = [r * cols + c];
        for (let k = 1; k < win; k++) {
          const rr = r + dr * k;
          const cc = c + dc * k;
          if (rr < 0 || rr >= rows || cc < 0 || cc >= cols || b[rr * cols + cc] !== v) break;
          line.push(rr * cols + cc);
        }
        if (line.length === win) return { w: v as 1 | 2, line };
      }
    }
  return { w: b.every((x) => x) ? 3 : 0, line: [] };
}

function legalMoves(g: GameId, b: Cell[]): number[] {
  if (SPEC[g].gravity) return Array.from({ length: SPEC[g].cols }, (_, c) => c).filter((c) => dropIndex(g, b, c) >= 0);
  return b.map((v, i) => (v ? -1 : i)).filter((i) => i >= 0);
}

function apply(g: GameId, b: Cell[], move: number, side: 1 | 2): { board: Cell[]; idx: number } | null {
  const idx = SPEC[g].gravity ? dropIndex(g, b, move) : b[move] ? -1 : move;
  if (idx < 0) return null;
  const nb = b.slice();
  nb[idx] = side;
  return { board: nb, idx };
}

/** The cat's strategy: win if it can, block you if it must, prefer the middle. */
function catMove(g: GameId, b: Cell[], side: 1 | 2): number {
  const moves = legalMoves(g, b);
  const other = side === 1 ? 2 : 1;
  for (const s of [side, other] as const)
    for (const m of moves) {
      const r = apply(g, b, m, s);
      if (r && checkWin(g, r.board).w === s) return m;
    }
  const mid = g === 'c4' ? 3 : 4;
  const scored = moves.map((m) => ({ m, s: -Math.abs(m - mid) + Math.random() * 1.5 }));
  scored.sort((a, b2) => b2.s - a.s);
  return scored[0].m;
}

export default function Games(_: { arg?: any; go: (p: HubPage, a?: any) => void }) {
  const id = useIdentity();
  const me = id?.deviceId ?? '';
  const status = useStatus();
  const [prefs] = usePrefs();
  const connected = status?.link === 'connected';
  const [laser, setLaser] = useState(false);
  const [which, setWhich] = useState<GameId>('c4');
  const [st, setSt] = useState<GState | null>(null);
  const stRef = useRef(st);
  stRef.current = st;
  const [invite, setInvite] = useState<GameId | null>(null);
  const partnerName = id?.partnerName ?? 'Partner';

  useBus((m) => m.t === 'laser-local' && setLaser(m.on));

  const start = (game: GameId, vs: 'partner' | 'cat') => {
    const s: GState = { game, board: emptyBoard(game), turn: 1, n: 0, mySide: 1, vs, winner: 0, line: [], last: -1 };
    setSt(s);
    setWhich(game);
    play('pop');
    if (vs === 'partner') sendLive({ t: 'game', game, data: { op: 'new' }, by: me });
  };

  const doMove = (s: GState, move: number, side: 1 | 2): GState | null => {
    if (s.winner || s.turn !== side) return null;
    const r = apply(s.game, s.board, move, side);
    if (!r) return null;
    const { w, line } = checkWin(s.game, r.board);
    play(s.game === 'c4' ? 'thud' : 'pop');
    if (w) setTimeout(() => play(w === 3 ? 'boop' : w === s.mySide ? 'success' : 'error'), 250);
    return { ...s, board: r.board, turn: side === 1 ? 2 : 1, n: s.n + 1, winner: w, line, last: r.idx };
  };

  const myMove = (move: number) => {
    const s = stRef.current;
    if (!s || s.turn !== s.mySide) return;
    const next = doMove(s, move, s.mySide);
    if (!next) return;
    setSt(next);
    if (s.vs === 'partner') sendLive({ t: 'game', game: s.game, data: { op: 'move', move, n: s.n }, by: me });
  };

  // the cat takes its turn
  useEffect(() => {
    if (!st || st.vs !== 'cat' || st.winner || st.turn === st.mySide) return;
    const t = setTimeout(() => {
      const s = stRef.current!;
      const m = catMove(s.game, s.board, s.turn);
      const next = doMove(s, m, s.turn);
      if (next) setSt(next);
    }, 650);
    return () => clearTimeout(t);
  }, [st]);

  useLive((m) => {
    if (m.t !== 'game') return;
    const d = m.data;
    if (d.op === 'new') {
      setInvite(m.game as GameId);
      setWhich(m.game as GameId);
      setSt({ game: m.game as GameId, board: emptyBoard(m.game as GameId), turn: 1, n: 0, mySide: 2, vs: 'partner', winner: 0, line: [], last: -1 });
      play('notify');
      setTimeout(() => setInvite(null), 3000);
    }
    if (d.op === 'move') {
      const s = stRef.current;
      if (!s || s.vs !== 'partner') return;
      if (d.n !== s.n) {
        // out of sync: ask for the full state
        sendLive({ t: 'game', game: s.game, data: { op: 'sync?' }, by: me });
        return;
      }
      const other = s.mySide === 1 ? 2 : 1;
      const next = doMove(s, d.move, other);
      if (next) setSt(next);
    }
    if (d.op === 'sync?' && stRef.current) {
      const s = stRef.current;
      sendLive({ t: 'game', game: s.game, data: { op: 'sync', board: s.board, turn: s.turn, n: s.n, side: s.mySide }, by: me });
    }
    if (d.op === 'sync') {
      const s = stRef.current;
      const { w, line } = checkWin(m.game as GameId, d.board);
      setSt({ game: m.game as GameId, board: d.board, turn: d.turn, n: d.n, mySide: d.side === 1 ? 2 : 1, vs: 'partner', winner: w, line, last: s?.last ?? -1 });
    }
  });

  const spec = st ? SPEC[st.game] : SPEC[which];
  const myTurn = st && !st.winner && st.turn === st.mySide;
  const oppName = st?.vs === 'cat' ? 'the cat' : partnerName;

  return (
    <motion.div variants={stagger} initial="hidden" animate="show">
      <PageHeader icon="games" title="Games" sub="Play together live. If your partner is away, the cat will happily play instead." />
      <motion.section className={`card laser-card ${laser ? 'on' : ''}`} variants={rise}>
        <motion.div className="laser-orb" animate={laser ? { scale: [1, 1.15, 1] } : {}} transition={{ repeat: Infinity, duration: 0.8 }}>
          <Icon name="laser" size={42} />
        </motion.div>
        <div className="grow">
          <h3>Laser pointer</h3>
          <p className="muted small">
            Your cursor becomes a red dot on {connected ? `${partnerName}'s` : 'your'} screen and the cat goes wild chasing it. Toggle any time with <kbd>{prefs.laserHotkey.replace('CommandOrControl', 'Ctrl')}</kbd>.
          </p>
        </div>
        <button className={`btn ${laser ? 'danger' : 'primary'}`} onClick={() => ld.setLaser(!laser)}>
          {laser ? 'Stop laser' : 'Start laser'}
        </button>
      </motion.section>

      <motion.section className="card game-card" variants={rise}>
        <div className="row section-head">
          <Segmented
            value={which}
            onChange={(g) => {
              setWhich(g);
              if (st && st.game !== g) setSt(null);
            }}
            options={[
              { id: 'c4', label: 'Four in a row' },
              { id: 'ttt', label: 'Tic-tac-toe' },
            ]}
          />
          <div className="spacer" />
          <button className="btn sm" disabled={!connected} onClick={() => start(which, 'partner')} title={connected ? '' : `${partnerName} is offline`}>
            Play {partnerName}
          </button>
          <button className="btn sm ghost" onClick={() => start(which, 'cat')}>
            Play the cat
          </button>
        </div>
        <AnimatePresence>
          {invite && (
            <motion.div className="game-invite" initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
              {partnerName} started a game. They go first.
            </motion.div>
          )}
        </AnimatePresence>
        <div className="game-area">
          {st && st.winner === st.mySide && <Confetti />}
          <div className="game-status">
            {!st ? (
              <span className="muted">Start a game to play.</span>
            ) : st.winner ? (
              <motion.b initial={{ scale: 0.6 }} animate={{ scale: 1 }}>
                {st.winner === 3 ? "It's a draw" : st.winner === st.mySide ? 'You win' : `${oppName === 'the cat' ? 'The cat' : oppName} wins`}
              </motion.b>
            ) : (
              <span>
                <span className={`token-dot p${st.turn}`} /> {myTurn ? 'Your turn' : `Waiting for ${oppName}...`}
              </span>
            )}
          </div>
          <div className={`board ${which}`} style={{ gridTemplateColumns: `repeat(${spec.cols}, 1fr)` }}>
            {(st?.board ?? emptyBoard(which)).map((v, i) => {
              const col = i % spec.cols;
              const row = Math.floor(i / spec.cols);
              return (
                <button key={i} className={`cell ${st?.line.includes(i) ? 'win' : ''}`} disabled={!myTurn} onClick={() => myMove(spec.gravity ? col : i)}>
                  <AnimatePresence>
                    {v !== 0 && (
                      <motion.span
                        className={`token p${v} ${which}`}
                        initial={spec.gravity ? { y: -(row + 1) * 54, opacity: 0.6 } : { scale: 0, rotate: -40 }}
                        animate={spec.gravity ? { y: 0, opacity: 1 } : { scale: 1, rotate: 0 }}
                        transition={spec.gravity ? { type: 'spring', stiffness: 500, damping: 22 } : { type: 'spring', stiffness: 500, damping: 16 }}
                      >
                        {which === 'ttt' && (v === 1 ? <Icon name="heart" size={40} /> : <Icon name="paw" size={40} />)}
                      </motion.span>
                    )}
                  </AnimatePresence>
                </button>
              );
            })}
          </div>
          {st && (
            <div className="row small game-legend">
              <span>
                <span className={`token-dot p${st.mySide}`} /> You
              </span>
              <span>
                <span className={`token-dot p${st.mySide === 1 ? 2 : 1}`} /> {oppName}
              </span>
              {st.winner !== 0 && (
                <button className="btn sm primary" onClick={() => start(st.game, st.vs === 'partner' && connected ? 'partner' : 'cat')}>
                  Play again
                </button>
              )}
            </div>
          )}
        </div>
      </motion.section>
    </motion.div>
  );
}
