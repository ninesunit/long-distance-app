import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { OverlayEngine, type ScreenInfo } from './engine/overlay';
import {
  ld,
  bus,
  useBus,
  useCollection,
  useIdentity,
  useLive,
  usePrefs,
  useRecord,
  useStatus,
  blobUrl,
  getCached,
  getIdentity,
} from '../lib/api';
import { play, applyVolumes } from '../lib/sfx';
import { iconPath } from '../lib/sprites';
import type { CatHome, GameRec, Note, PetData, Photo, PlayerState, Rec, Toy, LiveMsg } from '@shared/types';

interface ToastItem {
  id: number;
  title: string;
  body?: string;
  icon?: string;
  page?: string;
  arg?: any;
}

interface Polaroid {
  id: string;
  url: string;
  x: number;
  rot: number;
  by: string;
}

interface Arrival {
  id: string;
  from: string;
}

let toastSeq = 1;

export default function OverlayApp() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engine = useRef<OverlayEngine | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [polaroids, setPolaroids] = useState<Polaroid[]>([]);
  const [arrival, setArrival] = useState<Arrival | null>(null);
  const [hover, setHover] = useState<{ x: number; y: number; name: string } | null>(null);
  const [laserOn, setLaserOn] = useState(false);
  const [partnerHold, setPartnerHold] = useState(false);
  const [myHold, setMyHold] = useState(false);
  const [levelUp, setLevelUp] = useState<number | null>(null);
  const [goodnight, setGoodnight] = useState<string | null>(null);
  const id = useIdentity();
  const status = useStatus();
  const [prefs] = usePrefs();
  const pet = useRecord<PetData>('pet', 'main');
  const { recs: toys } = useCollection<Toy>('toys');
  const player = useRecord<PlayerState>('couple', 'player');
  const catHome = useRecord<CatHome>('couple', 'cat');
  const laserRef = useRef(false);
  const interactive = useRef(false);
  const partnerName = id?.partnerName || 'Your partner';

  const toast = (t: Omit<ToastItem, 'id'>) => {
    const item = { ...t, id: toastSeq++ };
    setToasts((l) => [...l.slice(-3), item]);
    setTimeout(() => setToasts((l) => l.filter((x) => x.id !== item.id)), 6500);
  };

  // ---- engine lifecycle -------------------------------------------------------
  useEffect(() => {
    const e = new OverlayEngine(canvasRef.current!, {
      toast: (t) => toast(t),
      catHover: setHover,
      levelUp: (lvl) => {
        setLevelUp(lvl);
        play('levelUp');
        e.fx.emit('confetti', e.catScreen.x, e.catScreen.top, 60, { spread: 3 });
        setTimeout(() => setLevelUp(null), 4200);
      },
      catTravel: (ev, secs) => {
        const name = getIdentity()?.partnerName || 'your partner';
        const cat = getCached<PetData>('pet', 'main')?.data.name || 'The cat';
        if (ev === 'left') toast({ title: `${cat} went to see ${name}`, body: 'Call it back from the dock any time.', icon: 'cat' });
        if (ev === 'refused') {
          play('toggleOff');
          toast({ title: `${cat} is dizzy from all the running`, body: `Too much back and forth. Try again in ${secs ?? 30} seconds.`, icon: 'cat' });
        }
        if (ev === 'busy') toast({ title: `${cat} needs a breather`, body: 'It has been called back and forth too often.', icon: 'cat' });
      },
    });
    engine.current = e;
    (window as any).__ldEngine = e; // for tests and debugging
    ld.screen().then((s: ScreenInfo) => e.setScreen(s));
    const offScreen = ld.onScreen((s: ScreenInfo) => e.setScreen(s));
    // Main streams the cursor while the laser is on; once the overlay gets its own
    // mouse events (laser mode captures the mouse) those win, as they have no lag.
    let ownMoveAt = 0;
    (e as any).__ownMove = () => (ownMoveAt = performance.now());
    const offLaser = ld.onLaserCursor((p: { x: number; y: number }) => {
      if (performance.now() - ownMoveAt > 250) e.laserCursor(p);
    });
    ld.desk().then((d: any) => d && e.setDesk(d));
    const offDesk = ld.onDesk((d: any) => e.setDesk(d));
    // Greet only real arrivals: a connection that blips for a few seconds is not news.
    let downAt = 0;
    let greetTimer: number | null = null;
    const offPartner = ld.onPartner((on: boolean) => {
      if (!on) {
        downAt = Date.now();
        setPartnerHold(false);
        return;
      }
      const wasAwayLong = !downAt || Date.now() - downAt > 20_000;
      if (!wasAwayLong) return;
      if (greetTimer) clearTimeout(greetTimer);
      greetTimer = window.setTimeout(() => {
        e.partnerCame();
        play('wake');
        const name = getIdentity()?.partnerName || 'Your partner';
        toast({ title: `${name} is here`, body: 'You are connected again.', icon: 'heart' });
      }, 600);
    });
    return () => {
      offScreen();
      offLaser();
      offDesk();
      offPartner();
      if (greetTimer) clearTimeout(greetTimer);
      e.destroy();
    };
  }, []);

  // ---- data -> engine -------------------------------------------------------------
  useEffect(() => {
    const e = engine.current;
    if (!e || !id) return;
    e.me = id.deviceId;
    e.partnerId = id.partnerId;
  }, [id]);
  useEffect(() => {
    if (engine.current) engine.current.connected = status?.link === 'connected';
  }, [status?.link]);
  useEffect(() => {
    if (engine.current) engine.current.catSize = prefs.catSize;
    applyVolumes();
  }, [prefs]);
  useEffect(() => engine.current?.setPet(pet), [pet]);
  useEffect(() => engine.current?.setCatHome(catHome), [catHome]);
  useEffect(() => engine.current?.setToys(toys), [toys]);
  useEffect(() => {
    if (engine.current) engine.current.musicOn = !!player?.data.playing;
  }, [player?.data.playing]);
  useEffect(() => {
    if (engine.current) engine.current.climb = prefs.climbWindows !== false;
  }, [prefs.climbWindows]);

  // The solo cat needs a pet record even before pairing.
  useEffect(() => {
    const t = setTimeout(() => {
      if (!getCached('pet', 'main') && engine.current?.authority) {
        ld.get('pet', 'main').then((r: any) => {
          if (!r)
            ld.put('pet', 'main', {
              name: 'Mochi',
              accessory: null,
              xp: 0,
              born: Date.now(),
              needs: { fullness: 90, thirst: 90, energy: 90, happiness: 90, at: Date.now() },
            });
        });
      }
    }, 4000);
    return () => clearTimeout(t);
  }, []);

  // ---- live ------------------------------------------------------------------------
  useLive((m: LiveMsg) => {
    const e = engine.current;
    if (!e) return;
    e.onLive(m);
    if (m.t === 'tap') {
      const map = {
        think: { title: `${partnerName} is thinking of you`, sfx: 'think' },
        kiss: { title: `${partnerName} sent you a kiss`, sfx: 'kiss' },
        hug: { title: `${partnerName} is hugging you`, sfx: 'hug' },
        boop: { title: `${partnerName} booped you`, sfx: 'boop' },
      } as const;
      const x = map[m.kind];
      play(x.sfx);
      toast({ title: x.title, icon: m.kind === 'boop' ? 'paw' : m.kind === 'hug' ? 'hug' : 'heart' });
    }
    if (m.t === 'goodnight') {
      play('goodnight');
      setGoodnight(partnerName);
      setTimeout(() => setGoodnight(null), 6500);
    }
    if (m.t === 'hold') setPartnerHold(m.on);
    if (m.t === 'polaroid') showPolaroid(m.photoId, m.by);
  });

  useBus((m) => {
    const e = engine.current;
    if (!e) return;
    if (m.t === 'laser-local') {
      setLaserOn(m.on);
      laserRef.current = m.on;
      e.setLocalLaser(m.on);
      // laser mode: the overlay takes the mouse so the dot can replace the cursor
      bus({ t: 'overlay-interactive', on: m.on });
      interactive.current = m.on;
      document.body.style.cursor = m.on ? 'none' : '';
      play(m.on ? 'laser' : 'toggleOff');
    }
    if (m.t === 'cat-call-local') e.callCat();
    if (m.t === 'tap-local') e.applyTap(m.kind);
    if (m.t === 'hold-local') {
      e.myHold = m.on;
      setMyHold(m.on);
    }
    if (m.t === 'show-polaroid') showPolaroid(m.photoId, getIdentity()?.deviceId ?? '');
    if (m.t === 'spawn-toy') spawnToy(m.kind);
    if (m.t === 'update-ready')
      toast({ title: `Long Distance ${m.version} is ready`, body: 'It installs by itself next time you step away. Your pairing stays as it is.', icon: 'star', page: 'settings' });
  });

  useEffect(() => {
    if (engine.current) engine.current.partnerHold = partnerHold;
  }, [partnerHold]);

  // ---- store events: new letters, photos, answers from the partner ------------------
  useEffect(() => {
    return ld.onChange((rec: Rec) => {
      const me = getIdentity()?.deviceId;
      if (!me || rec.deleted || rec.origin === me) return;
      const fresh = (at: number | undefined) => !!at && Date.now() - at < 120_000;
      const name = getIdentity()?.partnerName || 'Your partner';
      if (rec.col === 'notes') {
        const n = rec.data as Note;
        if (n.by !== me && fresh(n.at) && !n.seenAt) {
          const locked = n.openAt && n.openAt > Date.now();
          setArrival({ id: rec.id, from: name });
          play('letter');
          toast({
            title: locked ? `${name} sealed a letter for later` : `A letter from ${name}`,
            body: locked ? n.openHint || 'It unlocks soon.' : n.text.slice(0, 80),
            icon: 'letter',
            page: 'letters',
            arg: rec.id,
          });
          setTimeout(() => setArrival((a) => (a?.id === rec.id ? null : a)), 14000);
        }
      }
      if (rec.col === 'photos' && fresh((rec.data as Photo).at)) {
        toast({ title: `${name} added a photo`, icon: 'camera', page: 'photos' });
        play('notify');
      }
      if (rec.col === 'answers' && fresh(rec.data.at)) {
        toast({ title: `${name} answered today's question`, icon: 'daily', page: 'daily' });
        play('notify');
      }
      if (rec.col === 'dates' && fresh(rec.data.createdAt)) {
        toast({ title: `${name} planned a date`, body: rec.data.title, icon: 'dates', page: 'dates' });
        play('notify');
      }
      if (rec.col === 'doodles' && fresh(rec.data.at)) {
        toast({ title: `${name} saved a doodle`, icon: 'doodle', page: 'doodle' });
      }
      if (rec.col === 'couple' && rec.id === 'game' && fresh(rec.data.at)) {
        const g = rec.data as GameRec;
        const mine = g.p1 === me ? 1 : g.p2 === me ? 2 : 0;
        const label = g.game === 'c4' ? 'Four in a row' : 'Tic-tac-toe';
        if (mine && g.n === 0) {
          toast({ title: `${name} wants to play ${label}`, body: 'Click to join the game.', icon: 'games', page: 'games' });
          play('notify');
        } else if (mine && g.winner) {
          toast({ title: g.winner === 3 ? `${label}: it's a draw` : g.winner === mine ? `You won ${label}` : `${name} won ${label}`, icon: 'games', page: 'games' });
        } else if (mine && g.turn === mine) {
          toast({ title: `Your move in ${label}`, body: `${name} just played.`, icon: 'games', page: 'games' });
          play('notify');
        }
      }
    });
  }, []);

  function showPolaroid(photoId: string, by: string) {
    const rec = getCached<Photo>('photos', photoId);
    const go = (p: Photo) => {
      const e = engine.current;
      const x = e ? Math.min(window.innerWidth - 220, Math.max(20, e.catScreen.x + (Math.random() - 0.5) * 500)) : 200;
      const item: Polaroid = { id: photoId + Date.now(), url: blobUrl(p.blob), x, rot: (Math.random() - 0.5) * 16, by };
      setPolaroids((l) => [...l.slice(-2), item]);
      play('whoosh');
      setTimeout(() => setPolaroids((l) => l.filter((q) => q.id !== item.id)), 8000);
    };
    if (rec) go(rec.data);
    else ld.get('photos', photoId).then((r: Rec<Photo> | null) => r && go(r.data));
  }

  function spawnToy(kind: string) {
    const e = engine.current;
    const me = getIdentity()?.deviceId ?? 'me';
    const cx = e ? e.catScreen.x / window.innerWidth : 0.5;
    let x = cx + (Math.random() < 0.5 ? -1 : 1) * (0.08 + Math.random() * 0.15);
    if (x < 0.05 || x > 0.95) x = cx - (x - cx);
    ld.put('toys', Date.now().toString(36) + Math.random().toString(36).slice(2, 6), {
      kind: kind as Toy['kind'],
      x: Math.min(0.95, Math.max(0.05, x)),
      y: 0,
      permanent: false,
      by: me,
      at: Date.now(),
    } satisfies Toy);
  }

  // ---- pointer passthrough ---------------------------------------------------------------
  useEffect(() => {
    const setInteractive = (on: boolean) => {
      if (interactive.current === on) return;
      interactive.current = on;
      bus({ t: 'overlay-interactive', on });
    };
    const overDom = (x: number, y: number) => {
      const el = document.elementFromPoint(x, y) as HTMLElement | null;
      return !!el?.closest('[data-hit]');
    };
    const move = (ev: MouseEvent) => {
      const e = engine.current;
      if (!e) return;
      if (laserRef.current) {
        (e as any).__ownMove?.();
        e.laserCursor({ x: ev.clientX, y: ev.clientY });
        e.pointerMove(ev.clientX, ev.clientY);
        document.body.style.cursor = 'none';
        return;
      }
      const hit = e.pointerMove(ev.clientX, ev.clientY) || overDom(ev.clientX, ev.clientY);
      setInteractive(hit);
      document.body.style.cursor = hit && !overDom(ev.clientX, ev.clientY) ? 'grab' : '';
    };
    const down = (ev: MouseEvent) => {
      if (laserRef.current) {
        // right-click ends laser mode; a left click makes the dot flash
        if (ev.button === 2) ld.setLaser(false);
        else engine.current?.laserFlash();
        return;
      }
      if (overDom(ev.clientX, ev.clientY)) return;
      engine.current?.pointerDown(ev.clientX, ev.clientY, ev.button);
      document.body.style.cursor = 'grabbing';
    };
    const up = (ev: MouseEvent) => {
      if (laserRef.current) return;
      engine.current?.pointerUp(ev.clientX, ev.clientY);
      document.body.style.cursor = '';
    };
    const ctx = (ev: MouseEvent) => ev.preventDefault();
    window.addEventListener('mousemove', move);
    window.addEventListener('mousedown', down);
    window.addEventListener('mouseup', up);
    window.addEventListener('contextmenu', ctx);
    return () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mousedown', down);
      window.removeEventListener('mouseup', up);
      window.removeEventListener('contextmenu', ctx);
    };
  }, []);

  const open = (page?: string, arg?: any) => page && bus({ t: 'open', page: page as any, arg });

  return (
    <div className="ov">
      <canvas ref={canvasRef} className="ov-canvas" />

      <AnimatePresence>
        {hover && (
          <motion.div
            className="ov-nametag"
            style={{ left: hover.x, top: hover.y - 40 }}
            initial={{ opacity: 0, y: 8, scale: 0.9 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, scale: 0.92 }}
            transition={{ type: 'spring', stiffness: 500, damping: 30 }}
          >
            {hover.name}
            <span>click to pet, drag to carry</span>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="ov-toasts">
        <AnimatePresence initial={false}>
          {toasts.map((t) => (
            <motion.div
              key={t.id}
              layout
              data-hit
              className="ov-toast"
              onClick={() => {
                open(t.page, t.arg);
                setToasts((l) => l.filter((x) => x.id !== t.id));
              }}
              initial={{ opacity: 0, x: 80, scale: 0.9 }}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              exit={{ opacity: 0, x: 60, scale: 0.92, transition: { duration: 0.2 } }}
              transition={{ type: 'spring', stiffness: 420, damping: 30 }}
            >
              {t.icon && (
                <motion.img
                  className="px ov-toast-icon"
                  src={iconPath(t.icon)}
                  initial={{ rotate: -20, scale: 0.4 }}
                  animate={{ rotate: 0, scale: 1 }}
                  transition={{ type: 'spring', stiffness: 400, damping: 12, delay: 0.1 }}
                />
              )}
              <div className="grow">
                <div className="ov-toast-title">{t.title}</div>
                {t.body && <div className="ov-toast-body">{t.body}</div>}
              </div>
              <motion.div className="ov-toast-timer" initial={{ scaleX: 1 }} animate={{ scaleX: 0 }} transition={{ duration: 6.5, ease: 'linear' }} />
            </motion.div>
          ))}
        </AnimatePresence>
      </div>

      <AnimatePresence>
        {arrival && engine.current && (
          <motion.div
            key={arrival.id}
            data-hit
            className="ov-envelope"
            onClick={() => {
              open('letters', arrival.id);
              setArrival(null);
            }}
            initial={{ left: window.innerWidth + 60, top: window.innerHeight * 0.25, rotate: 30, scale: 0.6 }}
            animate={{
              left: engine.current.catScreen.x - 36,
              top: engine.current.catScreen.top - 92,
              rotate: [30, -12, 6, 0],
              scale: 1,
            }}
            exit={{ opacity: 0, scale: 0.4, y: -30 }}
            transition={{ duration: 1.4, ease: [0.22, 1, 0.36, 1] }}
          >
            <motion.img
              className="px"
              src={iconPath('letter')}
              animate={{ y: [0, -6, 0] }}
              transition={{ repeat: Infinity, duration: 1.6, ease: 'easeInOut', delay: 1.4 }}
            />
            <span>Open</span>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {polaroids.map((p) => (
          <motion.div
            key={p.id}
            data-hit
            className="ov-polaroid"
            style={{ left: p.x }}
            onClick={() => {
              setPolaroids((l) => l.filter((q) => q.id !== p.id));
              open('photos');
            }}
            initial={{ top: -320, rotate: p.rot - 30, opacity: 0 }}
            animate={{ top: window.innerHeight - 330, rotate: p.rot, opacity: 1 }}
            exit={{ opacity: 0, y: -40, scale: 0.85, rotate: p.rot + 12, transition: { duration: 0.45, ease: 'easeIn' } }}
            transition={{ type: 'spring', stiffness: 70, damping: 12 }}
            whileHover={{ scale: 1.06, rotate: 0 }}
          >
            <img src={p.url} />
            <div>{p.by === getIdentity()?.deviceId ? 'sent with love' : `from ${partnerName}`}</div>
          </motion.div>
        ))}
      </AnimatePresence>

      <AnimatePresence>
        {(partnerHold || myHold) && !(partnerHold && myHold) && (
          <motion.div
            className="ov-banner"
            initial={{ opacity: 0, y: 30 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 20 }}
            transition={{ type: 'spring', stiffness: 300, damping: 26 }}
          >
            <motion.img className="px" src={iconPath('hug')} animate={{ scale: [1, 1.15, 1] }} transition={{ repeat: Infinity, duration: 1.2 }} />
            {partnerHold ? `${partnerName} is holding your hand. Hold the heart in your dock.` : `Holding hands... waiting for ${partnerName}`}
          </motion.div>
        )}
        {partnerHold && myHold && (
          <motion.div
            className="ov-banner together"
            initial={{ opacity: 0, scale: 0.8 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.9 }}
            transition={{ type: 'spring', stiffness: 300, damping: 18 }}
          >
            <motion.img className="px" src={iconPath('heart')} animate={{ scale: [1, 1.25, 1] }} transition={{ repeat: Infinity, duration: 0.9 }} />
            Holding hands with {partnerName}
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {laserOn && (
          <motion.div className="ov-laser-hint" initial={{ opacity: 0, y: -20 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -20 }}>
            <span className="laser-dot" /> Laser on. {status?.link === 'connected' ? `Your dot shows on ${partnerName}'s screen too.` : 'Your cursor is the dot.'} Right-click or press{' '}
            <kbd>{prefs.laserHotkey.replace('CommandOrControl', 'Ctrl')}</kbd> to stop.
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {levelUp && (
          <motion.div
            className="ov-levelup"
            initial={{ opacity: 0, scale: 0.5, y: 40 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.8, y: -30 }}
            transition={{ type: 'spring', stiffness: 260, damping: 14 }}
          >
            <img className="px" src={iconPath('star')} />
            <div>
              <b>Level {levelUp}</b>
              <span>{pet?.data.name ?? 'Your cat'} grew up a little. New outfits unlocked.</span>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {goodnight && (
          <motion.div className="ov-goodnight" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 1.2 }}>
            <motion.img
              className="px"
              src={iconPath('moon')}
              initial={{ y: -40, rotate: -20 }}
              animate={{ y: 0, rotate: 0 }}
              transition={{ type: 'spring', stiffness: 80, damping: 10 }}
            />
            <div>Goodnight from {goodnight}</div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
