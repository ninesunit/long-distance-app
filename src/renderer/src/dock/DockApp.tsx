import { FILE, trinketUrl } from '../lib/trinkets';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useMotionValue, useSpring, useTransform, type MotionValue } from 'framer-motion';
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
  useNow,
  sendLive,
  getIdentity,
} from '../lib/api';
import { FLAGS, flagLabel } from '../lib/couple';
import { play, applyVolumes } from '../lib/sfx';
import { setAmbience, type AmbienceId } from '../lib/ambience';
import { iconPath } from '../lib/sprites';
import { Player } from './player';
import { Walkie } from './walkie';
import DockPop, { POP_KINDS, type PopKind } from './DockPop';
import { todayKey } from '../lib/time';
import type { Answer, CatHome, FlagId, FocusRec, Gift, HubPage, Note, PetData, Person, PlayerState, RoomState } from '@shared/types';

const NAV: { id: HubPage; icon: string; label: string }[] = [
  { id: 'cat', icon: 'cat', label: 'Cat' },
  { id: 'letters', icon: 'letter', label: 'Letters' },
  { id: 'music', icon: 'music', label: 'Music' },
  { id: 'photos', icon: 'camera', label: 'Photobooth' },
  { id: 'doodle', icon: 'doodle', label: 'Doodle together' },
  { id: 'daily', icon: 'daily', label: 'Daily question' },
  { id: 'games', icon: 'games', label: 'Games' },
];

const HOLD_MS = 450;
const ACT_LABEL = { gaming: 'Gaming', watching: 'Watching', call: 'In a call' } as const;

