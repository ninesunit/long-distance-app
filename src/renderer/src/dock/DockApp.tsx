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
  sendLive,
  getIdentity,
} from '../lib/api';
import { play, applyVolumes } from '../lib/sfx';
import { setAmbience, type AmbienceId } from '../lib/ambience';
import { iconPath } from '../lib/sprites';
import { Player } from './player';
import { Walkie } from './walkie';
import { todayKey } from '../lib/time';
import type { Answer, CatHome, HubPage, Note, PetData, Person, PlayerState, RoomState } from '@shared/types';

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
  const [laser, setLaser] = useState(false);
  const [walkieTx, setWalkieTx] = useState(false);
  const [walkieRx, setWalkieRx] = useState(false);
  const [partnerTalking, setPartnerTalking] = useState(false);
  const [menu, setMenu] = useState(false);
  const [holding, setHolding] = useState(false);
  const [holdProg, setHoldProg] = useState(0);
  const [partnerHold, setPartnerHold] = useState(false);
  const [pulse, setPulse] = useState(0);
  const [visible, setVisible] = useState(false);
  const [mini, setMini] = useState<boolean | null>(null);
  const [closing, setClosing] = useState(false);
  const [origin, setOrigin] = useState<{ x: number; y: number } | null>(null);
  const [tOrigin, setTOrigin] = useState('50% 50%');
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
    ld.dockState().then((s) => setMini(s.mini));
    return () => {
      offBin();
      offBlob();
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
    setTOrigin('50% 60%');
    setClosing(true);
    setMenu(false);
    play('close');
    window.setTimeout(async () => {
      await ld.dockMini(true);
      setMini(true);
      setClosing(false);
      setOrigin(null);
    }, 240);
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
    setTOrigin(`${Math.round(origin.x - r.left)}px ${Math.round(origin.y - r.top)}px`);
  }, [mini, origin]);

  useBus((m) => {
    if (m.t === 'player') player.current?.command(m.cmd, m.arg);
    if (m.t === 'laser-local') setLaser(m.on);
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
    () => notes.filter((n) => n.data.by !== me && !n.data.seenAt && (!n.data.openAt || n.data.openAt <= Date.now())).length,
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

  if (mini === null) return <div className="dock-root" />;

  if (mini)
    return (
      <div className="dock-root mini">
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

  return (
    <div className="dock-root">
      <motion.div
        ref={barRef}
        className="dock-bar"
        data-hit
        style={{ transformOrigin: tOrigin }}
        onMouseMove={(e) => mouseX.set(e.clientX)}
        onMouseLeave={() => mouseX.set(Infinity)}
        initial={origin ? { scale: 0.12, opacity: 0 } : { y: 90, opacity: 0 }}
        animate={closing ? { scale: 0.12, opacity: 0, y: 0 } : visible || origin ? { y: 0, scale: 1, opacity: 1 } : {}}
        transition={closing ? { duration: 0.22, ease: [0.5, 0, 0.75, 0] } : { type: 'spring', stiffness: 300, damping: 24 }}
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
          {partner?.data.status && presence !== 'solo' && <span className="dock-partner-status">{statusLabel(partner.data.status)}</span>}
        </motion.button>
        <AnimatePresence initial={false}>
          {connected && catHome?.data.home && catHome.data.home === id?.partnerId && (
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
        </AnimatePresence>
        <div className="dock-sep" />
        {(presence === 'solo' ? NAV.filter((n) => n.id !== 'letters' && n.id !== 'daily') : NAV).map((n) => (
          <DockIcon
            key={n.id}
            mouseX={mouseX}
            icon={n.icon}
            label={n.label}
            badge={n.id === 'letters' ? unread : n.id === 'daily' && dailyDue ? 1 : 0}
            badgeDot={n.id === 'daily'}
            active={n.id === 'music' && !!playerRec?.data.playing}
            onClick={() => bus({ t: 'open', page: n.id })}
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
              setMenu((v) => !v);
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
            {menu && (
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
                    ['goodnight', 'Say goodnight', 'moon'],
                  ] as const
                ).map(([k, label, icon], i) => (
                  <motion.button
                    key={k}
                    onClick={() => tap(k)}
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

        {/* laser */}
        <motion.button
          className={`dock-laser ${laser ? 'on' : ''}`}
          onClick={() => ld.setLaser(!laser)}
          whileHover={{ scale: 1.1, y: -3 }}
          whileTap={{ scale: 0.9 }}
          title="Laser pointer"
        >
          <img className="px" src={iconPath('laser')} />
        </motion.button>

        <div className="dock-sep" />
        <DockIcon mouseX={mouseX} icon="settings" label="Settings" onClick={() => bus({ t: 'open', page: 'settings' })} />
        <motion.button className="dock-collapse" onClick={collapse} whileHover={{ scale: 1.12 }} whileTap={{ scale: 0.88 }} title="Shrink the dock to a small icon">
          <svg viewBox="0 0 12 12">
            <path d="M3 4.5l3 3 3-3" />
          </svg>
        </motion.button>
      </motion.div>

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
    </div>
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
      <motion.img
        className="px dock-mini-icon"
        src="./icons/app.png"
        draggable={false}
        animate={{ y: [0, -2, 0] }}
        transition={{ repeat: Infinity, duration: 2.6, ease: 'easeInOut' }}
      />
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
  icon: string;
  label: string;
  badge?: number;
  badgeDot?: boolean;
  active?: boolean;
  onClick: () => void;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const [hover, setHover] = useState(false);
  const dist = useTransform(props.mouseX, (x) => {
    const r = ref.current?.getBoundingClientRect();
    if (!r || !isFinite(x)) return 999;
    return x - (r.left + r.width / 2);
  });
  const scaleRaw = useTransform(dist, [-110, 0, 110], [1, 1.38, 1]);
  const scale = useSpring(scaleRaw, { stiffness: 380, damping: 22, mass: 0.6 });
  const y = useTransform(scale, [1, 1.38], [0, -10]);
  return (
    <motion.button
      ref={ref}
      className={`dock-icon ${props.active ? 'active' : ''}`}
      style={{ scale, y }}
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
