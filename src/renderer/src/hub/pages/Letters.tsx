import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ld, uid, useCollection, useIdentity, useNow, useRecord } from '../../lib/api';
import { play } from '../../lib/sfx';
import { Empty, Icon, PageHeader, Segmented, Toggle } from '../../ui/kit';
import { ago, countdown, fmtDate, fmtTime } from '../../lib/time';
import type { HubPage, Note, Person, PetData, Rec } from '@shared/types';

export const PAPERS: { id: string; label: string; bg: string; line: string; ink: string }[] = [
  { id: 'cream', label: 'Cream', bg: '#fff7e6', line: '#efdcb8', ink: '#2a1438' },
  { id: 'rose', label: 'Rose', bg: '#ffe9ef', line: '#f7c6d3', ink: '#4a1a2c' },
  { id: 'lav', label: 'Lavender', bg: '#f0ebfb', line: '#d7cdf0', ink: '#2a1438' },
  { id: 'mint', label: 'Mint', bg: '#e8f8ef', line: '#c4ead6', ink: '#173d2c' },
  { id: 'sky', label: 'Sky', bg: '#e8f4ff', line: '#c7e2fa', ink: '#1b2f4a' },
  { id: 'night', label: 'Night', bg: '#2b2346', line: '#3d3360', ink: '#fbefd5' },
];
export const paperOf = (id: string) => PAPERS.find((p) => p.id === id) ?? PAPERS[0];

const HINTS = ['Open when you miss me', 'Open when you can not sleep', 'Open when you had a bad day', 'Open on our anniversary', 'Open when you need a smile'];

type Filter = 'all' | 'in' | 'out' | 'sealed';