export default function DockApp() {
  const id = useIdentity();
  const status = useStatus();
  const [prefs] = usePrefs();
  const connected = status?.link === 'connected';
  const partner = useRecord<Person>('people', id?.partnerId ?? '_');
  const { recs: notes } = useCollection<Note>('notes');
  const { recs: answers } = useCollection<Answer>('answers');
  const playerRec = useRecord<PlayerState>('couple', 'player');
  const roomRec = useRecord<RoomState>('couple', 'room');
  const catHome = useRecord<CatHome>('couple', 'cat');
  const petRec = useRecord<PetData>('pet', 'main');
  const [calling, setCalling] = useState(0);
  const { recs: songs } = useCollection('songs');
  const [pop, setPop] = useState<{ kind: PopKind; at: { x: number; y: number } } | null>(null);
  const [walkieTx, setWalkieTx] = useState(false);
  const [walkieRx, setWalkieRx] = useState(false);
  const [partnerTalking, setPartnerTalking] = useState(false);
  const [plane, setPlane] = useState<string | null>(null);
  const [menu, setMenuRaw] = useState<null | 'heart' | 'flag' | 'focus' | 'pages' | 'send'>(null);
  const setMenu = (v: boolean | ((m: boolean) => boolean), which: 'heart' | 'flag' | 'focus' | 'pages' | 'send' = 'heart') => {
    setMenuRaw((cur) => {
      const open = typeof v === 'function' ? v(cur === which) : v;
      return open ? which : cur === which || !open ? null : cur;
    });
  };
  const [note, setNote] = useState<string | null>(null);
  const [vertical, setVertical] = useState(false);
  // the horizontal bar is drawn a touch smaller so both layouts match in size;
  // the dock size setting scales either
  const ds = Math.max(0.7, Math.min(1.5, prefs.dockScale ?? 1)) * (vertical ? 1 : 0.86);
  const meRec = useRecord<Person>('people', id?.deviceId ?? '_');
  const focusRec = useRecord<FocusRec>('couple', 'focus');
  const now = useNow(1000);
  const [holding, setHolding] = useState(false);
  const [holdProg, setHoldProg] = useState(0);
  const [partnerHold, setPartnerHold] = useState(false);
  const [pulse, setPulse] = useState(0);
  const [visible, setVisible] = useState(false);
  const [mini, setMini] = useState<boolean | null>(null);
  const [closing, setClosing] = useState(false);
  const [origin, setOrigin] = useState<{ x: number; y: number } | null>(null);
  const [tOrigin, setTOrigin] = useState('50% 50%');
  // where the bar folds into / unfolds out of (the arrow button, in window px)
  const [fold, setFold] = useState<{ x: number; y: number } | null>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const player = useRef<Player | null>(null);
  const walkie = useRef<Walkie | null>(null);
  const mouseX = useMotionValue(Infinity);

  // ---- engines ------------------------------------------------------------------
  useEffect(() => {
    player.current = new Player();
    const w = new Walkie();
    w.onChange = () => {
      setWalkieTx(w.tx);
      setWalkieRx(w.rx);
    };
    walkie.current = w;
    const offBin = ld.onLiveBin((kind: string, bytes: Uint8Array) => {
      if (kind === 'walkie-pcm') w.receive(bytes);
    });
    const offBlob = ld.onBlob(() => player.current?.setState(playerRec?.data ?? null));
    setTimeout(() => setVisible(true), 300);
    ld.dockState().then((s) => {
      setMini(s.mini);
      setVertical(!!s.vertical);
    });
    const offLayout = ld.onDockLayout((v: boolean) => setVertical(!!v));
    return () => {
      offBin();
      offBlob();
      offLayout();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => player.current?.setState(playerRec?.data ?? null), [playerRec, songs.length]);
  useEffect(() => {
    const r = roomRec?.data;
    setAmbience((r?.ambience as AmbienceId) ?? null, (r?.ambVol ?? 0.6) * prefs.ambience * prefs.volume * 1.4);
  }, [roomRec, prefs.ambience, prefs.volume]);
  useEffect(() => {
    applyVolumes();
    player.current?.applyVolume();
    walkie.current?.setVolume(prefs.volume);
  }, [prefs]);

  // ---- collapse to a small floating icon, and grow back out of it ---------------------
  const collapse = () => {
    if (closing) return;
    // fold into the button that was pressed, and leave the icon right there
    const btn = barRef.current?.querySelector('.dock-collapse')?.getBoundingClientRect();
    const bar = barRef.current?.getBoundingClientRect();
    const anchor = btn ? { x: Math.round(btn.left + btn.width / 2), y: Math.round(btn.top + btn.height / 2) } : undefined;
    setTOrigin(btn && bar ? `${(anchor!.x - bar.left) / ds}px ${(anchor!.y - bar.top) / ds}px` : vertical ? '60% 50%' : '50% 60%');
    setFold(anchor ?? null);
    setClosing(true);
    setMenu(false);
    setPop(null);
    play('close');
    window.setTimeout(async () => {
      await ld.dockMini(true, anchor);
      setMini(true);
      setClosing(false);
      setOrigin(null);
    }, 300);
  };
  const expand = async () => {
    play('open');
    const r = await ld.dockMini(false);
    setOrigin({ x: r.ix, y: r.iy });
    setMini(false);
  };
  useLayoutEffect(() => {
    if (mini !== false || !origin || !barRef.current) return;
    const r = barRef.current.getBoundingClientRect();
    setTOrigin(`${Math.round((origin.x - r.left) / ds)}px ${Math.round((origin.y - r.top) / ds)}px`);
  }, [mini, origin]);

  useBus((m) => {
    if (m.t === 'player') player.current?.command(m.cmd, m.arg);
    if (m.t === 'walkie-local') {
      if (walkie.current?.tx) walkie.current.stop();
      else walkie.current?.start();
    }
  });

  useLive((m) => {
    if (m.t === 'walkie') {
      setPartnerTalking(m.on);
      play(m.on ? 'walkieOn' : 'walkieOff');
    }
    if (m.t === 'hold') setPartnerHold(m.on);
    if (m.t === 'tap') setPulse((p) => p + 1);
  });

  // ---- badges --------------------------------------------------------------------
  const me = id?.deviceId;
  const unread = useMemo(
    () => notes.filter((n) => n.data.by !== me && !n.data.seenAt && n.data.deliveredAt !== null && (!n.data.openAt || n.data.openAt <= Date.now())).length,
    [notes, me]
  );
  const dailyDue = useMemo(() => !answers.some((a) => a.id === `${todayKey()}:${me}`), [answers, me]);

  // ---- click-through: only the bar captures the mouse ------------------------------
  useEffect(() => {
    let on = false;
    const move = (e: MouseEvent) => {
      const el = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
      const hit = !!el?.closest('[data-hit]');
      if (hit !== on) {
        on = hit;
        ld.dockInteractive(hit);
      }
      if (!hit) mouseX.set(Infinity);
    };
    const leave = () => {
      mouseX.set(Infinity);
      if (on) {
        on = false;
        ld.dockInteractive(false);
      }
    };
    window.addEventListener('mousemove', move);
    document.addEventListener('mouseleave', leave);
    return () => {
      window.removeEventListener('mousemove', move);
      document.removeEventListener('mouseleave', leave);
    };
  }, [mouseX]);

  // ---- heart: tap = thinking of you, hold = hold hands --------------------------------
  const holdTimer = useRef<number | null>(null);
  const holdStart = useRef(0);
  const holdRaf = useRef(0);
  const heartDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    holdStart.current = performance.now();
    const step = () => {
      const k = Math.min(1, (performance.now() - holdStart.current) / HOLD_MS);
      setHoldProg(k);
      if (k < 1) holdRaf.current = requestAnimationFrame(step);
    };
    holdRaf.current = requestAnimationFrame(step);
    holdTimer.current = window.setTimeout(() => {
      setHolding(true);
      play('hug');
      sendLive({ t: 'hold', on: true, by: me ?? '' });
      bus({ t: 'hold-local', on: true });
    }, HOLD_MS);
  };
  const heartUp = () => {
    cancelAnimationFrame(holdRaf.current);
    setHoldProg(0);
    if (holdTimer.current) clearTimeout(holdTimer.current);
    holdTimer.current = null;
    if (holding) {
      setHolding(false);
      sendLive({ t: 'hold', on: false, by: me ?? '' });
      bus({ t: 'hold-local', on: false });
      return;
    }
    if (performance.now() - holdStart.current < HOLD_MS) tap('think');
  };
  const tap = (kind: 'think' | 'kiss' | 'hug' | 'boop' | 'goodnight') => {
    setMenu(false);
    setPulse((p) => p + 1);
    if (kind === 'goodnight') {
      sendLive({ t: 'goodnight', by: me ?? '' });
      play('goodnight');
      ld.patch('people', me!, { status: 'sleeping', statusAt: Date.now() });
    } else {
      sendLive({ t: 'tap', kind, by: me ?? '' });
      play(kind === 'think' ? 'heart' : kind);
    }
    bus({ t: 'tap-local', kind });
  };

  const partnerName = id?.partnerName ?? 'Partner';
  const presence = !id?.partnerId ? 'solo' : connected ? 'on' : 'off';
  const fresh = (p?: Person) => (p?.flag && Date.now() - (p.flagAt ?? 0) < 12 * 3_600_000 ? p.flag : null);
  const myFlag = fresh(meRec?.data);
  const partnerFlag = fresh(partner?.data);
  const pa = partner?.data;
  const partnerAct = presence === 'on' && pa?.activity && Date.now() - (pa.activityAt ?? 0) < 6 * 3_600_000 ? pa.activity : null;
  const flash = (text: string) => {
    setNote(text);
    window.setTimeout(() => setNote((n) => (n === text ? null : n)), 2800);
  };
  const setFlag = (f: FlagId | null) => {
    setMenuRaw(null);
    if (!me) return;
    ld.patch('people', me, { flag: f, flagAt: Date.now() });
    play(f ? 'toggleOn' : 'toggleOff');
    if (f && presence !== 'solo') flash(`${partnerName} will see the cat ${f === 'gaming' ? 'in headphones' : f === 'studying' ? 'in reading glasses' : f === 'eating' ? 'with a snack' : f === 'hugs' ? 'holding a sign' : 'napping by a sign'}`);
  };

  // ---- focus together ---------------------------------------------------------------
  const focus = focusRec?.data;
  const focusEnd = focus ? focus.startAt + focus.mins * 60_000 : 0;
  const focusOn = !!focus && focus.state === 'running' && now < focusEnd;
  const focusLeft = Math.max(0, focusEnd - now);
  const mmss = `${Math.floor(focusLeft / 60_000)}:${String(Math.floor((focusLeft % 60_000) / 1000)).padStart(2, '0')}`;
  const startFocus = (mins: number) => {
    setMenuRaw(null);
    ld.put('couple', 'focus', { startAt: Date.now(), mins, by: me ?? '', state: 'running' } satisfies FocusRec);
    play('success');
    flash(presence === 'solo' ? `${mins} minutes of focus. ${petRec?.data.name ?? 'The cat'} will sit with you.` : `Focusing for ${mins} minutes with ${partnerName}`);
  };
  const stopFocus = () => {
    setMenuRaw(null);
    ld.patch('couple', 'focus', { state: 'stopped', endedBy: me ?? '', endedAt: Date.now() });
  };

  // ---- send what you copied: the cat carries it over ------------------------------------
  const sendClipboard = async () => {
    setMenuRaw(null);
    const text = String((await ld.paste()) ?? '').trim();
    if (!text) return flash('Copy a link or some text first');
    if (!id?.partnerId || !me) return;
    const url = /^https?:\/\/\S+$/i.test(text) ? text : undefined;
    const gift: Gift = { kind: 'link', ...(url ? { url } : { text: text.slice(0, 600) }), from: me, to: id.partnerId, at: Date.now(), deliveredAt: null };
    ld.put('gifts', `l${Date.now().toString(36)}`, gift);
    play('whoosh');
    flash(connected ? `${petRec?.data.name ?? 'The cat'} will carry it to ${partnerName}` : `It goes to ${partnerName} when they are online`);
  };

  // ---- send a file: also carried over by the cat ----------------------------------------
  const sendFile = async () => {
    setMenuRaw(null);
    if (!id?.partnerId || !me) return;
    const r = await ld.pickFile();
    if (!r) return;
    if ('error' in r) return flash(r.error === 'too-big' ? 'That file is over 200 MB, too heavy for the cat' : 'Could not read that file');
    const gift: Gift = { kind: 'file', blob: r.blob, name: r.name, size: r.size, from: me, to: id.partnerId, at: Date.now(), deliveredAt: null };
    ld.put('gifts', `f${Date.now().toString(36)}`, gift);
    play('whoosh');
    flash(connected ? `${petRec?.data.name ?? 'The cat'} will carry ${r.name} to ${partnerName}` : `It goes to ${partnerName} when they are online`);
  };

  // ---- small panels next to the dock --------------------------------------------------
  const openPage = (page: HubPage, e: React.MouseEvent) => {
    if (!(POP_KINDS as string[]).includes(page)) {
      setPop(null);
      return bus({ t: 'open', page });
    }
    if (pop?.kind === page) return setPop(null);
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    // from the vertical "pages" grid, line the panel up with the grid button instead
    const grid = vertical ? barRef.current?.querySelector('.dock-pages')?.getBoundingClientRect() : null;
    const src = grid ?? r;
    setPop({ kind: page as PopKind, at: { x: src.left + src.width / 2, y: src.top + src.height / 2 } });
    setMenuRaw(null);
  };
  useEffect(() => {
    if (menu) setPop(null);
  }, [menu]);
  // click anywhere else (the window loses focus) or Esc: close menus and panels
  useEffect(() => {
    const close = () => {
      setPop(null);
      setMenuRaw(null);
    };
    const key = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('blur', close);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('blur', close);
      window.removeEventListener('keydown', key);
    };
  }, []);

  if (mini === null) return <div className="dock-root" />;

  if (mini)
    return (
      <div className={`dock-root mini ${vertical ? 'vertical' : ''}`}>
        <MiniDock
          unread={unread}
          presence={presence}
          talking={walkieRx || partnerTalking}
          pulse={pulse}
          partnerName={partnerName}
          onOpen={expand}
        />
      </div>
    );

  // The bar slides out of the icon's corner and back into it: a clip that
  // grows from (or shrinks to) a 44 px square around the arrow button.
  const anchorPt = closing ? fold : origin;
  const clipAt = (p: { x: number; y: number }) => {
    const r = 22;
    return `inset(${Math.round(p.y - r)}px ${Math.round(innerWidth - p.x - r)}px ${Math.round(innerHeight - p.y - r)}px ${Math.round(p.x - r)}px round 22px)`;
  };
  const OPEN = 'inset(0px 0px 0px 0px round 22px)';
  return (
    <motion.div
      className={`dock-root ${vertical ? 'vertical' : ''}`}
      style={{ ['--ds' as any]: ds }}
      initial={origin ? { clipPath: clipAt(origin) } : false}
      animate={closing && anchorPt ? { clipPath: clipAt(anchorPt) } : { clipPath: OPEN }}
      transition={closing ? { duration: 0.28, ease: [0.55, 0, 0.8, 0.2] } : { duration: 0.46, ease: [0.16, 1, 0.3, 1] }}
    >
      <div className="dock-scale" style={{ transform: `scale(${ds})`, transformOrigin: vertical ? '100% 50%' : '50% 100%' }}>
      <motion.div
        ref={barRef}
        className="dock-bar"
        data-hit
        style={{ transformOrigin: tOrigin }}
        onMouseMove={(e) => mouseX.set(vertical ? e.clientY : e.clientX)}
        onMouseLeave={() => mouseX.set(Infinity)}
        initial={origin ? { opacity: 1, scale: 0.97 } : vertical ? { x: 90, opacity: 0 } : { y: 90, opacity: 0 }}
        animate={closing ? { scale: 0.97 } : visible || origin ? { x: 0, y: 0, scale: 1, opacity: 1 } : {}}
        transition={closing ? { duration: 0.28 } : { type: 'spring', stiffness: 300, damping: 24 }}
      >
        <Grip />
        <motion.button
          className={`dock-partner ${presence}`}
          onClick={() => bus({ t: 'open', page: presence === 'solo' ? 'settings' : 'home', arg: presence === 'solo' ? 'pair' : undefined })}
          whileHover={{ y: -3 }}
          whileTap={{ scale: 0.94 }}
          title={presence === 'solo' ? 'Not paired yet' : presence === 'on' ? `${partnerName} is here` : `${partnerName} is away`}
        >
          <span className={`dot ${presence === 'on' ? 'on' : presence === 'off' ? '' : 'wait'}`} />
          <span className="dock-partner-name">{presence === 'solo' ? 'Pair up' : partnerName}</span>
          {presence !== 'solo' && (partnerFlag || partnerAct || partner?.data.status) && (
            <span className={`dock-partner-status ${partnerFlag || partnerAct ? 'flag' : ''}`}>
              {partnerFlag ? flagLabel(partnerFlag) : partnerAct ? ACT_LABEL[partnerAct] : statusLabel(partner!.data.status)}
            </span>
          )}
        </motion.button>
        <AnimatePresence initial={false}>
          {connected && id?.partnerId && (catHome?.data.home ?? (id.deviceId < id.partnerId ? id.deviceId : id.partnerId)) === id.partnerId && (
            <motion.button
              key="call"
              className="dock-call"
              initial={{ opacity: 0, width: 0, scale: 0.6 }}
              animate={{ opacity: 1, width: 'auto', scale: 1 }}
              exit={{ opacity: 0, width: 0, scale: 0.6 }}
              whileHover={{ y: -3 }}
              whileTap={{ scale: 0.92 }}
              transition={{ type: 'spring', stiffness: 420, damping: 26 }}
              title={`${petRec?.data.name ?? 'The cat'} is on ${partnerName}'s screen. Call it over.`}
              onClick={() => {
                bus({ t: 'cat-call-local' });
                play('meow', 0, 'small');
                setCalling((n) => n + 1);
              }}
            >
              <motion.img
                key={calling}
                className="px"
                src={iconPath('cat')}
                animate={calling ? { rotate: [0, -14, 12, -6, 0], y: [0, -4, 0] } : {}}
                transition={{ duration: 0.5 }}
              />
              <span className="dock-call-text">
                <b>Call</b>
                <i>at {partnerName}'s</i>
              </span>
            </motion.button>
          )}
          {connected && id?.partnerId && (catHome?.data.home ?? (id.deviceId < id.partnerId ? id.deviceId : id.partnerId)) === id.deviceId && (
            <motion.button
              key="send"
              className="dock-call send"
              initial={{ opacity: 0, width: 0, scale: 0.6 }}
              animate={{ opacity: 1, width: 'auto', scale: 1 }}
              exit={{ opacity: 0, width: 0, scale: 0.6 }}
              whileHover={{ y: -3 }}
              whileTap={{ scale: 0.92 }}
              transition={{ type: 'spring', stiffness: 420, damping: 26 }}
              title={`${petRec?.data.name ?? 'The cat'} is with you. Send it to ${partnerName}.`}
              onClick={() => {
                bus({ t: 'cat-deliver' });
                play('whoosh');
                setCalling((n) => n + 1);
              }}
            >
              <motion.img key={calling} className="px" src={iconPath('cat')} animate={calling ? { x: [0, 8, 0] } : {}} transition={{ duration: 0.5 }} />
              <span className="dock-call-text">
                <b>Send</b>
                <i>to {partnerName}</i>
              </span>
            </motion.button>
          )}
        </AnimatePresence>
        <div className="dock-sep" />
        {vertical && (
          <div className="dock-heart-wrap">
            <motion.button
              className={`dock-pages ${menu === 'pages' ? 'on' : ''}`}
              onClick={() => setMenu((v) => !v, 'pages')}
              whileHover={{ scale: 1.1 }}
              whileTap={{ scale: 0.9 }}
              title="Pages"
            >
              <svg className="dock-svg" viewBox="0 0 12 12" shapeRendering="crispEdges">
                <path fill="#2a1438" d="M1 1h4v4H1zM7 1h4v4H7zM1 7h4v4H1zM7 7h4v4H7z" />
                <path fill="#cfc6e2" d="M2 2h2v2H2zM8 2h2v2H8zM2 8h2v2H2z" />
                <path fill="#f27c9a" d="M8 8h2v2H8z" />
              </svg>
              {unread > 0 && <span className="dock-badge">{unread}</span>}
            </motion.button>
            <AnimatePresence>
              {menu === 'pages' && (
                <motion.div className="dock-menu dock-pages-grid" data-hit initial={{ opacity: 0, x: 10, scale: 0.92 }} animate={{ opacity: 1, x: 0, scale: 1 }} exit={{ opacity: 0, x: 8, scale: 0.94 }} transition={{ type: 'spring', stiffness: 500, damping: 30 }}>
                  {[...(presence === 'solo' ? NAV.filter((n) => n.id !== 'letters' && n.id !== 'daily') : NAV), { id: 'settings' as HubPage, icon: 'settings', label: 'Settings' }].map((n) => (
                    <button
                      key={n.id}
                      onClick={(e) => {
                        setMenuRaw(null);
                        openPage(n.id, e);
                      }}
                    >
                      <img className="px" src={iconPath(n.icon)} />
                      <span>{n.label.replace(' together', '').replace('Daily question', 'Daily')}</span>
                      {n.id === 'letters' && unread > 0 && <i className="dock-badge">{unread}</i>}
                    </button>
                  ))}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )}
        {!vertical && (presence === 'solo' ? NAV.filter((n) => n.id !== 'letters' && n.id !== 'daily') : NAV).map((n) => (
          <DockIcon
            key={n.id}
            mouseX={mouseX}
            vertical={vertical}
            icon={n.icon}
            label={n.label}
            badge={n.id === 'letters' ? unread : n.id === 'daily' && dailyDue ? 1 : 0}
            badgeDot={n.id === 'daily'}
            active={n.id === 'music' && !!playerRec?.data.playing}
            open={pop?.kind === n.id}
            onClick={(e) => openPage(n.id, e)}
          />
        ))}
        <div className="dock-sep" />

        {/* heart */}
        {presence !== 'solo' && (
        <div className="dock-heart-wrap">
          <motion.button
            className={`dock-heart ${holding ? 'holding' : ''} ${partnerHold ? 'partner-hold' : ''}`}
            data-sfx="none"
            onPointerDown={heartDown}
            onPointerUp={heartUp}
            onPointerCancel={heartUp}
            onContextMenu={(e) => {
              e.preventDefault();
              setMenu((v) => !v, 'heart');
            }}
            whileHover={{ scale: 1.12, y: -4 }}
            animate={pulse ? { scale: [1, 1.3, 0.95, 1] } : {}}
            transition={{ type: 'spring', stiffness: 400, damping: 12 }}
            key={pulse}
            title="Tap: thinking of you. Hold: hold hands. Right-click: more"
          >
            <svg className="dock-heart-ring" viewBox="0 0 44 44">
              <circle cx="22" cy="22" r="19" style={{ strokeDashoffset: 120 - 120 * holdProg }} />
            </svg>
            <img className="px" src={iconPath('heart')} />
          </motion.button>
          <AnimatePresence>
            {menu === 'heart' && (
              <motion.div
                className="dock-menu"
                data-hit
                initial={{ opacity: 0, y: 10, scale: 0.9 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 8, scale: 0.92 }}
                transition={{ type: 'spring', stiffness: 500, damping: 30 }}
              >
                {(
                  [
                    ['kiss', 'Send a kiss', 'heart'],
                    ['hug', 'Send a hug', 'hug'],
                    ['boop', 'Boop', 'paw'],
                    ['knock', 'Knock knock', 'paw'],
                    ['goodnight', 'Say goodnight', 'moon'],
                  ] as const
                ).map(([k, label, icon], i) => (
                  <motion.button
                    key={k}
                    onClick={() => {
                      if (k !== 'knock') return tap(k);
                      setMenu(false);
                      bus({ t: 'knock-local' });
                    }}
                    initial={{ opacity: 0, x: -8 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ delay: i * 0.04 }}
                  >
                    <img className="px" src={iconPath(icon)} />
                    {label}
                  </motion.button>
                ))}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        )}

        {/* send: the cat carries letters, files and links over */}
        {presence !== 'solo' && (
          <div className="dock-heart-wrap">
            <motion.button
              className="dock-flag dock-send"
              onClick={() => setMenu((v) => !v, 'send')}
              whileHover={{ scale: 1.1, y: -3 }}
              whileTap={{ scale: 0.9 }}
              title={`Send ${partnerName} a letter, a file or a link: the cat carries it over`}
            >
              <SendIcon />
            </motion.button>
            <AnimatePresence>
              {menu === 'send' && (
                <motion.div className="dock-menu" data-hit initial={{ opacity: 0, y: 10, scale: 0.9 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 8, scale: 0.92 }} transition={{ type: 'spring', stiffness: 500, damping: 30 }}>
                  <div className="dock-menu-head">{petRec?.data.name ?? 'The cat'} carries it to {partnerName}</div>
                  <motion.button
                    onClick={() => {
                      setMenuRaw(null);
                      bus({ t: 'open', page: 'letters' });
                    }}
                    initial={{ opacity: 0, x: -8 }}
                    animate={{ opacity: 1, x: 0 }}
                    title="Write a letter in the hub"
                  >
                    <img className="px" src={iconPath('letter')} />
                    Write a letter
                  </motion.button>
                  <motion.button onClick={sendFile} initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.04 }} title="Pick a file (up to 200 MB)">
                    <img className="px" src={trinketUrl(FILE, 2)} />
                    Send a file
                  </motion.button>
                  <motion.button onClick={sendClipboard} initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.08 }} title="Copy a link or some text first">
                    <img className="px" src={iconPath('star')} />
                    Send what you copied
                  </motion.button>
                  {plane === null ? (
                    <motion.button onClick={() => setPlane('')} initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.12 }} title={`A quick note that glides across ${partnerName}'s screen`}>
                      <img className="px" src={iconPath('letter')} />
                      Fold a paper plane
                    </motion.button>
                  ) : (
                    <form
                      className="dock-plane"
                      onSubmit={(ev) => {
                        ev.preventDefault();
                        const text = plane.trim().slice(0, 80);
                        if (!text) return;
                        if (!connected) {
                          flash(`${partnerName} is not connected right now`);
                          return;
                        }
                        sendLive({ t: 'plane', by: me ?? '', text });
                        bus({ t: 'plane-local' });
                        play('whoosh');
                        setPlane(null);
                        setMenuRaw(null);
                        flash('Your plane is on its way');
                      }}
                    >
                      <input autoFocus maxLength={80} value={plane} placeholder="A little note..." onChange={(ev) => setPlane(ev.target.value)} onKeyDown={(ev) => ev.key === 'Escape' && setPlane(null)} />
                      <button disabled={!plane.trim()}>Throw</button>
                    </form>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )}

        {/* status flag */}
        {presence !== 'solo' && (
          <div className="dock-heart-wrap">
            <motion.button
              className={`dock-flag ${myFlag ? 'on' : ''}`}
              onClick={() => setMenu((v) => !v, 'flag')}
              whileHover={{ scale: 1.1, y: -3 }}
              whileTap={{ scale: 0.9 }}
              title={myFlag ? `Your status: ${flagLabel(myFlag)}` : `Set a status ${partnerName} sees on the cat`}
            >
              <FlagIcon />
              {myFlag && <span className="dock-flag-label">{flagLabel(myFlag)}</span>}
            </motion.button>
            <AnimatePresence>
              {menu === 'flag' && (
                <motion.div className="dock-menu" data-hit initial={{ opacity: 0, y: 10, scale: 0.9 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 8, scale: 0.92 }} transition={{ type: 'spring', stiffness: 500, damping: 30 }}>
                  <div className="dock-menu-head">What {partnerName} sees on the cat</div>
                  {FLAGS.map((f, i) => (
                    <motion.button key={f.id} className={myFlag === f.id ? 'sel' : ''} onClick={() => setFlag(myFlag === f.id ? null : f.id)} initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: i * 0.03 }} title={f.desc}>
                      <span className={`dock-flag-dot ${f.id}`} />
                      {f.label}
                    </motion.button>
                  ))}
                  {myFlag && (
                    <button onClick={() => setFlag(null)}>
                      <span className="dock-flag-dot none" />
                      Clear status
                    </button>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )}

        {/* focus together */}
        <div className="dock-heart-wrap">
          <motion.button
            className={`dock-focus ${focusOn ? 'on' : ''}`}
            onClick={() => setMenu((v) => !v, 'focus')}
            whileHover={{ scale: 1.08, y: -3 }}
            whileTap={{ scale: 0.92 }}
            title={focusOn ? 'Focus session running' : presence === 'solo' ? 'Focus timer' : `Focus timer with ${partnerName}`}
          >
            <HourglassIcon />
            {focusOn && (
              <span className="dock-focus-time">
                {vertical ? `${Math.ceil(focusLeft / 60_000)}m` : mmss}
                <i style={{ width: `${(1 - focusLeft / (focus!.mins * 60_000)) * 100}%` }} />
              </span>
            )}
          </motion.button>
          <AnimatePresence>
            {menu === 'focus' && (
              <motion.div className="dock-menu" data-hit initial={{ opacity: 0, y: 10, scale: 0.9 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 8, scale: 0.92 }} transition={{ type: 'spring', stiffness: 500, damping: 30 }}>
                {focusOn ? (
                  <>
                    <div className="dock-menu-head">
                      {mmss} left{presence !== 'solo' ? `, with ${partnerName}` : ''}. Stopping early means no bonus.
                    </div>
                    <button onClick={stopFocus}>
                      <span className="dock-flag-dot afk" />
                      Stop early
                    </button>
                  </>
                ) : (
                  <>
                    <div className="dock-menu-head">{presence === 'solo' ? 'Focus with the cat' : `Focus together with ${partnerName}`}. Finish it for a bonus.</div>
                    {[25, 50].map((m) => (
                      <button key={m} onClick={() => startFocus(m)}>
                        <span className="dock-flag-dot studying" />
                        {m} minutes
                      </button>
                    ))}
                  </>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* walkie */}
        {presence !== 'solo' && (
        <motion.button
          className={`dock-walkie ${walkieTx ? 'tx' : ''} ${walkieRx || partnerTalking ? 'rx' : ''}`}
          data-sfx="none"
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
            walkie.current?.start();
          }}
          onPointerUp={() => walkie.current?.stop()}
          onPointerCancel={() => walkie.current?.stop()}
          whileHover={{ scale: 1.1, y: -3 }}
          title={connected ? 'Hold to talk' : `Walkie-talkie works when ${partnerName} is online`}
        >
          <img className="px" src={iconPath('walkie')} />
          <AnimatePresence>
            {(walkieTx || walkieRx || partnerTalking) && (
              <motion.span className="dock-waves" initial={{ opacity: 0, scale: 0.6 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }}>
                <i />
                <i />
                <i />
              </motion.span>
            )}
          </AnimatePresence>
        </motion.button>
        )}

        {!vertical && <div className="dock-sep" />}
        {!vertical && <DockIcon mouseX={mouseX} vertical={vertical} icon="settings" label="Settings" onClick={() => bus({ t: 'open', page: 'settings' })} />}
        <motion.button className="dock-collapse" onClick={collapse} whileHover={{ scale: 1.12 }} whileTap={{ scale: 0.88 }} title="Shrink the dock to a small icon">
          <svg viewBox="0 0 12 12">
            <path d="M3 4.5l3 3 3-3" />
          </svg>
        </motion.button>
      </motion.div>
      </div>

      <AnimatePresence>
        {pop && barRef.current && !closing && (
          <DockPop
            key={pop.kind}
            kind={pop.kind}
            at={pop.at}
            bar={barRef.current.getBoundingClientRect()}
            vertical={vertical}
            me={me ?? ''}
            partnerName={partnerName}
            paired={presence !== 'solo'}
            player={(c, a) => player.current?.command(c, a)}
            onClose={() => setPop(null)}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {note && !(walkieTx || walkieRx || partnerTalking) && (
          <motion.div key="note" className="dock-talk" initial={{ opacity: 0, y: 10, scale: 0.9 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 6 }} transition={{ type: 'spring', stiffness: 400, damping: 26 }}>
            {note}
          </motion.div>
        )}
      </AnimatePresence>
      <AnimatePresence>
        {(walkieTx || walkieRx || partnerTalking) && (
          <motion.div
            className="dock-talk"
            initial={{ opacity: 0, y: 10, scale: 0.9 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6 }}
            transition={{ type: 'spring', stiffness: 400, damping: 26 }}
          >
            {walkieTx ? (connected ? 'Talking... release to stop' : `${partnerName} is offline`) : `${partnerName} is talking`}
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}

function SendIcon() {
  // a pixel envelope with a little heart seal
  return (
    <svg className="dock-svg" viewBox="0 0 12 12" shapeRendering="crispEdges">
      <path fill="#2a1438" d="M1 2h10v1H1zM1 9h10v1H1zM0 3h1v6H0zM11 3h1v6h-1zM2 3h1v1H2zM9 3h1v1H9zM3 4h1v1H3zM8 4h1v1H8zM4 5h1v1H4zM7 5h1v1H7z" />
      <path fill="#fff6e9" d="M1 3h1v6H1zM10 3h1v6h-1zM2 4h1v5H2zM9 4h1v5H9zM3 5h1v4H3zM8 5h1v4H8zM4 6h4v3H4zM3 3h6v1H3zM4 4h4v1H4z" />
      <path fill="#f27c9a" d="M5 5h2v1H5zM5 6h2v1H5z" />
    </svg>
  );
}

function FlagIcon() {
  return (
    <svg className="dock-svg" viewBox="0 0 12 12" shapeRendering="crispEdges">
      <path fill="#2a1438" d="M2 1h1v10H2zM3 1h6v1H3zM9 2h1v1H9zM8 3h1v1H8zM9 4h1v1H9zM3 5h7v1H3z" />
      <path fill="#f27c9a" d="M3 2h6v1H3zM3 3h5v1H3zM3 4h6v1H3z" />
    </svg>
  );
}

function HourglassIcon() {
  return (
    <svg className="dock-svg" viewBox="0 0 12 12" shapeRendering="crispEdges">
      <path fill="#2a1438" d="M2 0h8v1H2zM2 11h8v1H2zM3 1h1v2H3zM8 1h1v2H8zM4 3h1v1H4zM7 3h1v1H7zM5 4h2v1H5zM5 7h2v1H5zM4 8h1v1H4zM7 8h1v1H7zM3 9h1v2H3zM8 9h1v2H8z" />
      <path fill="#ffd97d" d="M4 1h4v2H4zM5 3h2v1H5zM5 9h2v1H5zM4 10h4v1H4z" />
      <path fill="#fff6c9" d="M6 5h1v2H6z" />
    </svg>
  );
}

function statusLabel(s: string) {
  return { free: 'free', busy: 'busy', missing: 'misses you', sleeping: 'asleep', away: 'away' }[s] ?? s;
}

function Grip() {
  return (
    <div
      className="dock-grip"
      title="Drag to move"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        (e.target as HTMLElement).setPointerCapture(e.pointerId);
        ld.dockDragStart();
      }}
      onPointerUp={() => ld.dockDragEnd()}
      onPointerCancel={() => ld.dockDragEnd()}
    >
      <i />
      <i />
      <i />
    </div>
  );
}

/** The dock folded into a small round icon you can drag anywhere. Click to open. */
function MiniDock(props: { unread: number; presence: string; talking: boolean; pulse: number; partnerName: string; onOpen: () => void }) {
  const down = useRef(false);
  const [pressed, setPressed] = useState(false);
  return (
    <motion.button
      className={`dock-mini ${props.presence}`}
      data-hit
      data-sfx="none"
      initial={{ scale: 0.3, opacity: 0, rotate: -25 }}
      animate={{ scale: pressed ? 0.92 : 1, opacity: 1, rotate: 0 }}
      transition={{ type: 'spring', stiffness: 420, damping: 18 }}
      whileHover={{ scale: 1.08 }}
      title={props.presence === 'solo' ? 'Long Distance' : props.presence === 'on' ? `${props.partnerName} is here. Click to open the dock` : 'Click to open the dock, drag to move'}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        down.current = true;
        setPressed(true);
        ld.dockDragStart();
      }}
      onPointerUp={async () => {
        if (!down.current) return;
        down.current = false;
        setPressed(false);
        const r = await ld.dockDragEnd();
        if (r.moved < 5) props.onOpen();
        else play('pop');
      }}
      onPointerCancel={() => {
        down.current = false;
        setPressed(false);
        ld.dockDragEnd();
      }}
    >
      <motion.span className="dock-mini-ring" key={props.pulse} initial={{ scale: 0.8, opacity: props.pulse ? 0.9 : 0 }} animate={{ scale: 1.6, opacity: 0 }} transition={{ duration: 0.9 }} />
      <motion.svg
        className="dock-mini-icon"
        viewBox="0 0 9 8"
        shapeRendering="crispEdges"
        animate={{ scale: [1, 1.1, 1, 1.06, 1] }}
        transition={{ repeat: Infinity, duration: 2.4, times: [0, 0.12, 0.24, 0.34, 0.5], ease: 'easeInOut' }}
      >
        <path fill="currentColor" d="M1 0h2v1h1v1h1V1h1V0h2v1h1v3H8v1H7v1H6v1H5v1H4V7H3V6H2V5H1V4H0V1h1z" />
        <path fill="#fff" fillOpacity=".7" d="M1 1h1v1H1z" />
      </motion.svg>
      {props.presence !== 'solo' && <span className={`dock-mini-dot ${props.presence === 'on' ? 'on' : ''}`} />}
      <AnimatePresence>
        {props.unread > 0 && (
          <motion.span className="dock-badge" initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0 }} transition={{ type: 'spring', stiffness: 600, damping: 15 }}>
            {props.unread}
          </motion.span>
        )}
      </AnimatePresence>
      <AnimatePresence>
        {props.talking && (
          <motion.span className="dock-waves mini" initial={{ opacity: 0, scale: 0.6 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }}>
            <i />
            <i />
            <i />
          </motion.span>
        )}
      </AnimatePresence>
    </motion.button>
  );
}

function DockIcon(props: {
  mouseX: MotionValue<number>;
  vertical?: boolean;
  icon: string;
  label: string;
  badge?: number;
  badgeDot?: boolean;
  active?: boolean;
  open?: boolean;
  onClick: (e: React.MouseEvent) => void;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const [hover, setHover] = useState(false);
  const dist = useTransform(props.mouseX, (x) => {
    const r = ref.current?.getBoundingClientRect();
    if (!r || !isFinite(x)) return 999;
    return props.vertical ? x - (r.top + r.height / 2) : x - (r.left + r.width / 2);
  });
  const scaleRaw = useTransform(dist, [-110, 0, 110], [1, 1.38, 1]);
  const scale = useSpring(scaleRaw, { stiffness: 380, damping: 22, mass: 0.6 });
  const y = useTransform(scale, [1, 1.38], [0, props.vertical ? 0 : -10]);
  const x = useTransform(scale, [1, 1.38], [0, props.vertical ? -10 : 0]);
  return (
    <motion.button
      ref={ref}
      className={`dock-icon ${props.active ? 'active' : ''} ${props.open ? 'open' : ''}`}
      style={{ scale, y, x }}
      onClick={props.onClick}
      onHoverStart={() => setHover(true)}
      onHoverEnd={() => setHover(false)}
      whileTap={{ scale: 0.88 }}
    >
      <img className="px" src={iconPath(props.icon)} />
      <AnimatePresence>
        {!!props.badge && (
          <motion.span
            className={`dock-badge ${props.badgeDot ? 'dot-only' : ''}`}
            initial={{ scale: 0 }}
            animate={{ scale: 1 }}
            exit={{ scale: 0 }}
            transition={{ type: 'spring', stiffness: 600, damping: 15 }}
          >
            {props.badgeDot ? '' : props.badge}
          </motion.span>
        )}
      </AnimatePresence>
      {props.active && <span className="dock-eq"><i /><i /><i /></span>}
      <AnimatePresence>
        {hover && (
          <motion.span
            className="dock-tip"
            initial={{ opacity: 0, y: 6, scale: 0.9 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 4, scale: 0.95 }}
            transition={{ duration: 0.14 }}
          >
            {props.label}
          </motion.span>
        )}
      </AnimatePresence>
    </motion.button>
  );
}

export { getIdentity };
