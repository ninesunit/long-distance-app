import { useEffect, useMemo, useState, lazy, Suspense } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ld, useCollection, useIdentity, useStatus, useRecord, usePrefs } from '../lib/api';
import { play, applyVolumes } from '../lib/sfx';
import { Icon } from '../ui/kit';
import { todayKey } from '../lib/time';
import type { Answer, HubPage, Note, Person } from '@shared/types';
import Onboarding from './Onboarding';
import ErrorBoundary from '../ui/ErrorBoundary';
import Home from './pages/Home';

const pages: Record<Exclude<HubPage, 'home'>, React.LazyExoticComponent<(p: { arg?: any; go: (p: HubPage, arg?: any) => void }) => JSX.Element>> = {
  cat: lazy(() => import('./pages/CatPage')),
  letters: lazy(() => import('./pages/Letters')),
  music: lazy(() => import('./pages/Music')),
  photos: lazy(() => import('./pages/Photos')),
  doodle: lazy(() => import('./pages/Doodle')),
  daily: lazy(() => import('./pages/Daily')),
  dates: lazy(() => import('./pages/Dates')),
  memories: lazy(() => import('./pages/Memories')),
  games: lazy(() => import('./pages/Games')),
  settings: lazy(() => import('./pages/Settings')),
};

const NAV: { id: HubPage; icon: string; label: string }[] = [
  { id: 'home', icon: 'home', label: 'Home' },
  { id: 'cat', icon: 'cat', label: 'Our cat' },
  { id: 'letters', icon: 'letter', label: 'Letters' },
  { id: 'music', icon: 'music', label: 'Music' },
  { id: 'photos', icon: 'camera', label: 'Photobooth' },
  { id: 'doodle', icon: 'doodle', label: 'Doodle' },
  { id: 'daily', icon: 'daily', label: 'Daily question' },
  { id: 'dates', icon: 'dates', label: 'Dates' },
  { id: 'memories', icon: 'memories', label: 'Memories' },
  { id: 'games', icon: 'games', label: 'Games' },
];

