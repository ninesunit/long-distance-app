import { useEffect, useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  ld,
  bus,
  sendLive,
  useCollection,
  useIdentity,
  useNow,
  useRecord,
  useStatus,
} from '../../lib/api';
import { play } from '../../lib/sfx';
import { CatPreview, Icon, rise, stagger } from '../../ui/kit';
import { ago, countdown, daysBetween, greeting, todayKey, fmtDate } from '../../lib/time';
import { currentNeeds, growthOf, moodOf, level, petXp, DEFAULT_PET } from '../../lib/needs';
import { questionFor } from '../../lib/questions';
import type { Answer, CoupleInfo, DatePlan, HubPage, Note, PetData, Person, PlayerState, Song, StatusValue } from '@shared/types';

export const MOODS: { id: string; label: string; color: string }[] = [
  { id: 'happy', label: 'Happy', color: '#ffd97d' },
  { id: 'cozy', label: 'Cozy', color: '#ffb98f' },
  { id: 'loved', label: 'Loved', color: '#f27c9a' },
  { id: 'excited', label: 'Excited', color: '#a6e6c8' },
  { id: 'sleepy', label: 'Sleepy', color: '#cfc6e2' },
  { id: 'missing', label: 'Missing you', color: '#f6b3c4' },
  { id: 'stressed', label: 'Stressed', color: '#9fd2f5' },
  { id: 'sad', label: 'A bit down', color: '#b8b4cc' },
];

const STATUSES: { id: StatusValue; label: string }[] = [
  { id: 'free', label: 'Free to chat' },
  { id: 'busy', label: 'Busy' },
  { id: 'missing', label: 'Missing you' },
  { id: 'away', label: 'Away' },
  { id: 'sleeping', label: 'Sleeping' },
];

const TAPS = [
  { kind: 'think', label: 'Thinking of you', icon: 'heart', cls: 'rose' },
  { kind: 'kiss', label: 'Kiss', icon: 'heart', cls: 'pink' },
  { kind: 'hug', label: 'Hug', icon: 'hug', cls: 'peach' },
  { kind: 'boop', label: 'Boop', icon: 'paw', cls: 'lav' },
  { kind: 'goodnight', label: 'Goodnight', icon: 'moon', cls: 'night' },
] as const;