export default function Letters({ arg }: { arg?: any; go: (p: HubPage, a?: any) => void }) {
  const id = useIdentity();
  const me = id?.deviceId ?? '';
  const now = useNow(1000);
  const { recs } = useCollection<Note>('notes');
  const partner = useRecord<Person>('people', id?.partnerId ?? '_');
  const partnerName = partner?.data.name || id?.partnerName || 'Partner';
  const [filter, setFilter] = useState<Filter>('all');
  const [sel, setSel] = useState<string | null>(typeof arg === 'string' ? arg : null);
  const [composing, setComposing] = useState(false);

  useEffect(() => {
    if (typeof arg === 'string') {
      setSel(arg);
      setComposing(false);
    }
  }, [arg]);

  const catName = useRecord<PetData>('pet', 'main')?.data.name || 'The cat';
  // letters for me that the cat has not brought over yet stay a surprise
  const onTheWay = recs.filter((n) => n.data.by !== me && n.data.deliveredAt === null).length;
  const list = useMemo(() => {
    const s = recs.slice().sort((a, b) => b.data.at - a.data.at);
    return s.filter((n) => {
      if (n.data.by !== me && n.data.deliveredAt === null) return false;
      const sealed = !!n.data.openAt && n.data.openAt > now;
      if (filter === 'in') return n.data.by !== me;
      if (filter === 'out') return n.data.by === me;
      if (filter === 'sealed') return sealed;
      return true;
    });
  }, [recs, filter, me, now]);

  const current = recs.find((r) => r.id === sel) ?? null;

  // mark as read when opened
  useEffect(() => {
    if (current && current.data.by !== me && !current.data.seenAt && (!current.data.openAt || current.data.openAt <= Date.now())) {
      ld.patch('notes', current.id, { seenAt: Date.now() });
    }
  }, [current?.id, current?.data.openAt, now > (current?.data.openAt ?? 0)]);

  return (
    <div className="letters">
      <PageHeader icon="letter" title="Letters" sub={`Little notes for ${partnerName}. Seal one to open later.`}>
        <button
          className="btn primary"
          onClick={() => {
            setComposing(true);
            setSel(null);
            play('page');
          }}
        >
          Write a letter
        </button>
      </PageHeader>
      <div className="letters-body">
        <div className="letters-list card">
          <Segmented
            value={filter}
            onChange={setFilter}
            options={[
              { id: 'all', label: 'All' },
              { id: 'in', label: 'For me' },
              { id: 'out', label: 'Sent' },
              { id: 'sealed', label: 'Sealed' },
            ]}
          />
          {onTheWay > 0 && (
            <motion.div className="letters-otw" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }}>
              <Icon name="cat" size={18} />
              {catName} is bringing {onTheWay > 1 ? `${onTheWay} letters` : 'a letter'} from {partnerName}. Keep an eye on your desktop.
            </motion.div>
          )}
          <div className="letter-items">
            <AnimatePresence initial={false}>
              {list.map((n, i) => {
                const sealed = !!n.data.openAt && n.data.openAt > now;
                const unread = n.data.by !== me && !n.data.seenAt && !sealed;
                const p = paperOf(n.data.paper);
                return (
                  <motion.button
                    key={n.id}
                    layout
                    className={`letter-item ${sel === n.id ? 'on' : ''}`}
                    onClick={() => {
                      setSel(n.id);
                      setComposing(false);
                      play(sealed ? 'boop' : 'page');
                    }}
                    initial={{ opacity: 0, x: -10 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, height: 0 }}
                    transition={{ delay: Math.min(i, 10) * 0.025 }}
                  >
                    <span className="paper-swatch" style={{ background: p.bg, borderColor: p.line }}>
                      {sealed && <Icon name="heart" size={12} />}
                    </span>
                    <span className="grow">
                      <span className="letter-item-top">
                        <b>{n.data.by === me ? `To ${partnerName}` : `From ${partnerName}`}</b>
                        <span className="faint">
                          {n.data.by === me && n.data.deliveredAt === null ? <span className="chip tiny lav">on its way</span> : null} {ago(n.data.at, now)}
                        </span>
                      </span>
                      <span className="letter-item-text">{sealed ? n.data.openHint || `Sealed until ${fmtDate(n.data.openAt!)}` : n.data.text}</span>
                    </span>
                    {unread && <span className="unread-dot" />}
                  </motion.button>
                );
              })}
            </AnimatePresence>
            {!list.length && <div className="faint small pad">Nothing here yet.</div>}
          </div>
        </div>
        <div className="letters-view">
          <AnimatePresence mode="wait">
            {composing ? (
              <Composer key="compose" me={me} partnerName={partnerName} onSent={(nid) => {
                setComposing(false);
                setSel(nid);
              }} />
            ) : current ? (
              <Reader key={current.id} note={current} me={me} partnerName={partnerName} myName={id?.name ?? 'Me'} now={now} onDelete={() => setSel(null)} />
            ) : (
              <motion.div key="empty" className="card letters-empty" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                <Empty icon="letter" title="Pick a letter" body="Or write a new one. Letters wait for your partner even when they are offline.">
                  <button className="btn primary" onClick={() => setComposing(true)}>
                    Write a letter
                  </button>
                </Empty>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}

function Reader({ note, me, partnerName, myName, now, onDelete }: { note: Rec<Note>; me: string; partnerName: string; myName: string; now: number; onDelete: () => void }) {
  const n = note.data;
  const sealed = !!n.openAt && n.openAt > now;
  const p = paperOf(n.paper);
  const [confirm, setConfirm] = useState(false);
  if (sealed) {
    const c = countdown(n.openAt!, now);
    return (
      <motion.div className="card sealed-view" initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }}>
        <motion.div className="big-envelope" animate={{ rotate: [0, -3, 3, 0] }} transition={{ repeat: Infinity, duration: 3, ease: 'easeInOut' }}>
          <div className="env-back" />
          <div className="env-flap closed" />
          <div className="env-seal">
            <Icon name="heart" size={22} />
          </div>
        </motion.div>
        <h2>{n.openHint || 'A sealed letter'}</h2>
        <p className="muted">
          {n.by === me ? `You sealed this for ${partnerName}.` : `${partnerName} sealed this for you.`} It opens on {fmtDate(n.openAt!, { weekday: 'long', month: 'long', day: 'numeric' })} at {fmtTime(n.openAt!)}.
        </p>
        <div className="countdown">
          {(
            [
              ['days', c.d],
              ['hrs', c.h],
              ['min', c.m],
              ['sec', c.s],
            ] as const
          ).map(([l, v]) => (
            <div key={l}>
              <b>{String(v).padStart(2, '0')}</b>
              <span>{l}</span>
            </div>
          ))}
        </div>
      </motion.div>
    );
  }
  return (
    <motion.div className="reader" initial="closed" animate="open" exit={{ opacity: 0, y: 10 }}>
      <motion.div className="envelope-open" variants={{ closed: { opacity: 1 }, open: { opacity: 0, transition: { delay: 0.55, duration: 0.25 } } }}>
        <div className="env-back" />
        <motion.div className="env-flap" variants={{ closed: { rotateX: 0 }, open: { rotateX: 180, transition: { duration: 0.4 } } }} />
      </motion.div>
      <motion.article
        className="paper"
        style={{ background: p.bg, color: p.ink, ['--line' as any]: p.line }}
        variants={{ closed: { y: 60, opacity: 0, scale: 0.92 }, open: { y: 0, opacity: 1, scale: 1, transition: { delay: 0.3, type: 'spring', stiffness: 200, damping: 22 } } }}
      >
        <div className="paper-date">{fmtDate(n.at, { weekday: 'long', month: 'long', day: 'numeric' })}</div>
        <div className="paper-to">Dear {n.by === me ? partnerName : myName},</div>
        <p className="paper-text">{n.text}</p>
        <div className="paper-sign">
          with love,
          <br />
          <b>{n.by === me ? myName : partnerName}</b>
        </div>
      </motion.article>
      <div className="reader-actions">
        <span className="faint small">
          {n.by === me ? (n.seenAt ? `Read ${ago(n.seenAt, now)}` : 'Not read yet') : `Received ${ago(n.at, now)}`}
        </span>
        <div className="spacer" />
        {confirm ? (
          <>
            <span className="small">Delete for both of you?</span>
            <button className="btn sm ghost" onClick={() => setConfirm(false)}>
              Keep
            </button>
            <button
              className="btn sm danger"
              onClick={() => {
                ld.del('notes', note.id);
                play('whoosh');
                onDelete();
              }}
            >
              Delete
            </button>
          </>
        ) : (
          <button className="btn sm ghost" onClick={() => setConfirm(true)}>
            Delete
          </button>
        )}
      </div>
    </motion.div>
  );
}

