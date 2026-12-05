import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { OverlayEngine, type ScreenInfo, type Activity } from './engine/overlay';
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
  sendLive,
} from '../lib/api';
import { play, applyVolumes } from '../lib/sfx';
import { iconPath, toyDef } from '../lib/sprites';
import { trinketById } from '../lib/trinkets';
import { flagLabel, myTz, wxFeel } from '../lib/couple';
import { todayKey } from '../lib/time';
import { CatMenu, ClockBadge, DeskLetter, FoundGift, Parcel, type CatAction, type Found } from './CoupleBits';
import type { MailItem } from './engine/overlay';
import type { BowlsRec, CatHome, CoupleInfo, DatePlan, FocusRec, GameRec, Gift, Note, PetData, Person, Photo, PlayerState, Rec, Toy, LiveMsg } from '@shared/types';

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
  const [found, setFound] = useState<Found | null>(null);
  const [party, setParty] = useState<{ title: string; sub: string } | null>(null);
  const [shownParcels, setShownParcels] = useState<string[]>([]);
  const parcelX = useRef(new Map<string, number>());
  const deskX = useRef(new Map<string, number>());
  const deliveredSeen = useRef(new Set<string>());
  const [catMenu, setCatMenu] = useState<{ x: number; y: number; key: number } | null>(null);
  // while the care menu is open the whole screen listens, so a click anywhere else closes it
  const menuOpen = useRef(false);
  menuOpen.current = !!catMenu;
  const [deskGone, setDeskGone] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem('ld-desk-gone') || '[]');
    } catch {
      return [];
    }
  });
  const id = useIdentity();
  const status = useStatus();
  const [prefs] = usePrefs();
  const pet = useRecord<PetData>('pet', 'main');
  const { recs: toys } = useCollection<Toy>('toys');
  const player = useRecord<PlayerState>('couple', 'player');
  const catHome = useRecord<CatHome>('couple', 'cat');
  const bowls = useRecord<BowlsRec>('couple', 'bowls');
  const meRec = useRecord<Person>('people', id?.deviceId ?? '_');
  const partnerRec = useRecord<Person>('people', id?.partnerId ?? '_');
  const focusRec = useRecord<FocusRec>('couple', 'focus');
  const coupleRec = useRecord<CoupleInfo>('couple', 'main');
  const { recs: dates } = useCollection<DatePlan>('dates');
  const { recs: gifts } = useCollection<Gift>('gifts');
  const { recs: notes } = useCollection<Note>('notes');
  const laserRef = useRef(false);
  const interactive = useRef(false);
  const [scaring, setScaring] = useState(false);
  const partnerName = id?.partnerName || 'Your partner';

  // a fullscreen game or film: toasts wait until it is over
  const heldToasts = useRef<Omit<ToastItem, 'id'>[]>([]);
  const toast = (t: Omit<ToastItem, 'id'>) => {
    const q = engine.current?.quiet();
    if (q === 'full' || q === 'watch') {
      heldToasts.current = [...heldToasts.current.slice(-2), t];
      return;
    }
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
      planeOpened: (text) => {
        const name = getIdentity()?.partnerName || 'your partner';
        toast({ title: `A paper plane from ${name}`, body: text, icon: 'letter' });
      },
      scare: (on) => {
        setScaring(on);
        interactive.current = on;
        bus({ t: 'overlay-interactive', on });
        document.body.style.cursor = on ? 'none' : '';
      },
      grewUp: (stage) => {
        const cat = getCached<PetData>('pet', 'main')?.data.name || 'The cat';
        play('levelUp');
        e.fx.emit('confetti', e.catScreen.x, e.catScreen.top, 50, { spread: 3 });
        const body = stage === 'teen' ? 'Gangly legs, big ears, endless energy.' : stage === 'adult' ? 'All grown up. You raised it well.' : 'A wise old cat now. Extra naps are earned.';
        toast({ title: `${cat} is ${stage === 'adult' ? 'an adult' : stage === 'elder' ? 'an elder' : 'a teen'} now`, body, icon: 'cat', page: 'cat' });
      },
      catTravel: (ev, secs) => {
        const name = getIdentity()?.partnerName || 'your partner';
        const cat = getCached<PetData>('pet', 'main')?.data.name || 'The cat';
        if (ev === 'left') toast({ title: `${cat} went to see ${name}`, body: 'Call it back from the dock any time.', icon: 'cat' });
        if (ev === 'refused') {
          play('toggleOff');
          toast({ title: `${cat} is dizzy from all the running`, body: `Too much back and forth. Try again in ${secs ?? 30} seconds.`, icon: 'cat' });
        }
        if (ev === 'lost') toast({ title: `${cat} came back`, body: `It could not reach ${name}'s screen. The connection may have dropped.`, icon: 'cat' });
        if (ev === 'nocome') toast({ title: `${cat} did not come`, body: `It may be napping or busy on ${name}'s screen. Try again in a moment.`, icon: 'cat' });
        if (ev === 'wandered') toast({ title: `${cat} wandered off to see ${name}`, body: 'It was feeling a bit left alone. Call it back from the dock.', icon: 'cat' });
        if (ev === 'wanderIn') toast({ title: `${cat} wandered over to you`, body: `It got lonely at ${name}'s. Give it a pat?`, icon: 'cat' });
                if (ev === 'flung') toast({ title: `Wheee! ${cat} flew over to ${name}`, body: 'Call it back from the dock, or have them throw it back.', icon: 'cat' });
        if (ev === 'flungIn') toast({ title: `${cat} came flying in`, body: `${name} threw it over to you.`, icon: 'cat' });
                if (ev === 'busy') toast({ title: `${cat} needs a breather`, body: 'It has been called back and forth too often.', icon: 'cat' });
      },
      toyThrown: (kind) => {
        const name = getIdentity()?.partnerName || 'your partner';
        toast({ title: `Sent over to ${name}`, body: `The ${toyDef(kind as Toy['kind'])?.label.toLowerCase() ?? kind} is on their screen now.`, icon: 'cat' });
      },
            favourite: (who) => {
        const cat = getCached<PetData>('pet', 'main')?.data.name || 'The cat';
        const mine = who === getIdentity()?.deviceId;
        const name = getIdentity()?.partnerName || 'your partner';
        play(mine ? 'levelUp' : 'notify');
        toast({ title: mine ? `You are ${cat}'s favourite now` : `${cat}'s favourite is ${name} now`, body: mine ? 'All that care paid off. Keep it up, it fades if you stop.' : 'Feed, pet and play with it to win it back.', icon: 'heart', page: 'cat' });
      },
      mailDrop: (c, x) => {
        ld.patch(c.col, c.id, { deliveredAt: Date.now() });
        deskX.current.set(c.id, x);
        parcelX.current.set(c.id, x);
        const cat = getCached<PetData>('pet', 'main')?.data.name || 'The cat';
        const name = getIdentity()?.partnerName || 'your partner';
        const what = c.kind === 'letter' ? 'a letter' : c.kind === 'file' ? 'a file' : 'a parcel';
        toast({ title: `${cat} brought you ${what} from ${name}`, body: 'It is on your desktop. Click it to open.', icon: c.kind === 'letter' ? 'letter' : 'heart' });
      },
      mailPicked: (item) => {
        const cat = getCached<PetData>('pet', 'main')?.data.name || 'The cat';
        const name = getIdentity()?.partnerName || 'your partner';
        const what = item.kind === 'letter' ? 'your letter' : item.kind === 'file' ? 'your file' : 'your parcel';
        toast({ title: `${cat} picked up ${what}`, body: `Off to ${name}'s screen with it.`, icon: 'cat' });
      },
      catMenu: (at) => {
        play('pop');
        setCatMenu({ ...at, key: Date.now() });
      },
      hugSign: () => {
        const me = getIdentity()?.deviceId ?? '';
        sendLive({ t: 'tap', kind: 'hug', by: me });
        play('hug');
        localStorage.setItem('ld-last-tap', String(Date.now()));
        toast({ title: `You sent ${getIdentity()?.partnerName || 'them'} a hug`, icon: 'hug' });
      },
      foundGift: (item, x) => {
        setFound({ item, x, key: Date.now() });
        play('sparkle');
      },
      nudged: (kind) => {
        const cat = getCached<PetData>('pet', 'main')?.data.name || 'The cat';
        const name = getIdentity()?.partnerName || 'your partner';
        if (kind === 'break') toast({ title: `${cat} brought you some water`, body: 'An hour and a half at the computer. Stretch, and have a sip.', icon: 'cat' });
        if (kind === 'breakBoth') toast({ title: `Break time for both of you`, body: `You and ${name} have both been at it for 90 minutes. Stretch together?`, icon: 'heart' });
        if (kind === 'late') toast({ title: `${cat} is yawning at you both`, body: `It is very late for you and ${name}. Say goodnight?`, icon: 'moon' });
        if (kind === 'letter') toast({ title: `${cat} misses ${name}`, body: 'Nobody has written today. A letter, or a tap on the heart?', icon: 'letter', page: 'letters' });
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
    // what the computer is doing: fullscreen, calls, a busy CPU, new downloads
    const applySense = (s: any) => {
      if (!s) return;
      e.setSense(s);
      const q = e.quiet();
      if (q !== 'full' && q !== 'watch' && heldToasts.current.length) {
        const held = heldToasts.current;
        heldToasts.current = [];
        held.forEach((t, i) => setTimeout(() => toast(t), 400 + i * 700));
      }
    };
    ld.sense?.().then(applySense);
    const offSense = ld.onSense ? ld.onSense(applySense) : () => {};
    const offDl = ld.onDownload ? ld.onDownload((d: any) => d && e.download(d)) : () => {};
    const offPower = ld.onPower ? ld.onPower((ev: string) => e.power(ev)) : () => {};
    // Greet only real arrivals: a connection that blips for a few seconds is not news.
    let downAt = 0;
    let greetTimer: number | null = null;
    const offPartner = ld.onPartner((on: boolean) => {
      if (!on) {
        downAt = Date.now();
        setPartnerHold(false);
        if (greetTimer) clearTimeout(greetTimer);
        // still gone after a few seconds (not just a blip): wave goodbye
        greetTimer = window.setTimeout(() => e.partnerLeft(), 6000);
        return;
      }
      if (greetTimer) clearTimeout(greetTimer);
      const wasAwayLong = !downAt || Date.now() - downAt > 20_000;
      if (!wasAwayLong) return;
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
      offSense();
      offDl();
      offPower();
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
  useEffect(() => engine.current?.setBowls(bowls), [bowls]);
  useEffect(() => engine.current?.setToys(toys), [toys]);
  useEffect(() => {
    if (engine.current) engine.current.musicOn = !!player?.data.playing;
  }, [player?.data.playing]);
  useEffect(() => {
    if (engine.current) engine.current.climb = prefs.climbWindows !== false;
  }, [prefs.climbWindows]);
  useEffect(() => {
    if (engine.current) engine.current.deskLife = prefs.deskLife !== false;
  }, [prefs.deskLife]);

  // ---- sharing roughly what you are doing (only if switched on) --------------------
  const shareRef = useRef(!!prefs.shareActivity);
  shareRef.current = !!prefs.shareActivity;
  const actTimer = useRef<number | null>(null);
  const writeActivity = (a: Activity) => {
    const me = getIdentity()?.deviceId;
    if (!me) return;
    const cur = getCached<Person>('people', me)?.data;
    if ((cur?.activity ?? null) === a) return;
    ld.patch('people', me, { activity: a, activityAt: Date.now() });
  };
  useEffect(() => {
    const e = engine.current;
    if (!e) return;
    e.cb.activity = (a) => {
      if (actTimer.current) clearTimeout(actTimer.current);
      if (!shareRef.current) return;
      // only once it has stuck for a bit, so alt-tabbing does not spam the partner
      actTimer.current = window.setTimeout(() => shareRef.current && writeActivity(a), a ? 20_000 : 8000);
    };
  }, []);
  useEffect(() => {
    const e = engine.current;
    if (!id?.deviceId) return;
    writeActivity(prefs.shareActivity && e ? e.activity() : null);
  }, [prefs.shareActivity, id?.deviceId]);
  useEffect(() => {
    const e = engine.current;
    if (!e) return;
    const p = partnerRec?.data;
    e.partnerTz = p?.tz;
    e.partnerActivity = p?.activity && Date.now() - (p.activityAt ?? 0) < 6 * 3_600_000 ? p.activity : null;
  }, [partnerRec?.data.activity, partnerRec?.data.activityAt, partnerRec?.data.tz]);
  useEffect(() => {
    if (engine.current) engine.current.dockSide = prefs.dock?.edge === 'right' ? 'right' : 'bottom';
  }, [prefs.dock?.edge]);

  // ---- where each of us is: time zone and weather -----------------------------------
  useEffect(() => {
    if (!id?.deviceId || !meRec) return;
    const tz = myTz();
    if (meRec.data.tz !== tz) ld.patch('people', id.deviceId, { tz });
  }, [id?.deviceId, meRec?.data.tz, !!meRec]);
  const lat = meRec?.data.lat;
  const lon = meRec?.data.lon;
  useEffect(() => {
    if (!id?.deviceId || lat == null || lon == null) return;
    const get = () =>
      ld.weather(lat, lon).then((wx: any) => {
        if (wx) ld.patch('people', id.deviceId, { wx });
      });
    const last = getCached<Person>('people', id.deviceId)?.data.wx?.at ?? 0;
    const first = setTimeout(get, Date.now() - last > 25 * 60_000 ? 3000 : 25 * 60_000 - (Date.now() - last));
    const i = setInterval(get, 30 * 60_000);
    return () => {
      clearTimeout(first);
      clearInterval(i);
    };
  }, [id?.deviceId, lat, lon]);
  useEffect(() => {
    if (engine.current) engine.current.weather = wxFeel(meRec?.data.wx);
  }, [meRec?.data.wx]);

  // ---- status flags ---------------------------------------------------------------------
  // Your own status changes what the cat does with you (glasses while you study,
  // headphones while you game, naps while you are away, cuddles when you need a
  // hug). Your partner's "Need hugs" shows as a sign you can click to hug them.
  const live = (p?: Person) => {
    if (!p?.flag) return null;
    const age = Date.now() - (p.flagAt ?? 0);
    return age < (p.flag === 'hugs' ? 3 : 12) * 3_600_000 ? p.flag : null;
  };
  const pFlag = id?.partnerId ? live(partnerRec?.data) : null;
  const myFlag = live(meRec?.data);
  const pFlagAt = partnerRec?.data.flagAt ?? 0;
  const prevFlag = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    const e = engine.current;
    if (e) {
      e.partnerFlag = pFlag;
      e.partnerName = partnerName;
      e.hugAnswered = false;
    }
    if (prevFlag.current !== undefined && pFlag && pFlag !== prevFlag.current) {
      const extra = { studying: 'Maybe keep the taps quiet for a bit.', gaming: 'They are in a game right now.', eating: 'Grabbing something to eat.', hugs: 'Click the little sign next to the cat to send one.', afk: 'They stepped away for a bit.' }[pFlag];
      toast({ title: `${partnerName}: ${flagLabel(pFlag)}`, body: extra, icon: pFlag === 'hugs' ? 'hug' : 'cat' });
    }
    prevFlag.current = pFlag;
  }, [pFlag, pFlagAt, partnerName]);
  const prevMine = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (engine.current) engine.current.myFlag = myFlag;
    if (prevMine.current !== undefined && myFlag && myFlag !== prevMine.current) {
      const cat = pet?.data.name || 'The cat';
      const e = engine.current;
      // asking for hugs really does bring the cat over when it is on the partner's screen
      const away = !!e && !e.hasCat && e.connected;
      if (myFlag === 'hugs' && away) e!.callCat();
      const hugs = away ? `${cat} is on its way over for a cuddle. ${partnerName} sees a sign asking for a hug.` : `${cat} will snuggle up close. ${partnerName} sees a sign asking for a hug.`;
      const what = { studying: `${cat} put on its reading glasses and will keep things calm.`, gaming: `${cat} grabbed its headphones.`, eating: `${cat} is having a snack with you.`, hugs, afk: `${cat} will nap until you are back.` }[myFlag];
      toast({ title: flagLabel(myFlag) ?? 'Status set', body: what, icon: 'cat' });
    }
    prevMine.current = myFlag;
  }, [myFlag]);

  // ---- focus together ---------------------------------------------------------------------
  const focus = focusRec?.data;
  const focusOn = !!focus && focus.state === 'running' && Date.now() < focus.startAt + focus.mins * 60_000;
  useEffect(() => {
    if (engine.current) engine.current.focus = focusOn;
  }, [focusOn]);
  useEffect(() => {
    if (!focus) return;
    if (focus.state === 'running') {
      const left = focus.startAt + focus.mins * 60_000 - Date.now();
      if (left <= 0) {
        ld.patch('couple', 'focus', { state: 'done', endedAt: Date.now() });
        return;
      }
      const t = setTimeout(() => ld.patch('couple', 'focus', { state: 'done', endedAt: Date.now() }), left + 200);
      return () => clearTimeout(t);
    }
    // finished or stopped: say so once
    const key = `${focus.startAt}:${focus.state}`;
    if (localStorage.getItem('ld-focus-seen') === key) return;
    localStorage.setItem('ld-focus-seen', key);
    if (Date.now() - (focus.endedAt ?? 0) > 10 * 60_000) return;
    const cat = pet?.data.name || 'The cat';
    if (focus.state === 'done') {
      engine.current?.focusReward();
      play('levelUp');
      toast({ title: `${focus.mins} minutes of focus, done`, body: id?.partnerId ? `You stayed with it together. ${cat} is proud of you both (+40 XP).` : `${cat} is proud of you (+40 XP).`, icon: 'star' });
    } else {
      const who = focus.endedBy === id?.deviceId ? 'You' : partnerName;
      play('toggleOff');
      toast({ title: `${who} ended the focus session early`, body: 'No bonus this time. Try again when you are ready.', icon: 'cat' });
    }
  }, [focus?.state, focus?.startAt]);

  // ---- countdowns that reach zero, and the anniversary ---------------------------------------
  useEffect(() => {
    const check = () => {
      const seen: string[] = JSON.parse(localStorage.getItem('ld-celebrated') || '[]');
      const now = Date.now();
      let hit: { key: string; title: string; sub: string } | null = null;
      for (const d of dates) {
        if (d.data.at <= now && now - d.data.at < 12 * 3_600_000 && !seen.includes(d.id)) hit = { key: d.id, title: d.data.title, sub: d.data.place ? `It's time. ${d.data.place}` : "It's time!" };
      }
      const ann = coupleRec?.data.anniversary;
      if (!hit && ann && ann.slice(5) === todayKey().slice(5) && ann < todayKey()) {
        const key = `anniv:${todayKey().slice(0, 4)}`;
        const years = Number(todayKey().slice(0, 4)) - Number(ann.slice(0, 4));
        if (!seen.includes(key)) hit = { key, title: 'Happy anniversary', sub: `${years} year${years === 1 ? '' : 's'} together today` };
      }
      if (!hit) return;
      localStorage.setItem('ld-celebrated', JSON.stringify([...seen, hit.key].slice(-100)));
      engine.current?.celebrate();
      setParty({ title: hit.title, sub: hit.sub });
      setTimeout(() => setParty(null), 7000);
    };
    check();
    const i = setInterval(check, 20_000);
    return () => clearInterval(i);
  }, [dates, coupleRec?.data.anniversary]);

  // ---- a gentle nudge in the evening if nobody has written or tapped today --------------------
  useEffect(() => {
    const check = () => {
      const me = getIdentity()?.deviceId;
      if (!getIdentity()?.partnerId || !me || new Date().getHours() < 18) return;
      const day = todayKey();
      if (localStorage.getItem('ld-nudge-day') === day) return;
      const start = new Date().setHours(0, 0, 0, 0);
      const wrote = notes.some((n) => n.data.by === me && n.data.at >= start);
      const tapped = Number(localStorage.getItem('ld-last-tap') || 0) >= start;
      if (wrote || tapped) return;
      localStorage.setItem('ld-nudge-day', day);
      engine.current?.nudge('letter');
    };
    const i = setInterval(check, 5 * 60_000);
    return () => clearInterval(i);
  }, [notes]);

  // ---- parcels from the partner ---------------------------------------------------------------
  useEffect(() => {
    const me = id?.deviceId;
    if (!me) return;
    // a parcel shows once the cat has set it down (older ones have no delivery step)
    const incoming = gifts.filter((g) => g.data.to === me && g.data.from !== me && !g.data.openedAt && g.data.deliveredAt !== null).map((g) => g.id);
    const fresh = incoming.filter((gid) => !shownParcels.includes(gid));
    if (!fresh.length) return;
    const e = engine.current;
    for (const gid of fresh) {
      if (parcelX.current.has(gid)) continue;
      const nearCat = e && e.catVisible ? e.catScreen.x + (Math.random() < 0.5 ? -1 : 1) * 110 : innerWidth * (0.3 + Math.random() * 0.4);
      parcelX.current.set(gid, nearCat);
    }
    setShownParcels((l) => [...l, ...fresh].slice(-3));
    const legacy = fresh.filter((gid) => gifts.find((g) => g.id === gid)?.data.deliveredAt === undefined);
    if (legacy.length) {
      play('whoosh');
      toast({ title: legacy.length > 1 ? `${partnerName} sent you ${legacy.length} parcels` : `${partnerName} sent you a parcel`, body: 'It is waiting on your desktop.', icon: 'heart' });
    }
  }, [gifts, id?.deviceId]);

  // ---- the cat as the postie: what it still has to carry ----------------------------------
  const mailItems = useMemo(() => {
    const me = id?.deviceId;
    const partner = id?.partnerId;
    if (!me || !partner) return [] as (MailItem & { at: number })[];
    const out: (MailItem & { at: number })[] = [];
    for (const n of notes) {
      if (n.data.deliveredAt !== null) continue;
      // an older app on the other side reads it without a delivery: done
      if (n.data.seenAt) continue;
      if (n.data.by === me) out.push({ col: 'notes', id: n.id, kind: 'letter', dir: 'out', at: n.data.at });
      else if (n.data.by === partner) out.push({ col: 'notes', id: n.id, kind: 'letter', dir: 'in', at: n.data.at });
    }
    for (const g of gifts) {
      if (g.data.deliveredAt !== null || g.data.openedAt) continue;
      const kind = g.data.kind === 'file' ? 'file' : 'parcel';
      if (g.data.from === me && g.data.to === partner) out.push({ col: 'gifts', id: g.id, kind, dir: 'out', at: g.data.at });
      else if (g.data.to === me && g.data.from !== me) out.push({ col: 'gifts', id: g.id, kind, dir: 'in', at: g.data.at });
    }
    return out.sort((a, b) => a.at - b.at);
  }, [notes, gifts, id?.deviceId, id?.partnerId]);
  useEffect(() => engine.current?.setMail(mailItems), [mailItems]);
  // If the cat never gets to it (asleep somewhere, a bad connection), mail still
  // arrives after a few minutes: it slips in under the door.
  useEffect(() => {
    const check = () => {
      for (const m of mailItems) {
        if (m.dir !== 'in' || Date.now() - m.at < 6 * 60_000) continue;
        ld.patch(m.col, m.id, { deliveredAt: Date.now() });
        toast({ title: `${m.kind === 'letter' ? 'A letter' : m.kind === 'file' ? 'A file' : 'A parcel'} from ${partnerName} slipped in`, body: 'It is on your desktop.', icon: m.kind === 'letter' ? 'letter' : 'heart' });
      }
    };
    check();
    const i = setInterval(check, 20_000);
    return () => clearInterval(i);
  }, [mailItems, partnerName]);
  const deskLetters = useMemo(() => {
    const me = id?.deviceId;
    if (!me) return [];
    return notes
      .filter((n) => n.data.by !== me && typeof n.data.deliveredAt === 'number' && !n.data.seenAt && !deskGone.includes(n.id) && Date.now() - n.data.deliveredAt < 3 * 86_400_000)
      .sort((a, b) => a.data.at - b.data.at)
      .slice(-3);
  }, [notes, deskGone, id?.deviceId]);
  const dismissDesk = (nid: string) =>
    setDeskGone((l) => {
      const next = [...l, nid].slice(-60);
      localStorage.setItem('ld-desk-gone', JSON.stringify(next));
      return next;
    });

  // The cat mouths along to your partner's voice on the walkie.
  useEffect(
    () =>
      ld.onLiveBin((kind: string, bytes: Uint8Array) => {
        const e = engine.current;
        if (kind !== 'walkie-pcm' || !e) return;
        const n = Math.floor(bytes.byteLength / 2);
        const v = new DataView(bytes.buffer, bytes.byteOffset, n * 2);
        let sum = 0;
        for (let i = 0; i < n; i += 4) {
          const x = v.getInt16(i * 2, true) / 32768;
          sum += x * x;
        }
        const rms = Math.sqrt(sum / Math.max(1, n / 4));
        e.voiceLevel = Math.max(e.voiceLevel, Math.min(1, rms * 5));
      }),
    []
  );

  // The solo cat needs a pet record even before pairing.
  useEffect(() => {
    const t = setTimeout(() => {
      if (!getCached('pet', 'main') && engine.current?.authority) {
        ld.get('pet', 'main').then((r: any) => {
          if (!r)
            ld.patch('pet', 'main', {}, {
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
      const mine = getCached<Person>('people', getIdentity()?.deviceId ?? '')?.data;
      if (m.kind === 'hug' && mine?.flag === 'hugs') ld.patch('people', getIdentity()!.deviceId, { flag: null, flagAt: Date.now() });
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
    if (m.t === 'cat-deliver') e.deliver();
    if (m.t === 'tap-local') {
      e.applyTap(m.kind);
      e.credit(getIdentity()?.deviceId, 1);
      localStorage.setItem('ld-last-tap', String(Date.now()));
    }
    if (m.t === 'hold-local') {
      e.myHold = m.on;
      setMyHold(m.on);
    }
    if (m.t === 'show-polaroid') showPolaroid(m.photoId, getIdentity()?.deviceId ?? '');
    if (m.t === 'spawn-toy') spawnToy(m.kind);
    if (m.t === 'plane-local') engine.current?.planeOut();
    if (m.t === 'knock-local') {
      const e = engine.current;
      if (e) e.knockHere(e.partnerSide(), e.H * 0.5);
    }
    if (m.t === 'scare-local') {
      const ok = engine.current?.sendScare();
      if (!ok) toast({ title: 'The cat is out of reach', body: 'It is on the other screen and that computer is not connected.', icon: 'cat' });
    }
    if (m.t === 'tool') engine.current?.setTool(m.kind);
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
      // the partner's screen got our mail: let the sender know it arrived
      if ((rec.col === 'notes' || rec.col === 'gifts') && typeof rec.data.deliveredAt === 'number' && Date.now() - rec.data.deliveredAt < 30_000 && (rec.data.by === me || rec.data.from === me)) {
        const cat = getCached<PetData>('pet', 'main')?.data.name || 'The cat';
        const what = rec.col === 'notes' ? 'your letter' : rec.data.kind === 'file' ? 'your file' : 'your parcel';
        if (!deliveredSeen.current.has(rec.id)) {
          deliveredSeen.current.add(rec.id);
          toast({ title: `${cat} delivered ${what}`, body: `${name} has it now.`, icon: 'heart' });
        }
      }
      if (rec.col === 'notes') {
        const n = rec.data as Note;
        if (n.by !== me && fresh(n.at) && !n.seenAt && n.deliveredAt === null) {
          // the cat brings it over; just a heads-up for now
          const cat = getCached<PetData>('pet', 'main')?.data.name || 'The cat';
          play('notify');
          toast({ title: `${name} wrote you a letter`, body: `${cat} is bringing it over.`, icon: 'letter' });
        } else if (n.by !== me && fresh(n.at) && !n.seenAt && n.deliveredAt === undefined) {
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
    const id = getIdentity();
    const me = id?.deviceId ?? 'me';
    // food and treats go wherever the cat is (here, or over on the partner's
    // screen) so it can be fed from either side; toys and decor stay here
    const food = ['sushi', 'fish', 'cupcake', 'milk'].includes(kind);
    const there = food && !!e && !e.hasCat && e.connected && !!id?.partnerId;
    let x: number;
    if (there || !e) x = 0.25 + Math.random() * 0.5;
    else {
      const cx = e.catScreen.x / window.innerWidth;
      x = cx + (Math.random() < 0.5 ? -1 : 1) * (0.08 + Math.random() * 0.15);
      if (x < 0.05 || x > 0.95) x = cx - (x - cx);
    }
    ld.put('toys', Date.now().toString(36) + Math.random().toString(36).slice(2, 6), {
      kind: kind as Toy['kind'],
      x: Math.min(0.95, Math.max(0.05, x)),
      y: 0,
      permanent: false,
      by: me,
      at: Date.now(),
      screen: there ? id!.partnerId! : me,
    } satisfies Toy);
    if (there) toast({ title: `Sent over to ${partnerName}'s screen`, body: `${e!.pet.name} is there right now.`, icon: 'cat' });
  }

  function catAction(a: CatAction) {
    const e = engine.current;
    setCatMenu(null);
    if (!e) return;
    if (a === 'pet') e.petCat();
    if (a === 'feed') e.setTool('food');
    if (a === 'water') e.setTool('water');
    if (a === 'play') e.setTool('wand');
    if (a === 'brush') e.setTool('brush');
    if (a === 'bath') e.setTool('sponge');
    if (a === 'treat') e.setTool('treat');
    if (a === 'trick') e.trick();
    if (a === 'nap') e.nap();
    if (a === 'send' && !e.deliver()) toast({ title: `${e.pet.name} cannot go right now`, body: `${partnerName} needs to be online, and it cannot be mid-jump.`, icon: 'cat' });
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
      const hit = e.pointerMove(ev.clientX, ev.clientY) || overDom(ev.clientX, ev.clientY) || menuOpen.current;
      setInteractive(hit);
      // holding a tool: the tool is the cursor
      document.body.style.cursor = e.care.tool ? 'none' : hit && !overDom(ev.clientX, ev.clientY) ? 'grab' : '';
    };
    const down = (ev: MouseEvent) => {
      if (laserRef.current) {
        // right-click ends laser mode; a left click makes the dot flash
        if (ev.button === 2) ld.setLaser(false);
        else engine.current?.laserFlash();
        return;
      }
      if (overDom(ev.clientX, ev.clientY)) return;
      if (menuOpen.current) {
        // clicked away from the menu: just close it
        setCatMenu(null);
        return;
      }
      engine.current?.pointerDown(ev.clientX, ev.clientY, ev.button);
      document.body.style.cursor = 'grabbing';
    };
    const up = (ev: MouseEvent) => {
      if (laserRef.current) return;
      engine.current?.pointerUp(ev.clientX, ev.clientY);
      document.body.style.cursor = '';
    };
    const ctx = (ev: MouseEvent) => ev.preventDefault();
    const leave = () => engine.current?.cursorLeft();
    document.addEventListener('mouseleave', leave);
    window.addEventListener('mousemove', move);
    window.addEventListener('mousedown', down);
    window.addEventListener('mouseup', up);
    window.addEventListener('contextmenu', ctx);
    return () => {
      document.removeEventListener('mouseleave', leave);
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mousedown', down);
      window.removeEventListener('mouseup', up);
      window.removeEventListener('contextmenu', ctx);
    };
  }, []);

  const open = (page?: string, arg?: any) => page && bus({ t: 'open', page: page as any, arg });

  return (
    <div className={`ov ${scaring ? 'scaring' : ''}`}>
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
            <span className="laser-dot" /> Laser on.{' '}
            {status?.link === 'connected' && engine.current && !engine.current.hasCat ? `The cat is on ${partnerName}'s screen, so your dot shows there.` : 'Your cursor is the dot.'} Click the laser button, right-click, or press{' '}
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
        {prefs.clockBadge !== false && id?.partnerId && (
          <ClockBadge
            key="clock"
            me={meRec?.data}
            partner={partnerRec?.data}
            partnerName={partnerName}
            onHide={() => {
              ld.setPrefs({ clockBadge: false });
              toast({ title: 'Clock sign hidden', body: 'Turn it back on in Settings.', icon: 'settings', page: 'settings' });
            }}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {found && engine.current && (
          <FoundGift
            key={found.key}
            found={found}
            ground={engine.current.catScreen.ground}
            catName={pet?.data.name || 'The cat'}
            partnerName={id?.partnerId ? partnerName : null}
            onKeep={() => {
              const me = getIdentity()?.deviceId ?? 'me';
              ld.put('gifts', `g${Date.now().toString(36)}`, { kind: 'trinket', item: found.item, from: me, to: me, at: Date.now(), openedAt: Date.now() } satisfies Gift);
              play('success');
              toast({ title: `The ${trinketById(found.item).label} is on your shelf`, body: 'See everything it found on the cat page.', icon: 'star', page: 'cat' });
              setFound(null);
            }}
            onSend={() => {
              const me = getIdentity()?.deviceId ?? 'me';
              ld.put('gifts', `g${Date.now().toString(36)}`, { kind: 'trinket', item: found.item, from: me, to: getIdentity()?.partnerId ?? '', at: Date.now(), deliveredAt: null } satisfies Gift);
              const cat = pet?.data.name || 'The cat';
              play('whoosh');
              toast({ title: `${cat} will take it to ${partnerName}`, body: status?.link === 'connected' ? undefined : 'It goes over as soon as they are online.', icon: 'heart' });
              setFound(null);
            }}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {catMenu && (
          <CatMenu
            key={catMenu.key}
            x={catMenu.x}
            y={catMenu.y}
            catName={pet?.data.name || 'The cat'}
            partnerName={id?.partnerId && status?.link === 'connected' ? partnerName : null}
            onAction={catAction}
            onClose={() => setCatMenu(null)}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {engine.current &&
          deskLetters.map((n, i) => (
            <DeskLetter
              key={n.id}
              rec={n}
              x={deskX.current.get(n.id) ?? innerWidth * (0.4 + i * 0.08)}
              ground={engine.current!.catScreen.ground}
              from={partnerName}
              onOpen={() => {
                dismissDesk(n.id);
                play('letter');
                open('letters', n.id);
              }}
            />
          ))}
      </AnimatePresence>

      <AnimatePresence>
        {engine.current &&
          shownParcels.map((gid) => {
            const rec = gifts.find((g) => g.id === gid);
            if (!rec) return null;
            return (
              <Parcel
                key={gid}
                rec={rec}
                x={parcelX.current.get(gid) ?? innerWidth / 2}
                ground={engine.current!.catScreen.ground}
                from={partnerName}
                onOpened={() => setShownParcels((l) => l.filter((x) => x !== gid))}
              />
            );
          })}
      </AnimatePresence>

      <AnimatePresence>
        {party && (
          <motion.div
            className="ov-levelup ov-party"
            initial={{ opacity: 0, scale: 0.5, y: 40 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.8, y: -30 }}
            transition={{ type: 'spring', stiffness: 260, damping: 14 }}
          >
            <img className="px" src={iconPath('dates')} />
            <div>
              <b>{party.title}</b>
              <span>{party.sub}</span>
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
