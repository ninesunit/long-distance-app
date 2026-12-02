import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ld, useBus, useIdentity, usePrefs, useRecord, useStatus } from '../../lib/api';
import { play } from '../../lib/sfx';
import { Icon, PageHeader, Segmented, rise, stagger } from '../../ui/kit';
import Confetti from '../../ui/Confetti';
import type { GameRec, HubPage } from '@shared/types';

// The current game lives in the synced record couple/game. Every move is a
// normal write, so it shows up live on the other computer, is still there after
// leaving the page or restarting, and reaches an offline partner later.

type GameId = GameRec['game'];
type Cell = 0 | 1 | 2; // 1 = first player, 2 = second

const SPEC: Record<GameId, { cols: number; rows: number; win: number; gravity: boolean }> = {
  c4: { cols: 7, rows: 6, win: 4, gravity: true },
  ttt: { cols: 3, rows: 3, win: 3, gravity: false },
};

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
  const solo = !id?.partnerId;
  const [laser, setLaser] = useState(false);
  const rec = useRecord<GameRec>('couple', 'game');
  const g = rec?.data ?? null;
  const [which, setWhich] = useState<GameId>(g?.game ?? 'c4');
  const partnerName = id?.partnerName ?? 'Partner';
  const prevN = useRef<number | null>(null);
  const prevWinner = useRef<number>(0);

  useBus((m) => m.t === 'laser-local' && setLaser(m.on));

  // Who am I in the current game? 0 = watching.
  const mySide: 0 | 1 | 2 = !g ? 0 : g.p1 === me ? 1 : g.p2 === me ? 2 : 0;
  const vsCat = g?.p2 === 'cat';
  const myTurn = !!g && !g.winner && mySide !== 0 && g.turn === mySide;
  const oppName = vsCat ? 'the cat' : partnerName;

  useEffect(() => {
    if (g?.game && g.game !== which) setWhich(g.game);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [g?.game, g?.at]);

  // Sounds for moves made anywhere, including on the other computer.
  useEffect(() => {
    if (!g) return;
    if (prevN.current !== null && g.n > prevN.current) play(g.game === 'c4' ? 'thud' : 'pop');
    if (g.winner && !prevWinner.current && prevN.current !== null) {
      setTimeout(() => play(g.winner === 3 ? 'boop' : g.winner === mySide ? 'success' : 'error'), 250);
    }
    prevN.current = g.n;
    prevWinner.current = g.winner;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [g?.n, g?.winner]);

  const write = (next: GameRec) => ld.put('couple', 'game', next);

  const start = (game: GameId, vs: 'partner' | 'cat') => {
    const p2 = vs === 'cat' || !id?.partnerId ? 'cat' : id.partnerId;
    write({ game, board: emptyBoard(game), turn: 1, n: 0, p1: me, p2, winner: 0, line: [], last: -1, at: Date.now(), by: me });
    setWhich(game);
    play('pop');
  };

  const moveAs = (cur: GameRec, move: number, side: 1 | 2) => {
    if (cur.winner || cur.turn !== side) return;
    const r = apply(cur.game, cur.board as Cell[], move, side);
    if (!r) return;
    const { w, line } = checkWin(cur.game, r.board);
    write({ ...cur, board: r.board, turn: side === 1 ? 2 : 1, n: cur.n + 1, winner: w, line, last: r.idx, at: Date.now(), by: me });
  };

  const myMove = (move: number) => {
    if (!g || !myTurn) return;
    moveAs(g, move, mySide as 1 | 2);
  };

  // The cat takes its turn. Only the person playing against it runs the cat.
  useEffect(() => {
    if (!g || !vsCat || g.winner || g.turn !== 2 || g.p1 !== me) return;
    const t = setTimeout(() => moveAs(g, catMove(g.game, g.board as Cell[], 2), 2), 650);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [g?.n, g?.p2, g?.winner, g?.at]);

  const showing = g && g.game === which ? g : null;
  const spec = SPEC[which];

  return (
    <motion.div variants={stagger} initial="hidden" animate="show">
      <PageHeader
        icon="games"
        title="Games"
        sub={solo ? 'Play against the cat. Pair up to play each other live.' : 'Play together live. Games are saved, so you can come back to them any time.'}
      />
      <motion.section className={`card laser-card ${laser ? 'on' : ''}`} variants={rise}>
        <motion.div className="laser-orb" animate={laser ? { scale: [1, 1.15, 1] } : {}} transition={{ repeat: Infinity, duration: 0.8 }}>
          <Icon name="laser" size={42} />
        </motion.div>
        <div className="grow">
          <h3>Laser pointer</h3>
          <p className="muted small">
            Your cursor becomes a red dot {connected ? `on ${partnerName}'s screen` : 'on your screen'} and the cat goes wild chasing it. Toggle any time with{' '}
            <kbd>{prefs.laserHotkey.replace('CommandOrControl', 'Ctrl')}</kbd>.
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
            onChange={(v) => setWhich(v)}
            options={[
              { id: 'c4', label: 'Four in a row' },
              { id: 'ttt', label: 'Tic-tac-toe' },
            ]}
          />
          <div className="spacer" />
          {!solo && (
            <button className="btn sm" onClick={() => start(which, 'partner')} title={connected ? '' : `${partnerName} is offline. They can make their move when they are back.`}>
              {showing && !vsCat && !showing.winner ? 'New game' : `Play ${partnerName}`}
            </button>
          )}
          <button className="btn sm ghost" onClick={() => start(which, 'cat')}>
            Play the cat
          </button>
        </div>
        <div className="game-area">
          {showing && showing.winner !== 0 && showing.winner === mySide && <Confetti />}
          <div className="game-status">
            {!showing ? (
              <span className="muted">{g && g.game !== which ? 'Your saved game is on the other board. Switch back to it, or start a new one here.' : 'Start a game to play.'}</span>
            ) : showing.winner ? (
              <motion.b key={showing.at} initial={{ scale: 0.6 }} animate={{ scale: 1 }}>
                {showing.winner === 3
                  ? "It's a draw"
                  : showing.winner === mySide
                    ? 'You win'
                    : mySide === 0
                      ? 'Game over'
                      : `${vsCat ? 'The cat' : oppName} wins`}
              </motion.b>
            ) : (
              <span>
                <span className={`token-dot p${showing.turn}`} />{' '}
                {myTurn
                  ? 'Your turn'
                  : mySide === 0
                    ? `${partnerName} is playing the cat`
                    : `Waiting for ${oppName}${!vsCat && !connected ? ' (offline, they can move later)' : '...'}`}
              </span>
            )}
          </div>
          <div className={`board ${which}`} style={{ gridTemplateColumns: `repeat(${spec.cols}, 1fr)` }}>
            {(showing?.board ?? emptyBoard(which)).map((v, i) => {
              const col = i % spec.cols;
              const row = Math.floor(i / spec.cols);
              return (
                <button
                  key={i}
                  className={`cell ${showing?.line.includes(i) ? 'win' : ''} ${showing?.last === i ? 'last' : ''}`}
                  disabled={!myTurn || !showing}
                  onClick={() => myMove(spec.gravity ? col : i)}
                >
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
          {showing && (
            <div className="row small game-legend">
              <span>
                <span className="token-dot p1" /> {showing.p1 === me ? 'You' : partnerName}
              </span>
              <span>
                <span className="token-dot p2" /> {showing.p2 === 'cat' ? 'The cat' : showing.p2 === me ? 'You' : partnerName}
              </span>
              {showing.winner !== 0 && (
                <button className="btn sm primary" onClick={() => start(showing.game, vsCat || solo ? 'cat' : 'partner')}>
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
