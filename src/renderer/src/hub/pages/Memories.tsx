import { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { ld, uid, useCollection, useIdentity, blobUrl, whose } from '../../lib/api';
import { play } from '../../lib/sfx';
import { Empty, Icon, Modal, PageHeader } from '../../ui/kit';
import { fmtDate } from '../../lib/time';
import type { DatePlan, Doodle, HubPage, Milestone, Note, Photo } from '@shared/types';

type Item =
  | { kind: 'photo'; at: number; id: string; blob: string; by: string }
  | { kind: 'letter'; at: number; id: string; text: string; by: string }
  | { kind: 'date'; at: number; id: string; title: string }
  | { kind: 'doodle'; at: number; id: string; blob: string; by: string }
  | { kind: 'milestone'; at: number; id: string; title: string; by: string };

export default function Memories({ go }: { arg?: any; go: (p: HubPage, a?: any) => void }) {
  const id = useIdentity();
  const me = id?.deviceId ?? '';
  const photos = useCollection<Photo>('photos').recs;
  const notes = useCollection<Note>('notes').recs;
  const dates = useCollection<DatePlan>('dates').recs;
  const doodles = useCollection<Doodle>('doodles').recs;
  const ms = useCollection<Milestone>('milestones').recs;
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState('');
  const [when, setWhen] = useState(new Date().toISOString().slice(0, 10));
  const now = Date.now();

  const months = useMemo(() => {
    const items: Item[] = [
      ...photos.map((p) => ({ kind: 'photo' as const, at: p.data.at, id: p.id, blob: p.data.blob, by: p.data.by })),
      ...notes.filter((n) => !n.data.openAt || n.data.openAt <= now).map((n) => ({ kind: 'letter' as const, at: n.data.at, id: n.id, text: n.data.text, by: n.data.by })),
      ...dates.filter((d) => d.data.at <= now).map((d) => ({ kind: 'date' as const, at: d.data.at, id: d.id, title: d.data.title })),
      ...doodles.map((d) => ({ kind: 'doodle' as const, at: d.data.at, id: d.id, blob: d.data.blob, by: d.data.by })),
      ...ms.map((m) => ({ kind: 'milestone' as const, at: m.data.at, id: m.id, title: m.data.title, by: m.data.by })),
    ].sort((a, b) => b.at - a.at);
    const groups = new Map<string, Item[]>();
    for (const it of items) {
      const k = new Date(it.at).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k)!.push(it);
    }
    return [...groups.entries()];
  }, [photos, notes, dates, doodles, ms]);

  return (
    <div>
      <PageHeader icon="memories" title="Memories" sub="Everything you have shared, in one timeline.">
        <button className="btn primary" onClick={() => setAdding(true)}>
          Add a milestone
        </button>
      </PageHeader>
      {months.length === 0 ? (
        <div className="card">
          <Empty icon="memories" title="Your story starts here" body="Photos, letters, doodles and dates will collect here over time." />
        </div>
      ) : (
        <div className="timeline">
          {months.map(([month, items], gi) => (
            <motion.section key={month} className="tl-month" initial={{ opacity: 0, y: 20 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, margin: '-40px' }} transition={{ delay: Math.min(gi, 3) * 0.05 }}>
              <div className="tl-month-label">
                <span>{month}</span>
              </div>
              <div className="tl-items">
                {items.map((it, i) => (
                  <motion.div
                    key={it.kind + it.id}
                    className={`tl-item ${it.kind}`}
                    initial={{ opacity: 0, x: i % 2 ? 20 : -20 }}
                    whileInView={{ opacity: 1, x: 0 }}
                    viewport={{ once: true }}
                    whileHover={{ y: -3 }}
                    onClick={() => (it.kind === 'photo' ? go('photos') : it.kind === 'letter' ? go('letters', it.id) : it.kind === 'doodle' ? go('doodle') : null)}
                  >
                    <span className="tl-dot">
                      <Icon name={{ photo: 'camera', letter: 'letter', date: 'dates', doodle: 'doodle', milestone: 'star' }[it.kind]} size={16} />
                    </span>
                    <div className="tl-body">
                      <div className="faint small">
                        {fmtDate(it.at)}
                        {'by' in it ? ` · ${whose(it.by) === 'me' ? 'you' : id?.partnerName ?? 'partner'}` : ''}
                      </div>
                      {it.kind === 'photo' && <img src={blobUrl(it.blob)} className="tl-photo" loading="lazy" />}
                      {it.kind === 'doodle' && <img src={blobUrl(it.blob)} className="tl-photo doodle" loading="lazy" />}
                      {it.kind === 'letter' && <p className="tl-letter">{it.text}</p>}
                      {it.kind === 'date' && <b>{it.title}</b>}
                      {it.kind === 'milestone' && (
                        <div className="row">
                          <b className="tl-ms">{it.title}</b>
                          <div className="spacer" />
                          <button
                            className="btn sm ghost"
                            onClick={(e) => {
                              e.stopPropagation();
                              ld.del('milestones', it.id);
                            }}
                          >
                            Remove
                          </button>
                        </div>
                      )}
                    </div>
                  </motion.div>
                ))}
              </div>
            </motion.section>
          ))}
        </div>
      )}
      <Modal open={adding} onClose={() => setAdding(false)}>
        <h2>Add a milestone</h2>
        <p className="muted">First date, first trip, the day you said it. Anything worth remembering.</p>
        <form
          className="col"
          onSubmit={(e) => {
            e.preventDefault();
            if (!title.trim()) return;
            ld.put('milestones', uid(), { title: title.trim(), at: new Date(when + 'T12:00:00').getTime(), by: me, kind: 'custom' } satisfies Milestone);
            play('success');
            setAdding(false);
            setTitle('');
          }}
        >
          <input className="input" autoFocus placeholder="Our first trip together" value={title} onChange={(e) => setTitle(e.target.value)} />
          <input className="input" type="date" value={when} onChange={(e) => setWhen(e.target.value)} />
          <div className="row">
            <div className="spacer" />
            <button type="button" className="btn ghost" onClick={() => setAdding(false)}>
              Cancel
            </button>
            <button className="btn primary" disabled={!title.trim()}>
              Add
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
