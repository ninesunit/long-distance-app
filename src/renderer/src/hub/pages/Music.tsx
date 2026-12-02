import { useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ld, bus, uid, useBus, useCollection, useIdentity, useRecord, usePrefs, fileToBlob, whose } from '../../lib/api';
import { play } from '../../lib/sfx';
import { AMBIENCES } from '../../lib/ambience';
import { Empty, Icon, PageHeader, Slider, Spinner, rise, stagger } from '../../ui/kit';
import { fmtDuration, ago } from '../../lib/time';
import type { HubPage, PlayerState, RoomState, Song } from '@shared/types';

function ytId(s: string): string | null {
  const m = /(?:youtu\.be\/|v=|embed\/|shorts\/|live\/)([A-Za-z0-9_-]{11})/.exec(s) ?? /^([A-Za-z0-9_-]{11})$/.exec(s.trim());
  return m ? m[1] : null;
}

export default function Music(_: { arg?: any; go: (p: HubPage, a?: any) => void }) {
  const id = useIdentity();
  const me = id?.deviceId ?? '';
  const { recs } = useCollection<Song>('songs');
  const player = useRecord<PlayerState>('couple', 'player');
  const room = useRecord<RoomState>('couple', 'room');
  const [ps, setPs] = useState({ time: 0, duration: 0, songId: null as string | null, playing: false });
  const [yt, setYt] = useState('');
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);
  const [seeking, setSeeking] = useState<number | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [prefs, setPrefs] = usePrefs();
  const songs = recs.slice().sort((a, b) => a.data.at - b.data.at);
  const cur = songs.find((s) => s.id === player?.data.songId);
  const r = room?.data ?? { ambience: null, ambVol: 0.6, lamp: 0, by: me };

  useBus((m) => {
    if (m.t === 'player-state') setPs(m);
  });

  const cmd = (c: 'play' | 'pause' | 'toggle' | 'next' | 'prev' | 'seek' | 'song', arg?: any) => bus({ t: 'player', cmd: c, arg });
  const setRoom = (p: Partial<RoomState>) => ld.put('couple', 'room', { ...r, ...p, by: me } satisfies RoomState);

  const addFiles = async (files: FileList | File[]) => {
    setBusy(true);
    for (const f of Array.from(files)) {
      if (!f.type.startsWith('audio/') && !/\.(mp3|m4a|ogg|wav|flac|aac)$/i.test(f.name)) continue;
      const ext = (f.name.split('.').pop() || 'mp3').toLowerCase();
      const blob = await fileToBlob(f, ext);
      await ld.put('songs', uid(), { title: f.name.replace(/\.[^.]+$/, ''), blob, by: me, at: Date.now() } satisfies Song);
    }
    setBusy(false);
    play('success');
  };

  const time = seeking ?? ps.time;
  const pct = ps.duration ? Math.min(100, (time / ps.duration) * 100) : 0;

  return (
    <motion.div variants={stagger} initial="hidden" animate="show">
      <PageHeader icon="music" title="Music" sub={id?.partnerId ? 'Press play and it plays on both computers at the same moment.' : 'Your music library, with cozy ambience on the side.'} />
      <div className="music-top">
        <motion.section className="card now-playing" variants={rise}>
          <div className={`record ${player?.data.playing ? 'spin' : ''}`}>
            <div className="record-label">
              <Icon name="heart" size={16} />
            </div>
          </div>
          <motion.div className={`tonearm ${player?.data.playing ? 'on' : ''}`} />
          <div className="np-info">
            <div className="card-kicker">{player?.data.playing ? 'Listening together' : cur ? 'Paused' : 'Nothing playing'}</div>
            <AnimatePresence mode="wait">
              <motion.h2 key={cur?.id ?? 'none'} className="np-title" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }}>
                {cur?.data.title ?? 'Pick a song below'}
              </motion.h2>
            </AnimatePresence>
            <div className="muted small">
              {cur ? `added by ${whose(cur.data.by) === 'me' ? 'you' : id?.partnerName ?? 'your partner'}` : 'Your library is shared between you'}
              {cur?.data.youtube ? ' from YouTube' : ''}
            </div>
            <div className="np-progress">
              <span>{fmtDuration(time)}</span>
              <div
                className="np-track"
                onPointerDown={(e) => {
                  const el = e.currentTarget;
                  const rect = el.getBoundingClientRect();
                  const at = (x: number) => Math.max(0, Math.min(1, (x - rect.left) / rect.width)) * ps.duration;
                  setSeeking(at(e.clientX));
                  el.setPointerCapture(e.pointerId);
                  const move = (ev: PointerEvent) => setSeeking(at(ev.clientX));
                  const up = (ev: PointerEvent) => {
                    cmd('seek', at(ev.clientX));
                    setSeeking(null);
                    el.removeEventListener('pointermove', move);
                    el.removeEventListener('pointerup', up);
                  };
                  el.addEventListener('pointermove', move);
                  el.addEventListener('pointerup', up);
                }}
              >
                <div className="np-fill" style={{ width: `${pct}%` }} />
                <div className="np-knob" style={{ left: `${pct}%` }} />
              </div>
              <span>{fmtDuration(ps.duration)}</span>
            </div>
            <div className="np-controls">
              <motion.button className={`btn ghost icon ${player?.data.shuffle ? 'shuffle-on' : ''}`} onClick={() => bus({ t: 'player', cmd: 'shuffle' })} whileTap={{ scale: 0.9 }} title="Shuffle">
                <svg viewBox="0 0 16 16" className="ctl"><path d="M2 4h3l6 8h3M2 12h3l2-2.6M9.5 6.6L11 4h3M12 2l2 2-2 2M12 10l2 2-2 2" /></svg>
              </motion.button>
              <motion.button className="btn icon" onClick={() => cmd('prev')} whileTap={{ scale: 0.9 }} title="Previous">
                <svg viewBox="0 0 16 16" className="ctl fill"><path d="M4 3h2v10H4zM14 3v10L7 8z" /></svg>
              </motion.button>
              <motion.button className="btn primary play-btn" onClick={() => cmd('toggle')} whileTap={{ scale: 0.9 }} title={player?.data.playing ? 'Pause' : 'Play'}>
                <AnimatePresence mode="wait" initial={false}>
                  <motion.svg key={player?.data.playing ? 'p' : 'l'} viewBox="0 0 16 16" className="ctl fill white" initial={{ scale: 0.5, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.5, opacity: 0 }}>
                    {player?.data.playing ? <path d="M4 3h3v10H4zM9 3h3v10H9z" /> : <path d="M5 3l8 5-8 5z" />}
                  </motion.svg>
                </AnimatePresence>
              </motion.button>
              <motion.button className="btn icon" onClick={() => cmd('next')} whileTap={{ scale: 0.9 }} title="Next">
                <svg viewBox="0 0 16 16" className="ctl fill"><path d="M10 3h2v10h-2zM2 3v10l7-5z" /></svg>
              </motion.button>
              <div className="np-vol" title="Music volume on this computer">
                <svg viewBox="0 0 16 16" className="ctl fill"><path d="M2 6h3l4-3v10l-4-3H2z" />{prefs.music > 0.02 && <path d="M11 5.5c1 .8 1 4.2 0 5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />}{prefs.music > 0.5 && <path d="M12.8 4c2 1.6 2 6.4 0 8" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />}</svg>
                <Slider value={prefs.music} onChange={(v) => setPrefs({ music: v })} />
              </div>
              <div className="eq-viz">
                {Array.from({ length: 5 }).map((_, i) => (
                  <i key={i} className={player?.data.playing ? 'on' : ''} style={{ animationDelay: `${-i * 0.17}s` }} />
                ))}
              </div>
            </div>
          </div>
        </motion.section>

        <motion.section className="card lamp-card" variants={rise}>
          <h3>Ambience</h3>
          <p className="muted small">{id?.partnerId ? 'Background sounds that play on both computers. Pick one to set the mood.' : 'Background sounds to set the mood.'}</p>
          <div className="amb-grid">
            {AMBIENCES.map((a) => (
              <motion.button
                key={a.id}
                className={`amb ${r.ambience === a.id ? 'on' : ''}`}
                onClick={() => setRoom({ ambience: r.ambience === a.id ? null : a.id })}
                whileHover={{ y: -2 }}
                whileTap={{ scale: 0.95 }}
              >
                <span className={`amb-viz ${a.id}`}>
                  <i />
                  <i />
                  <i />
                </span>
                {a.label}
              </motion.button>
            ))}
          </div>
          <div className="row">
            <span className="muted small">Ambience volume</span>
            <Slider value={r.ambVol} onChange={(v) => setRoom({ ambVol: v })} />
          </div>
        </motion.section>
      </div>

      <motion.section
        className={`card library ${drag ? 'drag' : ''}`}
        variants={rise}
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          if (e.dataTransfer.files.length) addFiles(e.dataTransfer.files);
        }}
      >
        <div className="row section-head">
          <h3>Our library</h3>
          <span className="muted small">{songs.length} songs. Drop audio files here.</span>
          <div className="spacer" />
          <input ref={fileRef} type="file" accept="audio/*" multiple hidden onChange={(e) => e.target.files && addFiles(e.target.files)} />
          <button className="btn sm" onClick={() => fileRef.current?.click()} disabled={busy}>
            {busy ? <Spinner size={14} /> : 'Add files'}
          </button>
        </div>
        <form
          className="row yt-add"
          onSubmit={(e) => {
            e.preventDefault();
            const v = ytId(yt);
            if (!v) {
              play('error');
              return;
            }
            ld.put('songs', uid(), { title: 'YouTube video', youtube: v, by: me, at: Date.now() } satisfies Song).then(() => {
              setYt('');
              play('success');
            });
          }}
        >
          <input className="input grow" placeholder="Paste a YouTube link to add it" value={yt} onChange={(e) => setYt(e.target.value)} />
          <button className="btn sm" disabled={!yt.trim()}>
            Add link
          </button>
        </form>
        {songs.length === 0 ? (
          <Empty icon="music" title="No songs yet" body="Add mp3 files or YouTube links. They copy to both computers, so they play even offline." />
        ) : (
          <div className="songs">
            <AnimatePresence initial={false}>
              {songs.map((s, i) => {
                const on = s.id === player?.data.songId;
                return (
                  <motion.div key={s.id} layout className={`song ${on ? 'on' : ''}`} initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, height: 0 }} transition={{ delay: Math.min(i, 12) * 0.02 }}>
                    <button className="song-main" onClick={() => cmd('song', s.id)}>
                      <span className="song-num">{on && player?.data.playing ? <span className="mini-eq"><i /><i /><i /></span> : i + 1}</span>
                      <span className="grow">
                        <EditableTitle song={s.id} title={s.data.title} />
                        <span className="faint small">
                          {s.data.youtube ? 'YouTube' : 'File'} · added {ago(s.data.at)} by {whose(s.data.by) === 'me' ? 'you' : id?.partnerName ?? 'partner'}
                        </span>
                      </span>
                    </button>
                    <button className="btn sm ghost icon" title="Remove" onClick={() => ld.del('songs', s.id)}>
                      <svg viewBox="0 0 10 10" className="ctl"><path d="M2 2l6 6M8 2l-6 6" /></svg>
                    </button>
                  </motion.div>
                );
              })}
            </AnimatePresence>
          </div>
        )}
      </motion.section>
    </motion.div>
  );
}

function EditableTitle({ song, title }: { song: string; title: string }) {
  const [edit, setEdit] = useState(false);
  const [v, setV] = useState(title);
  if (!edit)
    return (
      <b
        className="ellipsis"
        onDoubleClick={(e) => {
          e.stopPropagation();
          setV(title);
          setEdit(true);
        }}
        title="Double-click to rename"
      >
        {title}
      </b>
    );
  return (
    <input
      className="input sm"
      autoFocus
      value={v}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => {
        setEdit(false);
        if (v.trim() && v !== title) ld.patch('songs', song, { title: v.trim() });
      }}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
    />
  );
}
