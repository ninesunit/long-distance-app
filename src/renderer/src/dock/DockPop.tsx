import { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { ld, bus, useCollection, useRecord, useNow, getCached } from '../lib/api';
import { play } from '../lib/sfx';
import { iconPath } from '../lib/sprites';
import { currentNeeds, moodOf, DEFAULT_PET } from '../lib/needs';
import { toolIcon, TOOL_LABEL, type ToolKind } from '../overlay/engine/care';
import { questionFor, questionIndex } from '../lib/questions';
import { todayKey, ago } from '../lib/time';
import { PAPERS } from '../hub/pages/Letters';
import type { Answer, BowlsRec, HubPage, Note, PetData, PlayerState, Song } from '@shared/types';

/**
 * Small panels that open right next to the dock, so the everyday things
 * (feed the cat, write a quick letter, skip a song) do not need the big window.
 * Each one has a "more" link into the hub page for everything else.
 */
export type PopKind = 'cat' | 'letters' | 'music' | 'daily';
export const POP_KINDS: PopKind[] = ['cat', 'letters', 'music', 'daily'];

interface Props {
  kind: PopKind;
  at: { x: number; y: number };
  bar: DOMRect;
  vertical: boolean;
  me: string;
  partnerName: string;
  paired: boolean;
  player: (cmd: string, arg?: any) => void;
  onClose: () => void;
}

const W = 300;

export default function DockPop(p: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [h, setH] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setH(el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const more = (page: HubPage, arg?: any) => {
    p.onClose();
    bus({ t: 'open', page, arg });
  };

  // horizontal: above the bar, centred on the button; vertical: to the left of the bar
  const pad = 8;
  const style: Record<string, number> = p.vertical
    ? {
        right: Math.round(innerWidth - p.bar.left + 12),
        top: Math.round(Math.max(pad, Math.min(innerHeight - pad - h, p.at.y - h / 2))),
        maxHeight: innerHeight - pad * 2,
      }
    : {
        left: Math.round(Math.max(pad, Math.min(innerWidth - pad - W, p.at.x - W / 2))),
        bottom: Math.round(innerHeight - p.bar.top + 12),
        maxHeight: Math.max(160, p.bar.top - 20),
      };
  return (
    <motion.div
      ref={ref}
      className="dock-pop"
      data-hit
      style={{ ...style, width: W }}
      initial={{ opacity: 0, scale: 0.94, ...(p.vertical ? { x: 10 } : { y: 10 }) }}
      animate={{ opacity: 1, scale: 1, x: 0, y: 0 }}
      exit={{ opacity: 0, scale: 0.96, ...(p.vertical ? { x: 8 } : { y: 8 }), transition: { duration: 0.12 } }}
      transition={{ type: 'spring', stiffness: 520, damping: 34 }}
    >
      {p.kind === 'cat' && <CatPop more={more} />}
      {p.kind === 'letters' && <LetterPop {...p} more={more} />}
      {p.kind === 'music' && <MusicPop player={p.player} more={more} />}
      {p.kind === 'daily' && <DailyPop me={p.me} partnerName={p.partnerName} more={more} />}
    </motion.div>
  );
}

function Head({ icon, title, sub, onMore, moreLabel }: { icon: string; title: string; sub?: string; onMore: () => void; moreLabel: string }) {
  return (
    <div className="pop-head">
      <img className="px" src={iconPath(icon)} />
      <b>{title}</b>
      {sub && <i>{sub}</i>}
      <button className="pop-more" onClick={onMore} title={moreLabel}>
        {moreLabel}
        <svg viewBox="0 0 8 8" shapeRendering="crispEdges">
          <path fill="currentColor" d="M2 1h2v1h1v1h1v2H5v1H4v1H2V6h1V5h1V3H3V2H2z" />
        </svg>
      </button>
    </div>
  );
}

function Meter({ label, value, color }: { label: string; value: number; color: string }) {
  return (
    <div className={`pop-meter ${value < 25 ? 'low' : ''}`}>
      <span>{label}</span>
      <i>
        <em style={{ width: `${Math.max(3, Math.min(100, value))}%`, background: color }} />
      </i>
    </div>
  );
}

const CARE: ToolKind[] = ['food', 'water', 'treat', 'wand', 'brush', 'sponge'];
const SHORT: Record<string, string> = { food: 'Food', water: 'Water', treat: 'Treat', wand: 'Wand', brush: 'Brush', sponge: 'Sponge' };

function CatPop({ more }: { more: (p: HubPage, a?: any) => void }) {
  const pet = useRecord<PetData>('pet', 'main')?.data ?? DEFAULT_PET;
  const bowls = useRecord<BowlsRec>('couple', 'bowls')?.data ?? { food: 0, water: 0, at: 0 };
  const now = useNow(5000);
  const n = currentNeeds(pet.needs, now);
  const mood = moodOf(n);
  const icons = useMemo(() => Object.fromEntries(CARE.map((k) => [k, toolIcon(k)])) as Record<ToolKind, string>, []);
  const [held, setHeld] = useState<ToolKind | null>(null);
  const pick = (k: ToolKind) => {
    bus({ t: 'tool', kind: k });
    play('pop');
    setHeld(k);
    window.setTimeout(() => setHeld((d) => (d === k ? null : d)), 1600);
  };
  return (
    <>
      <Head icon="cat" title={pet.name} sub={mood.label} onMore={() => more('cat')} moreLabel="Cat page" />
      <div className="pop-meters">
        <Meter label="Food" value={n.fullness} color="#ffb98f" />
        <Meter label="Water" value={n.thirst} color="#9fd2f5" />
        <Meter label="Energy" value={n.energy} color="#ffd97d" />
        <Meter label="Love" value={n.happiness} color="#f27c9a" />
      </div>
      <div className="pop-bowls">
        <span>Bowls</span>
        <i><em style={{ width: `${Math.round(bowls.food)}%`, background: '#ffb98f' }} /></i>
        <i><em style={{ width: `${Math.round(bowls.water)}%`, background: '#9fd2f5' }} /></i>
      </div>
      <div className="pop-care">
        {CARE.map((k) => (
          <button key={k} onClick={() => pick(k)} title={`${TOOL_LABEL[k]}: appears in your cursor. Right-click to put it away.`} className={held === k ? 'on' : ''}>
            <img className="px" src={icons[k]} onLoad={(e) => (e.currentTarget.style.width = `${Math.min(24, e.currentTarget.naturalWidth * 1.5)}px`)} />
            <span>{held === k ? 'In hand' : SHORT[k] ?? TOOL_LABEL[k]}</span>
          </button>
        ))}
      </div>
    </>
  );
}

function LetterPop(p: Props & { more: (pg: HubPage, a?: any) => void }) {
  const { recs } = useCollection<Note>('notes');
  const [text, setText] = useState('');
  const [paper, setPaper] = useState('cream');
  const [sent, setSent] = useState(false);
  const latest = useMemo(
    () =>
      recs
        .filter((r) => r.data.by !== p.me && r.data.deliveredAt !== null && (!r.data.openAt || r.data.openAt <= Date.now()))
        .sort((a, b) => b.data.at - a.data.at)
        .slice(0, 3),
    [recs, p.me]
  );
  const send = () => {
    const t = text.trim();
    if (!t || !p.me) return;
    ld.put('notes', `n${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, {
      text: t.slice(0, 4000),
      by: p.me,
      at: Date.now(),
      paper,
      openAt: null,
      openHint: null,
      seenAt: null,
      deliveredAt: null,
    } satisfies Note);
    play('send');
    setText('');
    setSent(true);
    window.setTimeout(() => setSent(false), 2400);
  };
  return (
    <>
      <Head icon="letter" title="Letters" onMore={() => p.more('letters')} moreLabel="All letters" />
      {latest.length > 0 && (
        <div className="pop-list">
          {latest.map((r) => (
            <button key={r.id} onClick={() => p.more('letters', r.id)} className={r.data.seenAt ? '' : 'new'}>
              <span>{r.data.text.slice(0, 60)}</span>
              <i>{r.data.seenAt ? ago(r.data.at) : 'new'}</i>
            </button>
          ))}
        </div>
      )}
      {sent ? (
        <div className="pop-sent">The cat is carrying it to {p.partnerName}</div>
      ) : (
        <>
          <textarea
            className="pop-text"
            rows={4}
            maxLength={4000}
            placeholder={`Dear ${p.partnerName},`}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) send();
            }}
          />
          <div className="pop-row">
            <div className="pop-papers">
              {PAPERS.map((pp) => (
                <button key={pp.id} className={paper === pp.id ? 'on' : ''} style={{ background: pp.bg, borderColor: pp.line }} title={pp.label} onClick={() => setPaper(pp.id)} />
              ))}
            </div>
            <button className="pop-go" disabled={!text.trim()} onClick={send}>
              Send
            </button>
          </div>
        </>
      )}
    </>
  );
}

function MusicPop({ player, more }: { player: (c: string, a?: any) => void; more: (p: HubPage, a?: any) => void }) {
  const st = useRecord<PlayerState>('couple', 'player')?.data;
  const { recs: songs } = useCollection<Song>('songs');
  const song = st?.songId ? (songs.find((s) => s.id === st.songId)?.data ?? getCached<Song>('songs', st.songId)?.data) : null;
  return (
    <>
      <Head icon="music" title="Music" onMore={() => more('music')} moreLabel="Playlist" />
      <div className="pop-song">
        <b>{song?.title ?? (songs.length ? 'Nothing playing' : 'No songs yet')}</b>
        {song?.artist && <span>{song.artist}</span>}
      </div>
      <div className="pop-transport">
        <button onClick={() => player('prev')} disabled={!songs.length} title="Previous">
          <svg viewBox="0 0 10 10" shapeRendering="crispEdges"><path fill="currentColor" d="M1 2h2v6H1zM9 2v6H8V7H7V6H6V4h1V3h1V2z M6 4v2H5V4z" /></svg>
        </button>
        <button className="big" onClick={() => player('toggle')} disabled={!songs.length} title={st?.playing ? 'Pause' : 'Play'}>
          {st?.playing ? (
            <svg viewBox="0 0 10 10" shapeRendering="crispEdges"><path fill="currentColor" d="M2 2h2v6H2zM6 2h2v6H6z" /></svg>
          ) : (
            <svg viewBox="0 0 10 10" shapeRendering="crispEdges"><path fill="currentColor" d="M3 1h1v1h1v1h1v1h1v2H6v1H5v1H4v1H3z" /></svg>
          )}
        </button>
        <button onClick={() => player('next')} disabled={!songs.length} title="Next">
          <svg viewBox="0 0 10 10" shapeRendering="crispEdges"><path fill="currentColor" d="M7 2h2v6H7zM1 2v6h1V7h1V6h1V4H3V3H2V2z M4 4v2h1V4z" /></svg>
        </button>
      </div>
      <div className="pop-sub">Plays on both computers at once.</div>
    </>
  );
}

function DailyPop({ me, partnerName, more }: { me: string; partnerName: string; more: (p: HubPage, a?: any) => void }) {
  const { recs } = useCollection<Answer>('answers');
  const day = todayKey();
  const mine = recs.find((r) => r.id === `${day}:${me}`);
  const theirs = recs.find((r) => r.data.day === day && r.data.by !== me);
  const [text, setText] = useState('');
  const save = () => {
    if (!text.trim() || !me) return;
    ld.put('answers', `${day}:${me}`, { day, q: questionIndex(), text: text.trim().slice(0, 1000), by: me, at: Date.now() } satisfies Answer);
    play(theirs ? 'success' : 'send');
    setText('');
  };
  return (
    <>
      <Head icon="daily" title="Daily question" onMore={() => more('daily')} moreLabel="Past days" />
      <div className="pop-q">{questionFor()}</div>
      {mine ? (
        <>
          <div className="pop-ans"><i>You</i>{mine.data.text}</div>
          <div className="pop-ans theirs">
            <i>{partnerName}</i>
            {theirs ? theirs.data.text : 'Not answered yet. You will both see the answers once they reply.'}
          </div>
        </>
      ) : (
        <>
          <textarea className="pop-text" rows={3} maxLength={1000} placeholder="Your answer..." value={text} onChange={(e) => setText(e.target.value)} />
          <div className="pop-row">
            <span className="pop-sub">{theirs ? `${partnerName} answered. Reply to see it.` : 'Hidden until you have both replied.'}</span>
            <button className="pop-go" disabled={!text.trim()} onClick={save}>
              {theirs ? 'Reveal' : 'Save'}
            </button>
          </div>
        </>
      )}
    </>
  );
}
