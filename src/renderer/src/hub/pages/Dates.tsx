import { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ld, uid, useCollection, useIdentity, useNow, useRecord, whose } from '../../lib/api';
import { play } from '../../lib/sfx';
import { Empty, Icon, Modal, PageHeader, rise, stagger } from '../../ui/kit';
import { countdown, daysBetween, fmtDate, fmtTime } from '../../lib/time';
import type { CoupleInfo, DatePlan, HubPage } from '@shared/types';

const MILESTONES = [100, 200, 365, 500, 730, 1000, 1095, 1461, 1500, 1826, 2000, 2500, 3000];

export default function Dates(_: { arg?: any; go: (p: HubPage, a?: any) => void }) {
  const id = useIdentity();
  const me = id?.deviceId ?? '';
  const now = useNow(1000);
  const couple = useRecord<CoupleInfo>('couple', 'main');
  const { recs } = useCollection<DatePlan>('dates');
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState('');
  const [when, setWhen] = useState('');
  const [place, setPlace] = useState('');
  const [anniv, setAnniv] = useState('');
  const upcoming = useMemo(() => recs.filter((r) => r.data.at > now).sort((a, b) => a.data.at - b.data.at), [recs, now]);
  const past = useMemo(() => recs.filter((r) => r.data.at <= now).sort((a, b) => b.data.at - a.data.at), [recs, now]);
  const start = couple?.data.anniversary ? new Date(couple.data.anniversary + 'T00:00:00') : null;
  const days = start ? daysBetween(start, new Date(now)) : null;
  const nextMs = days !== null ? MILESTONES.find((m) => m > days) : undefined;

  return (
    <motion.div variants={stagger} initial="hidden" animate="show">
      <PageHeader icon="dates" title="Dates" sub="Countdowns to the next time you see each other. When one reaches zero, confetti goes off on both desktops.">
        <button className="btn primary" onClick={() => setAdding(true)}>
          Plan a date
        </button>
      </PageHeader>

      <motion.section className="card together-card" variants={rise}>
        {start && days !== null ? (
          <>
            <div className="together-num">
              <motion.b initial={{ scale: 0.5, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: 'spring', stiffness: 200, damping: 12 }}>
                {days.toLocaleString()}
              </motion.b>
              <span>days together</span>
            </div>
            <div className="grow">
              <div className="muted">since {fmtDate(start.getTime(), { year: 'numeric', month: 'long', day: 'numeric' })}</div>
              {nextMs && (
                <div className="ms">
                  <div className="ms-label">
                    Next milestone: <b>{nextMs} days</b> in {nextMs - days} days
                  </div>
                  <div className="ms-track">
                    <motion.i initial={{ width: 0 }} animate={{ width: `${(days / nextMs) * 100}%` }} transition={{ type: 'spring', stiffness: 60, damping: 16 }} />
                  </div>
                </div>
              )}
            </div>
            <button className="btn sm ghost" onClick={() => setAnniv(couple!.data.anniversary ?? '')}>
              Change
            </button>
          </>
        ) : (
          <div className="row grow">
            <Icon name="heart" size={34} />
            <div className="grow">
              <b>When did your story start?</b>
              <div className="muted small">Add your anniversary to count your days together.</div>
            </div>
            <button className="btn primary" onClick={() => setAnniv(new Date().toISOString().slice(0, 10))}>
              Add date
            </button>
          </div>
        )}
      </motion.section>

      <motion.section variants={rise}>
        <h3 className="section-title">Coming up</h3>
        {upcoming.length === 0 ? (
          <div className="card">
            <Empty icon="dates" title="Nothing planned" body="Plan your next date and you will both see a live countdown.">
              <button className="btn primary" onClick={() => setAdding(true)}>
                Plan a date
              </button>
            </Empty>
          </div>
        ) : (
          <div className="date-grid">
            <AnimatePresence>
              {upcoming.map((d, i) => {
                const c = countdown(d.data.at, now);
                return (
                  <motion.div key={d.id} layout className={`card date-card ${i === 0 ? 'next' : ''}`} initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, scale: 0.9 }}>
                    {i === 0 && <span className="chip rose">next up</span>}
                    <h3>{d.data.title}</h3>
                    <div className="muted small">
                      {fmtDate(d.data.at, { weekday: 'long', month: 'long', day: 'numeric' })} at {fmtTime(d.data.at)}
                      {d.data.place ? ` · ${d.data.place}` : ''}
                    </div>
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
                          <AnimatePresence mode="popLayout">
                            <motion.b key={v} initial={{ y: -10, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 10, opacity: 0 }}>
                              {String(v).padStart(2, '0')}
                            </motion.b>
                          </AnimatePresence>
                          <span>{l}</span>
                        </div>
                      ))}
                    </div>
                    <div className="row small">
                      <span className="faint">planned by {whose(d.data.by) === 'me' ? 'you' : id?.partnerName}</span>
                      <div className="spacer" />
                      <button className="btn sm ghost" onClick={() => ld.del('dates', d.id)}>
                        Remove
                      </button>
                    </div>
                  </motion.div>
                );
              })}
            </AnimatePresence>
          </div>
        )}
      </motion.section>

      {past.length > 0 && (
        <motion.section variants={rise}>
          <h3 className="section-title">Past dates</h3>
          <div className="past-dates">
            {past.map((d) => (
              <div key={d.id} className="past-date">
                <Icon name="heart" size={14} />
                <b>{d.data.title}</b>
                <span className="faint small">{fmtDate(d.data.at, { year: 'numeric', month: 'short', day: 'numeric' })}</span>
              </div>
            ))}
          </div>
        </motion.section>
      )}

      <Modal open={adding} onClose={() => setAdding(false)}>
        <h2>Plan a date</h2>
        <form
          className="col"
          onSubmit={(e) => {
            e.preventDefault();
            if (!title.trim() || !when) return;
            ld.put('dates', uid(), { title: title.trim(), at: new Date(when).getTime(), place: place.trim() || undefined, by: me, createdAt: Date.now() } satisfies DatePlan);
            play('success');
            setAdding(false);
            setTitle('');
            setWhen('');
            setPlace('');
          }}
        >
          <label className="field">
            <span>What</span>
            <input className="input" autoFocus placeholder="Dinner, movie night, a trip..." value={title} onChange={(e) => setTitle(e.target.value)} />
          </label>
          <label className="field">
            <span>When</span>
            <input className="input" type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
          </label>
          <label className="field">
            <span>Where (optional)</span>
            <input className="input" value={place} onChange={(e) => setPlace(e.target.value)} />
          </label>
          <div className="row">
            <div className="spacer" />
            <button type="button" className="btn ghost" onClick={() => setAdding(false)}>
              Cancel
            </button>
            <button className="btn primary" disabled={!title.trim() || !when}>
              Add date
            </button>
          </div>
        </form>
      </Modal>

      <Modal open={!!anniv} onClose={() => setAnniv('')} width={380}>
        <h2>Your anniversary</h2>
        <p className="muted">The day your story started.</p>
        <div className="col">
          <input className="input" type="date" value={anniv} onChange={(e) => setAnniv(e.target.value)} />
          <div className="row">
            <div className="spacer" />
            <button className="btn ghost" onClick={() => setAnniv('')}>
              Cancel
            </button>
            <button
              className="btn primary"
              onClick={() => {
                ld.patch('couple', 'main', { anniversary: anniv }, {});
                play('heart');
                setAnniv('');
              }}
            >
              Save
            </button>
          </div>
        </div>
      </Modal>
    </motion.div>
  );
}
