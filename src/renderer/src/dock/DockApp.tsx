import { useEffect, useMemo, useRef, useState } from 'react';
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
import type { Answer, HubPage, Note, Person, PlayerState, RoomState } from '@shared/types';

const NAV: { id: HubPage; icon: string; label: string }[] = [
  { id: 'cat', icon: 'cat', label: 'Cat' },
  { id: 'letters', icon: 'letter', label: 'Letters' },
  { id: 'music', icon: 'music', label: 'Music and lamp' },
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
  }, [prefs]);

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

  return (
    <div className="dock-root">
      <motion.div
        className="dock-bar"
        data-hit
        onMouseMove={(e) => mouseX.set(e.clientX)}
        onMouseLeave={() => mouseX.set(Infinity)}
        initial={{ y: 90, opacity: 0 }}
        animate={visible ? { y: 0, opacity: 1 } : {}}
        transition={{ type: 'spring', stiffness: 220, damping: 22 }}
      >
        <Grip />
        <motion.button
          className={`dock-partner ${presence}`}
          onClick={() => bus({ t: 'open', page: 'home' })}
          whileHover={{ y: -3 }}
          whileTap={{ scale: 0.94 }}
          title={presence === 'solo' ? 'Not paired yet' : presence === 'on' ? `${partnerName} is here` : `${partnerName} is away`}
        >
          <span className={`dot ${presence === 'on' ? 'on' : presence === 'off' ? '' : 'wait'}`} />
          <span className="dock-partner-name">{presence === 'solo' ? 'Pair up' : partnerName}</span>
          {partner?.data.status && presence !== 'solo' && <span className="dock-partner-status">{statusLabel(partner.data.status)}</span>}
        </motion.button>
        <div className="dock-sep" />
        {NAV.map((n) => (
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

        {/* walkie */}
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
  const drag = useRef<{ x: number; y: number } | null>(null);
  return (
    <div
      className="dock-grip"
      title="Drag to move"
      onPointerDown={(e) => {
        (e.target as HTMLElement).setPointerCapture(e.pointerId);
        drag.current = { x: e.screenX, y: e.screenY };
      }}
      onPointerMove={(e) => {
        if (!drag.current) return;
        const dx = e.screenX - drag.current.x;
        const dy = e.screenY - drag.current.y;
        if (dx || dy) {
          ld.dockMove(dx, dy);
          drag.current = { x: e.screenX, y: e.screenY };
        }
      }}
      onPointerUp={() => {
        drag.current = null;
        ld.dockMoved();
      }}
    >
      <i />
      <i />
      <i />
    </div>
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