export default function HubApp() {
  const [page, setPage] = useState<HubPage>('home');
  const [arg, setArg] = useState<any>(null);
  const [onboarded, setOnboarded] = useState<boolean | null>(null);
  const id = useIdentity();
  const status = useStatus();
  const [prefs] = usePrefs();
  const [closing, setClosing] = useState(false);
  const { recs: notes } = useCollection<Note>('notes');
  const { recs: answers } = useCollection<Answer>('answers');
  const partner = useRecord<Person>('people', id?.partnerId ?? '_');

  useEffect(() => {
    ld.onboarded().then((v: boolean) => setOnboarded(v));
    const off1 = ld.onHubOpen(({ page, arg }: { page: HubPage; arg?: any }) => {
      setClosing(false);
      go(page, arg, true);
    });
    const off2 = ld.onHubShown(() => {
      setClosing(false);
      play('open');
    });
    const off3 = ld.onHubClosing(() => {
      setClosing(true);
      play('close');
    });
    const mq = matchMedia('(prefers-color-scheme: dark)');
    const theme = () => (document.documentElement.dataset.theme = mq.matches ? 'night' : 'day');
    theme();
    mq.addEventListener('change', theme);
    return () => {
      off1();
      off2();
      off3();
      mq.removeEventListener('change', theme);
    };
  }, []);

  useEffect(() => applyVolumes(), [prefs]);

  function go(p: HubPage, a?: any, silent = false) {
    setPage(p);
    setArg(a ?? null);
    if (!silent) play('page');
  }

  const me = id?.deviceId;
  const badges = useMemo(() => {
    const unread = notes.filter((n) => n.data.by !== me && !n.data.seenAt && n.data.deliveredAt !== null && (!n.data.openAt || n.data.openAt <= Date.now())).length;
    const daily = answers.some((a) => a.id === `${todayKey()}:${me}`) ? 0 : 1;
    return { letters: unread, daily } as Partial<Record<HubPage, number>>;
  }, [notes, answers, me]);

  // Solo: no partner yet. Pages that only make sense with two people step aside.
  const solo = !!id && !id.partnerId;
  const nav = solo ? NAV.filter((n) => n.id !== 'letters' && n.id !== 'daily') : NAV;

  const needsOnboarding = onboarded === false || (onboarded && id && !id.name);
  const connected = status?.link === 'connected';
  const Page = page === 'home' ? null : pages[page];

  return (
    <motion.div
      className="hub"
      initial={{ opacity: 0, scale: 0.97, y: 10 }}
      animate={closing ? { opacity: 0, scale: 0.97, y: 8 } : { opacity: 1, scale: 1, y: 0 }}
      transition={{ type: 'spring', stiffness: 360, damping: 30 }}
    >
      <div className="titlebar">
        <div className="titlebar-brand">
          <motion.span animate={{ scale: [1, 1.15, 1] }} transition={{ repeat: Infinity, duration: 1.6, repeatDelay: 2 }}>
            <Icon name="heart" size={18} />
          </motion.span>
          Long Distance
        </div>
        {id?.partnerId && (
          <motion.button className={`conn-pill ${connected ? 'on' : ''}`} onClick={() => go('settings')} layout>
            <span className={`dot ${connected ? 'on' : status?.link === 'connecting' ? 'wait' : ''}`} />
            {connected ? `Connected to ${id.partnerName ?? 'partner'}` : status?.link === 'connecting' ? `Waiting for ${id.partnerName ?? 'partner'}` : 'Offline'}
            {connected && status?.rtt ? <span className="faint">{status.rtt} ms</span> : null}
          </motion.button>
        )}
        <div className="spacer" />
        <button className="win-btn" onClick={() => ld.hub('minimize')} aria-label="Minimize">
          <svg viewBox="0 0 12 12"><rect x="2" y="6" width="8" height="2" /></svg>
        </button>
        <button className="win-btn close" onClick={() => ld.hub('hide')} aria-label="Close">
          <svg viewBox="0 0 12 12"><path d="M3 3l6 6M9 3l-6 6" /></svg>
        </button>
      </div>

      {onboarded === null ? null : needsOnboarding ? (
        <Onboarding
          onDone={() => {
            ld.setOnboarded();
            setOnboarded(true);
            go('home');
          }}
        />
      ) : (
        <div className="hub-body">
          <nav className="sidebar">
            {nav.map((n, i) => (
              <motion.button
                key={n.id}
                className={`nav-item ${page === n.id ? 'on' : ''}`}
                onClick={() => go(n.id)}
                initial={{ opacity: 0, x: -14 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: 0.03 * i, type: 'spring', stiffness: 400, damping: 30 }}
                whileHover={{ x: 3 }}
                whileTap={{ scale: 0.97 }}
              >
                {page === n.id && <motion.span layoutId="nav-pill" className="nav-pill" transition={{ type: 'spring', stiffness: 500, damping: 36 }} />}
                <span className="nav-icon">
                  <Icon name={n.icon} size={22} />
                </span>
                <span className="nav-label">{n.label}</span>
                <AnimatePresence>
                  {!!badges[n.id] && (
                    <motion.span className={`nav-badge ${n.id === 'daily' ? 'dot-only' : ''}`} initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0 }}>
                      {n.id === 'daily' ? '' : badges[n.id]}
                    </motion.span>
                  )}
                </AnimatePresence>
              </motion.button>
            ))}
            <div className="spacer" />
            {solo && (
              <motion.button className="nav-pair" onClick={() => go('settings', 'pair')} whileHover={{ y: -2 }} whileTap={{ scale: 0.97 }} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>
                <Icon name="heart" size={18} />
                <span>
                  <b>Pair with your person</b>
                  <span className="faint">Share the cat, letters and more</span>
                </span>
              </motion.button>
            )}
            <motion.button className={`nav-item ${page === 'settings' ? 'on' : ''}`} onClick={() => go('settings')} whileHover={{ x: 3 }}>
              {page === 'settings' && <motion.span layoutId="nav-pill" className="nav-pill" />}
              <span className="nav-icon">
                <Icon name="settings" size={22} />
              </span>
              <span className="nav-label">Settings</span>
            </motion.button>
            <div className="sidebar-me">
              <div className="avatar">{(id?.name || '?').slice(0, 1).toUpperCase()}</div>
              <div className="grow">
                <b>{id?.name || 'You'}</b>
                <div className="faint">{partner ? `with ${partner.data.name}` : id?.partnerId ? `with ${id.partnerName}` : 'not paired yet'}</div>
              </div>
            </div>
          </nav>
          <main className="content">
            {/* Enter-only transition: an exit animation that never finishes (for
                example when a page is opened from the dock mid-transition) used
                to leave the content area empty. */}
            <motion.div
              key={page}
              className="page"
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ type: 'spring', stiffness: 420, damping: 34 }}
            >
              <ErrorBoundary where={`page:${page}`} resetKey={page}>
                <Suspense fallback={<div className="page-loading" />}>
                  {Page ? <Page arg={arg} go={go} /> : <Home go={go} />}
                </Suspense>
              </ErrorBoundary>
            </motion.div>
          </main>
        </div>
      )}
    </motion.div>
  );
}