function Composer({ me, partnerName, onSent }: { me: string; partnerName: string; onSent: (id: string) => void }) {
  const [text, setText] = useState('');
  const [paper, setPaper] = useState('cream');
  const [seal, setSeal] = useState(false);
  const [openAt, setOpenAt] = useState(() => {
    const d = new Date(Date.now() + 86400000);
    d.setMinutes(0, 0, 0);
    return toLocalInput(d);
  });
  const [hint, setHint] = useState(HINTS[0]);
  const [sending, setSending] = useState(false);
  const p = paperOf(paper);

  const send = () => {
    if (!text.trim()) return;
    setSending(true);
    play('send');
    const nid = uid();
    setTimeout(() => {
      ld.put('notes', nid, {
        text: text.trim(),
        by: me,
        at: Date.now(),
        paper,
        openAt: seal ? new Date(openAt).getTime() : null,
        openHint: seal ? hint.trim() || null : null,
        seenAt: null,
        // the cat carries it over before it shows up for them
        deliveredAt: null,
      } satisfies Note);
      onSent(nid);
    }, 700);
  };

  return (
    <motion.div className="composer" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }}>
      <motion.div
        className="paper compose-paper"
        style={{ background: p.bg, color: p.ink, ['--line' as any]: p.line }}
        animate={sending ? { y: -40, scale: 0.6, rotate: -8, opacity: 0 } : { y: 0, scale: 1, rotate: 0, opacity: 1 }}
        transition={sending ? { duration: 0.6, ease: [0.5, 0, 0.75, 0] } : { type: 'spring', stiffness: 300, damping: 26 }}
      >
        <div className="paper-to">Dear {partnerName},</div>
        <textarea
          className="paper-input"
          autoFocus
          maxLength={4000}
          placeholder="Write something sweet..."
          value={text}
          onChange={(e) => setText(e.target.value)}
          style={{ color: p.ink }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) send();
          }}
        />
      </motion.div>
      <div className="compose-tools card">
        <div className="row">
          <span className="muted small">Paper</span>
          <div className="papers">
            {PAPERS.map((x) => (
              <motion.button
                key={x.id}
                className={`paper-pick ${paper === x.id ? 'on' : ''}`}
                style={{ background: x.bg, borderColor: paper === x.id ? 'var(--ink)' : x.line }}
                onClick={() => setPaper(x.id)}
                whileHover={{ y: -2 }}
                whileTap={{ scale: 0.9 }}
                title={x.label}
              />
            ))}
          </div>
          <div className="spacer" />
          <span className="faint small">{text.length}/4000</span>
        </div>
        <div className="row">
          <Toggle on={seal} onChange={setSeal} label="Seal for later" />
          <span className="small">
            <b>Seal it</b> <span className="muted">so it can only be opened later</span>
          </span>
        </div>
        <AnimatePresence>
          {seal && (
            <motion.div className="seal-opts" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}>
              <div className="row">
                <label className="field grow">
                  <span>Opens at</span>
                  <input className="input" type="datetime-local" value={openAt} onChange={(e) => setOpenAt(e.target.value)} />
                </label>
                <label className="field grow">
                  <span>Label on the envelope</span>
                  <input className="input" list="ld-hints" value={hint} onChange={(e) => setHint(e.target.value)} />
                  <datalist id="ld-hints">
                    {HINTS.map((h) => (
                      <option key={h} value={h} />
                    ))}
                  </datalist>
                </label>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
        <div className="row">
          <span className="faint small">Ctrl + Enter to send</span>
          <div className="spacer" />
          <button className="btn primary" disabled={!text.trim() || sending} onClick={send}>
            {seal ? 'Seal and send' : 'Send letter'}
          </button>
        </div>
      </div>
    </motion.div>
  );
}

function toLocalInput(d: Date) {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
