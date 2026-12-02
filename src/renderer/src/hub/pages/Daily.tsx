import { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ld, useCollection, useIdentity } from '../../lib/api';
import { play } from '../../lib/sfx';
import { Icon, PageHeader, rise, stagger } from '../../ui/kit';
import { QUESTIONS, questionFor, questionIndex } from '../../lib/questions';
import { todayKey, fmtDate } from '../../lib/time';
import type { Answer, HubPage } from '@shared/types';

export default function Daily(_: { arg?: any; go: (p: HubPage, a?: any) => void }) {
  const id = useIdentity();
  const me = id?.deviceId ?? '';
  const partnerName = id?.partnerName ?? 'your partner';
  const { recs } = useCollection<Answer>('answers');
  const day = todayKey();
  const mine = recs.find((r) => r.id === `${day}:${me}`);
  const theirs = recs.find((r) => r.data.day === day && r.data.by !== me);
  const [text, setText] = useState('');
  const [editing, setEditing] = useState(false);
  const both = !!mine && !!theirs;

  const history = useMemo(() => {
    const byDay = new Map<string, { q: number; mine?: Answer; theirs?: Answer }>();
    for (const r of recs) {
      if (r.data.day === day) continue;
      const e = byDay.get(r.data.day) ?? { q: r.data.q };
      if (r.data.by === me) e.mine = r.data;
      else e.theirs = r.data;
      byDay.set(r.data.day, e);
    }
    return [...byDay.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1));
  }, [recs, me, day]);

  const save = () => {
    if (!text.trim()) return;
    ld.put('answers', `${day}:${me}`, { day, q: questionIndex(), text: text.trim(), by: me, at: Date.now() } satisfies Answer);
    setEditing(false);
    play(theirs ? 'success' : 'send');
  };

  return (
    <motion.div variants={stagger} initial="hidden" animate="show">
      <PageHeader icon="daily" title="Daily question" sub="A new question every day. Answers stay hidden until you have both replied." />
      <motion.section className="card question-card" variants={rise}>
        <div className="card-kicker">{fmtDate(Date.now(), { weekday: 'long', month: 'long', day: 'numeric' })}</div>
        <h2 className="question">{questionFor()}</h2>
        <div className="answers">
          <div className="answer mine">
            <div className="answer-who">You</div>
            {mine && !editing ? (
              <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
                <p>{mine.data.text}</p>
                <button
                  className="btn sm ghost"
                  onClick={() => {
                    setText(mine.data.text);
                    setEditing(true);
                  }}
                >
                  Edit
                </button>
              </motion.div>
            ) : (
              <>
                <textarea className="input" rows={4} placeholder="Your answer..." value={text} onChange={(e) => setText(e.target.value)} />
                <button className="btn primary" disabled={!text.trim()} onClick={save}>
                  {theirs ? 'Answer and reveal' : 'Save answer'}
                </button>
              </>
            )}
          </div>
          <div className="answer theirs">
            <div className="answer-who">{partnerName}</div>
            <AnimatePresence mode="wait">
              {both ? (
                <motion.div key="reveal" initial={{ rotateY: 90, opacity: 0 }} animate={{ rotateY: 0, opacity: 1 }} transition={{ type: 'spring', stiffness: 200, damping: 18 }}>
                  <p>{theirs!.data.text}</p>
                </motion.div>
              ) : (
                <motion.div key="hidden" className="answer-locked" exit={{ rotateY: -90, opacity: 0 }}>
                  <motion.div animate={{ rotate: [0, -6, 6, 0] }} transition={{ repeat: Infinity, duration: 2.6 }}>
                    <Icon name={theirs ? 'letter' : 'daily'} size={38} />
                  </motion.div>
                  <b>{theirs ? `${partnerName} answered` : `${partnerName} hasn't answered yet`}</b>
                  <span className="muted small">{theirs ? 'Answer to reveal it.' : 'You will both see each other’s answer once you have both replied.'}</span>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </motion.section>

      {history.length > 0 && (
        <motion.section className="card" variants={rise}>
          <h3 className="section-title">Past questions</h3>
          <div className="history">
            {history.map(([d, e]) => (
              <details key={d} className="hist-item">
                <summary>
                  <span className="faint small">{fmtDate(new Date(d + 'T12:00:00').getTime())}</span>
                  <b>{QUESTIONS[e.q] ?? 'Question'}</b>
                </summary>
                <div className="hist-answers">
                  <div>
                    <span className="answer-who">You</span>
                    <p>{e.mine?.text ?? <i className="faint">no answer</i>}</p>
                  </div>
                  <div>
                    <span className="answer-who">{partnerName}</span>
                    <p>{e.mine ? e.theirs?.text ?? <i className="faint">no answer</i> : <i className="faint">answer that day to see this</i>}</p>
                  </div>
                </div>
              </details>
            ))}
          </div>
        </motion.section>
      )}
    </motion.div>
  );
}