export default function Home({ go }: { go: (p: HubPage, arg?: any) => void }) {
  const id = useIdentity();
  const status = useStatus();
  const now = useNow(1000);
  const me = id?.deviceId ?? '';
  const meRec = useRecord<Person>('people', me);
  const partner = useRecord<Person>('people', id?.partnerId ?? '_');
  const couple = useRecord<CoupleInfo>('couple', 'main');
  const pet = useRecord<PetData>('pet', 'main')?.data ?? DEFAULT_PET;
  const { recs: dates } = useCollection<DatePlan>('dates');
  const { recs: notes } = useCollection<Note>('notes');
  const { recs: answers } = useCollection<Answer>('answers');
  const player = useRecord<PlayerState>('couple', 'player');
  const song = useRecord<Song>('songs', player?.data.songId ?? '_');
  const [sent, setSent] = useState<string | null>(null);
  const [imported, setImported] = useState<string | null | undefined>(undefined);
  const connected = status?.link === 'connected';
  const partnerName = partner?.data.name || id?.partnerName || 'your partner';

  useEffect(() => {
    ld.importDefaults().then((d: any) => setImported(d.done));
  }, []);

  const together = couple?.data.anniversary ? daysBetween(new Date(couple.data.anniversary + 'T00:00:00'), new Date(now)) : null;
  const nextDate = useMemo(() => dates.filter((d) => d.data.at > now).sort((a, b) => a.data.at - b.data.at)[0], [dates, now]);
  const latest = useMemo(() => notes.filter((n) => n.data.by !== me && n.data.deliveredAt !== null && (!n.data.openAt || n.data.openAt <= now)).sort((a, b) => b.data.at - a.data.at)[0], [notes, me, now]);
  const needs = currentNeeds(pet.needs, now);
  const mood = moodOf(needs);
  const q = questionFor();
  const myAnswer = answers.find((a) => a.id === `${todayKey()}:${me}`);
  const theirAnswer = answers.find((a) => a.data.day === todayKey() && a.data.by !== me);

  const tap = (kind: (typeof TAPS)[number]['kind']) => {
    if (kind === 'goodnight') {
      sendLive({ t: 'goodnight', by: me });
      play('goodnight');
      ld.patch('people', me, { status: 'sleeping', statusAt: Date.now() });
    } else {
      sendLive({ t: 'tap', kind, by: me });
      play(kind === 'think' ? 'think' : kind);
    }
    bus({ t: 'tap-local', kind });
    setSent(kind);
    setTimeout(() => setSent((s) => (s === kind ? null : s)), 1600);
  };

  return (
    <motion.div className="home" variants={stagger} initial="hidden" animate="show">
      <motion.section className="home-hero card" variants={rise}>
        <div className="grow">
          <div className="muted">{greeting(new Date(now))},</div>
          <h1 className="home-name">{id?.name || 'friend'}</h1>
          <div className="home-sub">
            {together !== null && together >= 0 ? (
              <span className="chip rose">
                <Icon name="heart" size={14} /> Together {together.toLocaleString()} days
              </span>
            ) : (
              <button className="chip" onClick={() => go('dates')}>
                Add your anniversary
              </button>
            )}
            {id?.partnerId && (
              <span className={`chip ${connected ? 'mint' : ''}`}>
                <span className={`dot ${connected ? 'on' : ''}`} />
                {connected ? `${partnerName} is here` : status?.lastSeen ? `${partnerName} was here ${ago(status.lastSeen, now)}` : `${partnerName} is away`}
              </span>
            )}
            {partner?.data.mood && (
              <span className="chip lav">
                <span className="mood-dot" style={{ background: MOODS.find((m) => m.id === partner.data.mood)?.color }} />
                {partnerName} feels {MOODS.find((m) => m.id === partner.data.mood)?.label.toLowerCase()}
              </span>
            )}
          </div>
        </div>
        <motion.div className="home-hero-cat" whileHover={{ scale: 1.04 }} onDoubleClick={() => go('cat')}>
          <CatPreview accessory={pet.accessory} breed={pet.breed} growth={growthOf(pet).growth} elder={growthOf(pet).elder} scale={3.2} />
          <div className="home-hero-catname">
            {pet.name} <span className="faint">Lv {level(petXp(pet))}</span>
          </div>
        </motion.div>
      </motion.section>

      {id?.partnerId && (
        <motion.section className="taps" variants={rise}>
          {TAPS.map((t) => (
            <motion.button
              key={t.kind}
              className={`tap ${t.cls} ${sent === t.kind ? 'sent' : ''}`}
              onClick={() => tap(t.kind)}
              whileHover={{ y: -4, rotate: t.kind === 'boop' ? -3 : 0 }}
              whileTap={{ scale: 0.92 }}
            >
              <motion.span key={sent === t.kind ? 'a' : 'b'} animate={sent === t.kind ? { scale: [1, 1.5, 1], rotate: [0, -12, 0] } : {}} transition={{ duration: 0.5 }}>
                <Icon name={t.icon} size={26} />
              </motion.span>
              <span>{sent === t.kind ? 'Sent' : t.label}</span>
              <AnimatePresence>
                {sent === t.kind && (
                  <motion.span className="tap-burst" initial={{ scale: 0.4, opacity: 1 }} animate={{ scale: 2.4, opacity: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.7 }} />
                )}
              </AnimatePresence>
            </motion.button>
          ))}
        </motion.section>
      )}

      <div className="home-grid">
        <motion.section className="card home-mood" variants={rise}>
          <h3>How are you feeling?</h3>
          <div className="mood-grid">
            {MOODS.map((m) => (
              <motion.button
                key={m.id}
                className={`mood ${meRec?.data.mood === m.id ? 'on' : ''}`}
                style={{ ['--mc' as any]: m.color }}
                whileTap={{ scale: 0.92 }}
                whileHover={{ y: -2 }}
                onClick={() => {
                  ld.patch('people', me, { mood: m.id, moodAt: Date.now() }, { name: id?.name ?? '', status: 'free', statusAt: Date.now() });
                  play('pop');
                }}
              >
                <span className="mood-dot" />
                {m.label}
              </motion.button>
            ))}
          </div>
          <div className="row status-row">
            <span className="muted small">Status</span>
            <select
              className="input sm"
              value={meRec?.data.status ?? 'free'}
              onChange={(e) => ld.patch('people', me, { status: e.target.value, statusAt: Date.now() }, { name: id?.name ?? '', status: 'free', statusAt: Date.now() })}
            >
              {STATUSES.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>
        </motion.section>

        <motion.section className="card home-card clickable" variants={rise} onClick={() => go('dates')} whileHover={{ y: -3 }}>
          <div className="card-kicker">
            <Icon name="dates" size={18} /> Next date
          </div>
          {nextDate ? (
            <>
              <h3 className="home-card-title">{nextDate.data.title}</h3>
              <Countdown at={nextDate.data.at} now={now} />
              <div className="muted small">
                {fmtDate(nextDate.data.at)}
                {nextDate.data.place ? ` at ${nextDate.data.place}` : ''}
              </div>
            </>
          ) : (
            <div className="muted">Nothing planned yet. Plan something to look forward to.</div>
          )}
        </motion.section>

        <motion.section className="card home-card clickable" variants={rise} onClick={() => go('cat')} whileHover={{ y: -3 }}>
          <div className="card-kicker">
            <Icon name="paw" size={18} /> {pet.name} is {mood.label.toLowerCase()}
          </div>
          <div className="mini-bars">
            {(
              [
                ['Food', needs.fullness, '#ffb98f'],
                ['Water', needs.thirst, '#9fd2f5'],
                ['Energy', needs.energy, '#ffd97d'],
                ['Love', needs.happiness, '#f27c9a'],
              ] as const
            ).map(([l, v, c]) => (
              <div key={l} className="mini-bar">
                <span>{l}</span>
                <div>
                  <motion.i style={{ background: c }} initial={{ width: 0 }} animate={{ width: `${v}%` }} transition={{ type: 'spring', stiffness: 80, damping: 16 }} />
                </div>
              </div>
            ))}
          </div>
        </motion.section>

        {id?.partnerId && (
        <motion.section className="card home-card clickable" variants={rise} onClick={() => go('letters', latest?.id)} whileHover={{ y: -3 }}>
          <div className="card-kicker">
            <Icon name="letter" size={18} /> Latest letter
          </div>
          {latest ? (
            <>
              <p className="home-letter">{latest.data.text}</p>
              <div className="muted small">
                from {partnerName}, {ago(latest.data.at, now)}
                {!latest.data.seenAt && <span className="chip rose tiny">new</span>}
              </div>
            </>
          ) : (
            <div className="muted">No letters yet. Write the first one.</div>
          )}
        </motion.section>
        )}

        {id?.partnerId ? (
        <motion.section className="card home-card clickable" variants={rise} onClick={() => go('daily')} whileHover={{ y: -3 }}>
          <div className="card-kicker">
            <Icon name="daily" size={18} /> Today's question
          </div>
          <h3 className="home-q">{q}</h3>
          <div className="row small">
            <span className={`chip ${myAnswer ? 'mint' : 'butter'}`}>{myAnswer ? 'You answered' : 'Your turn'}</span>
            <span className={`chip ${theirAnswer ? 'mint' : ''}`}>{theirAnswer ? `${partnerName} answered` : `${partnerName} hasn't yet`}</span>
          </div>
        </motion.section>
        ) : (
        <motion.section className="card home-card clickable solo-pair" variants={rise} onClick={() => go('settings', 'pair')} whileHover={{ y: -3 }}>
          <div className="card-kicker">
            <Icon name="heart" size={18} /> Better together
          </div>
          <h3 className="home-q">Pair with your person</h3>
          <div className="muted small">Share one cat between two desktops, plus letters, a daily question, live games, music in sync and a walkie-talkie.</div>
        </motion.section>
        )}

        <motion.section className="card home-card clickable" variants={rise} onClick={() => go('music')} whileHover={{ y: -3 }}>
          <div className="card-kicker">
            <Icon name="music" size={18} /> {player?.data.playing ? 'Listening together' : 'Music'}
          </div>
          {song ? (
            <div className="row">
              <div className={`vinyl ${player?.data.playing ? 'spin' : ''}`} />
              <div className="grow">
                <b className="ellipsis">{song.data.title}</b>
                <div className="muted small">{player?.data.playing ? 'playing on both computers' : 'paused'}</div>
              </div>
            </div>
          ) : (
            <div className="muted">Add songs and listen at the same time.</div>
          )}
        </motion.section>

        {id?.partnerId && imported === null && (
          <motion.section className="card home-card import-card clickable" variants={rise} onClick={() => go('settings', 'import')} whileHover={{ y: -3 }}>
            <div className="card-kicker">
              <Icon name="memories" size={18} /> From the old version
            </div>
            <div>Bring over your letters, photos, songs and cat from the previous Long Distance.</div>
          </motion.section>
        )}
      </div>
    </motion.div>
  );
}

function Countdown({ at, now }: { at: number; now: number }) {
  const c = countdown(at, now);
  const parts = [
    ['days', c.d],
    ['hrs', c.h],
    ['min', c.m],
    ['sec', c.s],
  ] as const;
  return (
    <div className="countdown">
      {parts.map(([l, v]) => (
        <div key={l}>
          <AnimatePresence mode="popLayout">
            <motion.b key={v} initial={{ y: -10, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 10, opacity: 0 }} transition={{ duration: 0.2 }}>
              {String(v).padStart(2, '0')}
            </motion.b>
          </AnimatePresence>
          <span>{l}</span>
        </div>
      ))}
    </div>
  );
}
