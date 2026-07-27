import Matter from 'matter-js';
import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../auth/useAuth';
import { useCoupleChannel } from '../realtime/useCoupleChannel';
import { fetchPetData } from '../../lib/petStore';
import { fetchNeeds, applyStatDeltas, type PetNeeds } from '../../lib/needsStore';
import { fetchPins, addPin, removePin, updatePin } from '../../lib/pinsStore';
import { accessoryById, type Accessory } from '../../lib/wardrobe';
import { sandboxDef } from '../../lib/sandboxCatalog';
import { buildGifAtlas, staticSheet, atlasToSheet, loadImage, Animator, type Sheet } from '../../lib/sprite';
import { playMeow, playCrunch, playPop, playSparkle, playBoing, playSplash, resumeCatAudio } from '../../lib/catSounds';
import { playSound, SOUNDS } from '../../lib/sounds';
import type {
  PetPositionPayload,
  WardrobePayload,
  NeedsBroadcastPayload,
  LaserPayload,
  PolaroidPayload,
  PetBroadcastPayload,
  PetReactionPayload,
  NoteBroadcastPayload,
  ToyTransformPayload,
} from '../../../../shared/types';

// ── The pet, fully on the canvas + Matter.js engine (path A parity) ─────────
const POS_MS = 66;
const IDLE_MS = 90000;
const PET_GAIN = 30;
const JUMP_MS = 900;
const TRAP_MS = 3500; // how long the box/pickle/splash pose holds before the cat pops out
const TRAP_COOLDOWN = 6000; // after popping out, don't re-spring the same trap for a bit

interface Toy {
  id: string;
  pinId?: string;
  body: Matter.Body;
  emoji: string;
  handled: boolean;
  floats: boolean;
  persisting?: boolean;
  nextInteract?: number; // cooldown so the cat replays with a toy (yarn)
  swats?: number; // how many times the cat has batted this toy (yarn → unravels)
  userDragged?: boolean; // a person just dragged it → persist its resting spot once
}
interface Polaroid {
  id: string;
  img: HTMLImageElement;
  x: number;
  y: number;
}

export default function PetCanvas() {
  const { profile } = useAuth();
  const [accessory, setAccessory] = useState<string | null>(null);

  // Full mirror of the partner's cat: position (x/y normalized 0..1), facing,
  // motion state + when it arrived. The follower puppets ALL of this (not just x)
  // so it shows the right walk/jump/drag/fall sprite instead of a static picture
  // sliding around.
  const mirrorRef = useRef<{ x: number; y: number; facingLeft: boolean; state: PetPositionPayload['state']; at: number } | null>(null);
  // Until when the partner is actively hands-on (dragging/flinging) — while set,
  // WE yield authority even if we're the default driver, so their drag wins.
  const remoteHandsOnRef = useRef(0);
  const needsRef = useRef<PetNeeds | null>(null);
  const laserRef = useRef<{ x: number; y: number } | null>(null);
  const heartRef = useRef<{ text: string; until: number } | null>(null);
  const polaroidsRef = useRef<Polaroid[]>([]);
  const pinsDirtyRef = useRef(true);
  const trapReqRef = useRef<PetReactionPayload | null>(null);
  const napReqRef = useRef(false); // partner's cat curled up on a pillow → we nap too
  const zoomReqRef = useRef(false); // partner's cat ate ice cream → zoomies here too
  const commandReqRef = useRef<string | null>(null); // partner clicked a toy → send the cat to that pin
  const toyMoveReqRef = useRef<ToyTransformPayload[]>([]);
  const wakeRef = useRef<() => void>(() => {});
  const petNameRef = useRef('Kitty');
  const catSizeRef = useRef(74);
  const bottomOffsetRef = useRef(-15);

  const handlePolaroid = (p: PolaroidPayload) => {
    if (p.remove) polaroidsRef.current = polaroidsRef.current.filter((q) => q.id !== p.id);
    else if (p.dataUrl) {
      const img = new Image();
      img.src = p.dataUrl;
      polaroidsRef.current = [...polaroidsRef.current.filter((q) => q.id !== p.id), { id: p.id, img, x: p.x, y: p.y }];
    } else polaroidsRef.current = polaroidsRef.current.map((q) => (q.id === p.id ? { ...q, x: p.x, y: p.y } : q));
  };

  const {
    sendPetPosition,
    sendPetInteraction,
    sendNeedsUpdate,
    sendLaser,
    sendPinsChanged,
    sendPolaroid,
    sendPetReaction,
    sendToyTransform,
    partnerPresent,
  } = useCoupleChannel(
    profile?.id,
    profile?.partner_id ?? undefined,
    {
      onPetPosition: (p: PetPositionPayload) => {
        if (p.actorId === profile?.id) return;
        mirrorRef.current = { x: p.x, y: p.y, facingLeft: p.facingLeft, state: p.state, at: performance.now() };
        // A hands-on state means the partner grabbed the cat — yield to them.
        if (p.state === 'drag' || p.state === 'fling' || p.state === 'fall') remoteHandsOnRef.current = performance.now() + 1500;
        if (p.state !== 'sleep') wakeRef.current();
      },
      onWardrobe: (p: WardrobePayload) => setAccessory(p.accessory),
      onNeedsUpdate: (p: NeedsBroadcastPayload) =>
        (needsRef.current = { fullness: p.fullness, happiness: p.happiness, energy: p.energy, thirst: p.thirst, experience: p.experience, stage: p.stage, updated_at: p.updatedAt }),
      onPetInteraction: (p: PetBroadcastPayload) => {
        heartRef.current = { text: `${p.actorName} ${p.interactionType === 'feed' ? 'fed' : 'petted'} ${petNameRef.current}`, until: performance.now() + 2600 };
        playMeow();
        wakeRef.current();
      },
      onLaser: (p: LaserPayload) => {
        if (p.actorId === profile?.id) return;
        laserRef.current = p.active ? { x: p.x, y: p.y } : null;
        if (p.active) wakeRef.current();
      },
      onPinsChanged: () => {
        pinsDirtyRef.current = true;
        wakeRef.current();
      },
      onPolaroid: (p: PolaroidPayload) => handlePolaroid(p),
      onPetReaction: (p: PetReactionPayload) => {
        if (p.action === 'release') {
          // Partner freed a trapped cat — the loop clears the matching trap.
          trapReqRef.current = p;
          wakeRef.current();
          return;
        }
        if (p.action === 'zoom') {
          // Partner's cat ate ice cream — the authority runs the zoomies here too.
          zoomReqRef.current = true;
          wakeRef.current();
          return;
        }
        if (p.action === 'command') {
          // Partner clicked a toy — the authority sends the cat over to it.
          commandReqRef.current = p.pinId;
          wakeRef.current();
          return;
        }
        heartRef.current = { text: p.bubble, until: performance.now() + 2600 };
        if (p.trap) trapReqRef.current = p;
        if (p.action === 'nest') napReqRef.current = true; // partner tucked the cat in
        playMeow();
        wakeRef.current();
      },
      onToyTransform: (p: ToyTransformPayload) => {
        if (p.actorId === profile?.id) return;
        toyMoveReqRef.current.push(p);
        wakeRef.current();
      },
      onNoteSent: (p: NoteBroadcastPayload) => {
        heartRef.current = { text: `💌 ${p.senderName}: ${p.content}`, until: performance.now() + 6000 };
        playSound(SOUNDS.NOTIFICATION);
        wakeRef.current();
      },
    },
    { trackPresence: true }
  );

  // The "default driver" (stable authority) runs the roaming AI when nobody is
  // hands-on: the lower UUID, or ourselves when alone. Either partner can seize
  // temporary control by grabbing the cat (see iControl in the loop).
  const isDefaultDriver = !partnerPresent || !profile?.partner_id || (!!profile && profile.id < profile.partner_id);

  const driverRef = useRef(true);
  driverRef.current = isDefaultDriver;
  const partnerPresentRef = useRef(false);
  partnerPresentRef.current = partnerPresent;
  const accessoryRef = useRef<string | null>(null);
  accessoryRef.current = accessory;
  const profileRef = useRef(profile);
  profileRef.current = profile;
  const sendRef = useRef({ sendPetPosition, sendLaser, sendPolaroid, sendPetInteraction, sendNeedsUpdate, sendPinsChanged, sendPetReaction, sendToyTransform });
  sendRef.current = { sendPetPosition, sendLaser, sendPolaroid, sendPetInteraction, sendNeedsUpdate, sendPinsChanged, sendPetReaction, sendToyTransform };

  useEffect(() => {
    if (!profile?.partner_id) return;
    fetchPetData(profile.id, profile.partner_id).then((d) => {
      setAccessory(d.accessory);
      petNameRef.current = d.pet_name;
    });
    fetchNeeds(profile.id, profile.partner_id).then((n) => (needsRef.current = n));
  }, [profile]);

  useEffect(() => {
    window.api.getPetSettings().then((s: any) => {
      catSizeRef.current = s.catSize ?? 74;
      bottomOffsetRef.current = s.bottomOffset ?? -15;
    });
    return window.api.onPetSettingsChanged((s: any) => {
      catSizeRef.current = s.catSize ?? 74;
      bottomOffsetRef.current = s.bottomOffset ?? -15;
    });
  }, []);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const bubbleRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current!;
    const ctx = canvas.getContext('2d')!;
    let disposed = false;

    const dpr = window.devicePixelRatio || 1;
    const resize = () => {
      canvas.width = window.innerWidth * dpr;
      canvas.height = window.innerHeight * dpr;
      canvas.style.width = window.innerWidth + 'px';
      canvas.style.height = window.innerHeight + 'px';
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize);

    const W = () => window.innerWidth;
    const H = () => window.innerHeight;
    const feetY = () => H() - bottomOffsetRef.current; // where the cat's feet rest
    const engine = Matter.Engine.create({ gravity: { x: 0, y: 1.1 } });
    const ground = Matter.Bodies.rectangle(W() / 2, H() + 22, W() * 3, 60, { isStatic: true, friction: 0.9, label: 'ground' });
    const leftW = Matter.Bodies.rectangle(-30, H() / 2, 60, H() * 3, { isStatic: true });
    const rightW = Matter.Bodies.rectangle(W() + 30, H() / 2, 60, H() * 3, { isStatic: true });
    // Collision groups: the cat only collides with the ground/walls, never with
    // toys (so it can walk straight through a pile of treats to eat them all).
    const CAT_MASK = { category: 0x0002, mask: 0x0001 };
    const TOY_MASK = { category: 0x0004, mask: 0x0001 | 0x0004 };
    const cat = Matter.Bodies.rectangle(W() * 0.3, feetY() - 30, 52, 42, { friction: 0.02, frictionAir: 0.02, restitution: 0.1, inertia: Infinity, label: 'cat', collisionFilter: CAT_MASK });
    Matter.Composite.add(engine.world, [ground, leftW, rightW, cat]);
    const catBottom = () => cat.position.y + 21;

    const sheets: Record<string, Sheet | null> = {};
    buildGifAtlas('./sprites/pixel_cat.gif').then((a) => (sheets.walk = atlasToSheet(a, 4))).catch(() => {});
    buildGifAtlas('./sprites/pixel_cat_sleeping.gif').then((a) => (sheets.sleep = atlasToSheet(a, 2))).catch(() => {});
    staticSheet('./sprites/pixel_cat_sit.png').then((s) => (sheets.sit = s)).catch(() => {});
    staticSheet('./sprites/pixel_cat_jumping.png').then((s) => (sheets.jump = s)).catch(() => {});
    staticSheet('./sprites/pixel_cat_drag.png').then((s) => (sheets.drag = s)).catch(() => {});
    const trapSheets: Record<string, Sheet | null> = {};
    staticSheet('./sprites/pixel_catbox.png').then((s) => (trapSheets['📦'] = s)).catch(() => {});
    staticSheet('./sprites/pixel_cat_startled.png').then((s) => (trapSheets['🥒'] = s)).catch(() => {});
    staticSheet('./sprites/pixel_cat_wet.png').then((s) => (trapSheets['💦'] = s)).catch(() => {});
    staticSheet('./sprites/pixel_cat_warming.png').then((s) => (trapSheets['🔥'] = s)).catch(() => {});
    const anim = new Animator({ image: new Image(), frameW: 1, frameH: 1, frames: 1, fps: 1 });

    const accImgs: Record<string, HTMLImageElement> = {};
    import('../../lib/wardrobe').then(({ ACCESSORIES }) =>
      ACCESSORIES.forEach((a: Accessory) => a.icon && loadImage(a.icon).then((img) => (accImgs[a.id] = img)).catch(() => {}))
    );

    const toyImgs: Record<string, HTMLImageElement> = {};
    const loadToyImg = (emoji: string) => {
      const def = sandboxDef(emoji);
      if (def?.icon && !toyImgs[emoji]) loadImage(def.icon).then((img) => (toyImgs[emoji] = img)).catch(() => {});
    };
    const toys: Toy[] = [];
    const removeToy = (t: Toy) => {
      Matter.Composite.remove(engine.world, t.body);
      const i = toys.indexOf(t);
      if (i >= 0) toys.splice(i, 1);
    };

    // Only the YARN stays bouncy (it's meant to be batted around). Everything
    // else barely bounces so it settles fast and the cat can interact right away
    // instead of chasing a ball that's still ricocheting around.
    const toyRestitution = (emoji: string) => (emoji === '🧶' ? 0.72 : 0.1);
    const toyFriction = (emoji: string) => (emoji === '🧶' ? 0.05 : 0.35); // grippier = stops rolling quickly

    // Falling drop (local); becomes a shared pin once it settles.
    const dropToy = (emoji: string, x: number) => {
      loadToyImg(emoji);
      const floats = !!sandboxDef(emoji)?.floats;
      const body = Matter.Bodies.circle(x, floats ? feetY() - H() * 0.35 : 40, 16, { restitution: toyRestitution(emoji), friction: toyFriction(emoji), frictionAir: 0.01, collisionFilter: TOY_MASK });
      Matter.Composite.add(engine.world, body);
      toys.push({ id: `${Date.now()}-${Math.random().toString(36).slice(2, 5)}`, body, emoji, handled: false, floats });
      playPop();
    };

    const createRestingToy = (pin: { id: string; emoji: string; x: number; y: number }) => {
      loadToyImg(pin.emoji);
      const floats = !!sandboxDef(pin.emoji)?.floats;
      const body = Matter.Bodies.circle(pin.x * W(), pin.y * H(), 16, { restitution: toyRestitution(pin.emoji), friction: toyFriction(pin.emoji), frictionAir: 0.01, collisionFilter: TOY_MASK });
      // Rest static: a resting toy only ever moves when the local cat swats it or
      // a user drags it (both un-static it), so the two clients never diverge.
      Matter.Body.setStatic(body, true);
      Matter.Composite.add(engine.world, body);
      toys.push({ id: pin.id, pinId: pin.id, body, emoji: pin.emoji, handled: false, floats });
    };

    // Broadcast a toy's live position to the partner (throttled per-toy) so their
    // identical toy tracks it as the cat bats it around or a user drags it.
    // `persist` writes the resting spot to the DB — reserved for deliberate user
    // drags; a cat batting yarn settles constantly and must NOT hammer the DB.
    const toyBroadcastAt: Record<string, number> = {};
    const broadcastToyMove = (t: Toy, settled: boolean, persist = false) => {
      const p = profileRef.current;
      if (!p?.partner_id || !t.pinId || !partnerPresentRef.current) return;
      const now = performance.now();
      if (!settled && now - (toyBroadcastAt[t.pinId] ?? 0) < POS_MS) return;
      toyBroadcastAt[t.pinId] = now;
      const nx = Math.max(0.02, Math.min(0.98, t.body.position.x / W()));
      const ny = Math.max(0.04, Math.min(0.98, t.body.position.y / H()));
      sendRef.current.sendToyTransform({ pinId: t.pinId, x: nx, y: ny, settled, actorId: p.id });
      if (settled && persist) updatePin(t.pinId, { x: nx, y: ny });
    };

    // A locally-dropped toy, once it settles, becomes a shared DB pin so the
    // partner sees it and the popup's toggle/clear can remove it.
    const persistToy = async (t: Toy) => {
      const p = profileRef.current;
      if (t.pinId || t.persisting || !p?.partner_id) return;
      t.persisting = true;
      const def = sandboxDef(t.emoji);
      const nx = Math.max(0.02, Math.min(0.98, t.body.position.x / W()));
      const ny = Math.max(0.04, Math.min(0.98, t.body.position.y / H()));
      const pin = await addPin(p.id, p.partner_id, t.emoji, nx, ny, def?.category ?? 'chaos');
      if (pin) {
        t.pinId = pin.id;
        sendRef.current.sendPinsChanged();
      }
      t.persisting = false;
    };

    let reconciling = false;
    const reconcile = async () => {
      const p = profileRef.current;
      if (reconciling || !p?.partner_id) return;
      reconciling = true;
      pinsDirtyRef.current = false;
      try {
        const pins = await fetchPins(p.id, p.partner_id);
        const pinIds = new Set(pins.map((q) => q.id));
        for (const t of [...toys]) if (t.pinId && !pinIds.has(t.pinId)) removeToy(t);
        const have = new Set(toys.filter((t) => t.pinId).map((t) => t.pinId));
        for (const q of pins) if (!have.has(q.id)) createRestingToy(q);
      } catch {
        /* ignore */
      }
      reconciling = false;
    };

    // ── State ──────────────────────────────────────────────────────────────
    let facingLeft = false;
    let targetX = W() * 0.6;
    let nextThink = 0;
    let dragging = false;
    let flinging = false; // we flung the cat locally; still settling → we control
    let controlReleasedAt = 0; // when we last handed authority back (mirror-staleness guard)
    let wasControlling = false;
    let draggedPolaroid: Polaroid | null = null;
    let draggedToy: Toy | null = null;
    let toyDownAt = { x: 0, y: 0, moved: false }; // tap-vs-drag on a toy
    let commandPinId: string | null = null; // a toy the user clicked → cat pathfinds to it
    let commandUntil = 0; // give up on the command target after a while
    let lastPtr = { x: 0, y: 0, t: 0 };
    let ptrVel = { x: 0, y: 0 };
    let downAt = { x: 0, y: 0, moved: false };
    let lastBroadcast = 0;
    let lastLaserBroadcast = 0;
    let lastSentX = 0;
    let lastSentY = 0;
    let lastSentState: PetPositionPayload['state'] | '' = '';
    let busyUntil = 0;
    let asleep = false;
    let lastActive = performance.now();
    let laserActive = false;
    let jumpUntil = 0;
    // Self-calibrating laser pounce: we don't hard-code the engine's gravity, we
    // watch how high a jump actually reached and correct so the APEX lands on the
    // cursor within a jump or two (v = sqrt(jumpCoeff · reach); apex = reach when
    // jumpCoeff = 2·gravityPerStep). Starts low so it never over-shoots wildly.
    let jumpCoeff = 0.6;
    let jumpTrack: { targetReach: number; launchBottom: number; peak: number } | null = null;
    let zoomUntil = 0; // ice-cream / cupcake "zoomies" — the cat sprints around
    let trapSprite: Sheet | null = null;
    let trapPinId: string | null = null;
    let trapPinSeen = false; // have we ever seen the trapping pin locally? (race guard)
    let trapAt = 0; // when the trap started, for the pop-in animation
    let trapUntil = 0; // when the trap auto-releases so the cat pops back out
    let reactSprite: Sheet | null = null; // brief non-trap reaction sprite (warm/sneeze)
    let reactUntil = 0;
    let nestToy: Toy | null = null; // the pillow the cat is currently sleeping on (drag together)

    const wake = () => {
      lastActive = performance.now();
      asleep = false;
    };
    wakeRef.current = wake;

    const bubble = (text: string, ms = 2600) => (heartRef.current = { text, until: performance.now() + ms });

    const applyDeltas = async (deltas: Parameters<typeof applyStatDeltas>[2]) => {
      const p = profileRef.current;
      if (!p?.partner_id) return;
      const n = await applyStatDeltas(p.id, p.partner_id, deltas);
      needsRef.current = n;
      sendRef.current.sendNeedsUpdate({ fullness: n.fullness, happiness: n.happiness, energy: n.energy, thirst: n.thirst, experience: n.experience, stage: n.stage, updatedAt: n.updated_at, actorId: p.id });
    };

    const nearestInteractable = (): Toy | null => {
      const now = performance.now();
      // A user-clicked toy takes priority — the cat heads straight for it.
      if (commandPinId) {
        const cmd = toys.find((t) => t.pinId === commandPinId && sandboxDef(t.emoji));
        if (cmd) return cmd;
        commandPinId = null; // it's gone
      }
      let best: Toy | null = null;
      let bd = Infinity;
      for (const t of toys) {
        const def = sandboxDef(t.emoji);
        if (!def) continue;
        if (def.trap && (t.handled || !t.pinId)) continue; // a sprung trap is done; wait for the pin before springing
        if (!def.consume && def.action !== 'swat' && t.handled) continue; // one-shot items done
        if (t.nextInteract && now < t.nextInteract) continue; // yarn play cooldown
        const d = Math.abs(t.body.position.x - cat.position.x);
        if (d < bd) {
          bd = d;
          best = t;
        }
      }
      return best;
    };

    const VERB: Record<string, string> = { eat: 'gobbled', drink: 'lapped up', warm: 'warmed up by', nest: 'curled up on', sniff: 'sniffed', swat: 'batted', hunt: 'pounced on', inspect: 'poked' };
    const consumePin = async (t: Toy) => {
      if (t.pinId) {
        await removePin(t.pinId);
        sendRef.current.sendPinsChanged();
      }
      removeToy(t);
    };
    const say = (text: string, ms = 2600) => bubble(text, ms);
    const bcast = (def: ReturnType<typeof sandboxDef>, t: Toy, sprite: string | null, trap: boolean, text: string) => {
      const p = profileRef.current;
      if (p && def) sendRef.current.sendPetReaction({ action: def.action, sprite, trap, pinId: trap ? t.pinId ?? null : null, arriveMs: def.arriveMs ?? 1200, bubble: text, emoji: t.emoji, actorId: p.id });
    };

    const interact = async (t: Toy) => {
      const def = sandboxDef(t.emoji);
      const p = profileRef.current;
      if (!def || !p) return;
      const name = petNameRef.current;
      const now = performance.now();
      if (commandPinId && t.pinId === commandPinId) commandPinId = null; // command fulfilled

      // Chaos traps: strike a pose for a few seconds, then pop back out (so the
      // playground keeps flowing). Dragging the cat off releases it early.
      if (def.trap) {
        if (!t.pinId) return;
        trapSprite = trapSheets[t.emoji] ?? null;
        trapPinId = t.pinId;
        trapAt = now;
        trapUntil = now + TRAP_MS;
        busyUntil = now + TRAP_MS;
        say(`${name} got ${t.emoji === '💦' ? 'splashed' : t.emoji === '🥒' ? 'startled' : 'boxed'}!`);
        if (t.emoji === '💦') playSplash();
        else playBoing();
        applyDeltas(def.deltas);
        bcast(def, t, t.emoji, true, `${name} got a surprise!`);
        return;
      }

      switch (def.action) {
        case 'eat':
        case 'drink':
          say(def.zoomies ? `${name} got the ZOOMIES! 💨` : `${name} ${VERB[def.action]} the ${t.emoji}`);
          busyUntil = now + 500; // snappy so spammed treats get eaten quickly
          await consumePin(t);
          playCrunch();
          applyDeltas(def.deltas);
          if (def.zoomies) {
            zoomUntil = now + 6000; // sugar rush — sprint around like crazy
            sendRef.current.sendPetReaction({ action: 'zoom', sprite: null, trap: false, pinId: null, arriveMs: 0, bubble: '', emoji: '', actorId: p.id });
          }
          bcast(def, t, null, false, def.zoomies ? `${name} got the zoomies!` : `${name} ${VERB[def.action]} a treat`);
          break;
        case 'warm':
          reactSprite = trapSheets['🔥'] ?? null; // warming-paws sprite
          reactUntil = now + 2600;
          busyUntil = now + 2600;
          t.nextInteract = now + 10000; // playground: revisits the fire periodically
          say(`${name} warmed up by the 🔥`);
          playSparkle();
          applyDeltas(def.deltas);
          bcast(def, t, '🔥warm', false, `${name} warmed up`);
          break;
        case 'nest':
          say(`${name} curled up on the ☁️ 💤`);
          busyUntil = now + 1500;
          t.nextInteract = now + 15000; // once woken, roam a while before napping again
          nestToy = t; // sleep ON the pillow + drag them together
          Matter.Body.setPosition(cat, { x: t.body.position.x, y: feetY() - 21 }); // snap onto it
          applyDeltas(def.deltas);
          bcast(def, t, null, false, `${name} fell asleep`);
          asleep = true;
          lastActive = now - IDLE_MS - 1;
          return; // stay asleep (don't call the trailing wake())
        case 'sniff':
          say(`${name} sniffed the 🌻… achoo! 🤧`);
          busyUntil = now + 1000;
          reactSprite = trapSheets['🥒'] ?? null; // startled = sneeze face
          reactUntil = now + 700;
          t.nextInteract = now + 8000; // playground: revisits the flower periodically
          applyDeltas(def.deltas);
          Matter.Body.setVelocity(cat, { x: facingLeft ? 6 : -6, y: -9 }); // sneeze-jump away
          jumpUntil = now + JUMP_MS;
          playBoing();
          bcast(def, t, null, false, `${name} sneezed!`);
          break;
        case 'swat': {
          say(`${name} batted the ${t.emoji}`);
          busyUntil = now + 350;
          applyDeltas(def.deltas);
          Matter.Body.setStatic(t.body, false);
          // Bat it away from the cat, but if it's hugging a wall, bat it back
          // toward open space so it can never get pinned in a corner. Strong
          // upward pop + high restitution = it bounces across the screen.
          const nearWall = t.body.position.x < W() * 0.14 || t.body.position.x > W() * 0.86;
          const dir = nearWall ? Math.sign(W() / 2 - t.body.position.x) : t.body.position.x < cat.position.x ? -1 : 1;
          Matter.Body.setVelocity(t.body, { x: dir * (9 + Math.random() * 4), y: -(8 + Math.random() * 4) });
          t.nextInteract = now + 1400; // endless play — chase & bat it again after a short beat
          playBoing();
          bcast(def, t, null, false, `${name} plays with the yarn`);
          break;
        }
        case 'hunt': // butterfly
          say(`${name} pounced on the 🦋!`);
          busyUntil = now + 600;
          await consumePin(t);
          applyDeltas(def.deltas);
          playBoing();
          playMeow();
          bcast(def, t, null, false, `${name} caught the butterfly`);
          break;
        default:
          t.handled = true;
          break;
      }
      wake();
    };

    // A sandbox sticker overlapping the cat's current spot (for drag-drop-onto).
    const toyUnderCat = () => {
      const r = catSizeRef.current;
      return (
        toys.find(
          (t) => sandboxDef(t.emoji) && Math.abs(cat.position.x - t.body.position.x) < r * 0.55 && Math.abs(cat.position.y - t.body.position.y) < r * 0.8
        ) || null
      );
    };
    // Force a sticker's interaction NOW (bypasses proximity / one-shot / cooldown),
    // e.g. when a user drops the cat right onto it.
    const forceInteract = (t: Toy) => {
      if (!sandboxDef(t.emoji)) return;
      t.handled = false;
      t.nextInteract = 0;
      t.swats = 0;
      Matter.Body.setStatic(cat, false);
      Matter.Body.setVelocity(cat, { x: 0, y: 0 });
      Matter.Body.setPosition(cat, { x: t.body.position.x, y: feetY() - 21 });
      interact(t);
    };

    // Click a toy → send the cat pathfinding to it and force the interaction
    // (synced: the authority actually drives, so we tell it via a command bcast).
    const commandToy = (t: Toy) => {
      if (!t.pinId) return;
      commandPinId = t.pinId;
      commandUntil = performance.now() + 9000;
      t.handled = false;
      t.nextInteract = 0;
      bubble('On my way! 🐾', 1200);
      const p = profileRef.current;
      if (p) sendRef.current.sendPetReaction({ action: 'command', sprite: null, trap: false, pinId: t.pinId, arriveMs: 0, bubble: '', emoji: '', actorId: p.id });
      wake();
    };

    // ── Pointer ────────────────────────────────────────────────────────────
    const mouse = { x: -1, y: -1 };
    let interactive = false;
    const overCat = (x: number, y: number) => Math.abs(x - cat.position.x) < catSizeRef.current / 2 && Math.abs(y - cat.position.y) < catSizeRef.current / 2;
    const overPolaroid = (x: number, y: number) => polaroidsRef.current.find((p) => Math.abs(x - p.x * W()) < 60 && Math.abs(y - p.y * H()) < 76) || null;
    // Draggable toys (yarn etc.) — not butterflies, not the one trapping the cat.
    const overToy = (x: number, y: number) =>
      toys.find((t) => t.pinId && !t.floats && t.pinId !== trapPinId && Math.abs(x - t.body.position.x) < 24 && Math.abs(y - t.body.position.y) < 24) || null;
    const trackMouse = (e: MouseEvent) => {
      mouse.x = e.clientX;
      mouse.y = e.clientY;
    };
    window.addEventListener('mousemove', trackMouse);
    const hover = window.setInterval(() => {
      if (dragging || draggedToy || draggedPolaroid) return;
      const over = mouse.x >= 0 && (overCat(mouse.x, mouse.y) || !!overPolaroid(mouse.x, mouse.y) || !!overToy(mouse.x, mouse.y));
      if (over !== interactive) {
        interactive = over;
        window.api.setPetInteractive(over);
      }
    }, 300);

    // Pop the cat out of a trap pose but KEEP the sticker (with a short cooldown)
    // so you can immediately drag it onto the next toy — a proper sandbox. Synced
    // via a release broadcast to the partner.
    const releaseTrap = () => {
      if (!trapSprite || !trapPinId) return;
      const p = profileRef.current;
      const pinId = trapPinId;
      const held = toys.find((t) => t.pinId === pinId);
      if (held) held.nextInteract = performance.now() + TRAP_COOLDOWN;
      if (p) sendRef.current.sendPetReaction({ action: 'release', sprite: null, trap: false, pinId, arriveMs: 0, bubble: '', emoji: '', actorId: p.id });
      trapSprite = null;
      trapPinId = null;
      trapUntil = 0;
      busyUntil = 0;
      playMeow();
      wake();
    };

    const onDown = (e: PointerEvent) => {
      resumeCatAudio();
      const pol = overPolaroid(e.clientX, e.clientY);
      const onCat = overCat(e.clientX, e.clientY);
      if (trapSprite && onCat) releaseTrap(); // pop out of the pose, then drag it away
      if (!onCat) {
        const toy = overToy(e.clientX, e.clientY);
        if (toy) {
          draggedToy = toy;
          toyDownAt = { x: e.clientX, y: e.clientY, moved: false };
          Matter.Body.setStatic(toy.body, true);
          wake();
          return;
        }
        if (pol) {
          draggedPolaroid = pol;
          return;
        }
        return;
      }
      dragging = true;
      flinging = false;
      jumpTrack = null; // a grab mid-jump shouldn't corrupt the pounce calibration
      downAt = { x: e.clientX, y: e.clientY, moved: false };
      Matter.Body.setStatic(cat, true);
      lastPtr = { x: e.clientX, y: e.clientY, t: performance.now() };
      wake();
    };
    const onMove = (e: PointerEvent) => {
      if (draggedToy) {
        // Below the drag threshold it's a click (→ command the cat), so don't
        // actually move the toy until the pointer clearly drags.
        if (!toyDownAt.moved && Math.hypot(e.clientX - toyDownAt.x, e.clientY - toyDownAt.y) < 6) return;
        toyDownAt.moved = true;
        Matter.Body.setPosition(draggedToy.body, { x: e.clientX, y: e.clientY });
        Matter.Body.setVelocity(draggedToy.body, { x: 0, y: 0 });
        broadcastToyMove(draggedToy, false);
        return;
      }
      if (draggedPolaroid) {
        draggedPolaroid.x = Math.max(0.03, Math.min(0.97, e.clientX / W()));
        draggedPolaroid.y = Math.max(0.03, Math.min(0.97, e.clientY / H()));
        return;
      }
      if (!dragging) return;
      const now = performance.now();
      const dt = Math.max(1, now - lastPtr.t);
      if (Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 5) downAt.moved = true;
      ptrVel = { x: ((e.clientX - lastPtr.x) / dt) * 16, y: ((e.clientY - lastPtr.y) / dt) * 16 };
      Matter.Body.setPosition(cat, { x: e.clientX, y: e.clientY });
      // If the cat was sleeping on a pillow, carry the pillow along so they move
      // as a pair (dropping them re-nests via the drop-onto-sticker path).
      if (nestToy && !nestToy.floats) {
        Matter.Body.setStatic(nestToy.body, true);
        Matter.Body.setPosition(nestToy.body, { x: e.clientX, y: e.clientY + catSizeRef.current * 0.32 });
        broadcastToyMove(nestToy, false);
      }
      lastPtr = { x: e.clientX, y: e.clientY, t: now };
    };
    const onUp = () => {
      if (draggedToy) {
        const toy = draggedToy;
        draggedToy = null;
        if (!toyDownAt.moved) {
          // TAP (no drag) → send the cat over to this toy and force the interaction.
          commandToy(toy);
        } else {
          toy.swats = 0; // moving it revives the cat's interest (yarn plays again)
          toy.nextInteract = 0;
          toy.userDragged = true; // its resting spot (after it falls) gets persisted once
          // Let go with GRAVITY: release it dynamic so it falls/bounces to the
          // ground instead of freezing mid-air. The per-frame toy pass streams the
          // fall to the partner and rests + persists it once it settles.
          if (!toy.floats) {
            Matter.Body.setStatic(toy.body, false);
            Matter.Body.setVelocity(toy.body, { x: 0, y: 0 });
          }
        }
        wake();
        return;
      }
      if (draggedPolaroid) {
        const p = profileRef.current;
        if (p) sendRef.current.sendPolaroid({ id: draggedPolaroid.id, x: draggedPolaroid.x, y: draggedPolaroid.y, actorId: p.id });
        draggedPolaroid = null;
        return;
      }
      if (!dragging) return;
      dragging = false;
      Matter.Body.setStatic(cat, false);
      const p = profileRef.current;
      if (!downAt.moved) {
        bubble(`${p?.display_name ?? 'You'} petted ${petNameRef.current}`);
        playMeow();
        if (p) {
          sendRef.current.sendPetInteraction({ interactionType: 'pet', actorId: p.id, actorName: p.display_name });
          applyDeltas({ happiness: PET_GAIN });
        }
      } else {
        // Dropped ONTO a sticker? Force that interaction (box→cat-box,
        // splash→wet, pickle→startled, fire→warm, flower→sniff, pillow→sleep)
        // — a deliberate drop always wins over a fling. Works from either
        // machine (interact() broadcasts the reaction / trap).
        const dropTarget = toyUnderCat();
        if (dropTarget) {
          Matter.Body.setVelocity(cat, { x: 0, y: 0 });
          forceInteract(dropTarget);
        } else {
          nestToy = null; // flung off the pillow
          Matter.Body.setVelocity(cat, { x: Math.max(-25, Math.min(25, ptrVel.x)), y: Math.max(-25, Math.min(25, ptrVel.y)) });
          flinging = true; // keep control while the fling settles so the partner sees it
        }
      }
      wake();
    };
    canvas.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);

    const unsubSticker = window.api.onSpawnSticker((emoji) => {
      dropToy(emoji, W() * (0.2 + Math.random() * 0.6));
      wake();
    });
    const unsubLaser = window.api.onLaserToggle(() => {
      laserActive = !laserActive;
      wake();
      const p = profileRef.current;
      if (!laserActive && p) {
        sendRef.current.sendLaser({ x: 0, y: 0, active: false, actorId: p.id });
        laserRef.current = null; // clear our own dot immediately
      }
    });

    // ── Loop ───────────────────────────────────────────────────────────────
    let last = performance.now();
    const loop = (now: number) => {
      if (disposed) return;
      const dt = Math.min(40, now - last);
      last = now;
      const driver = driverRef.current;
      const CATS = catSizeRef.current;

      if (pinsDirtyRef.current) reconcile();

      // Apply toy transforms streamed from the partner (yarn they batted/dragged).
      if (toyMoveReqRef.current.length) {
        for (const req of toyMoveReqRef.current) {
          const t = toys.find((q) => q.pinId === req.pinId);
          if (t && t !== draggedToy) {
            if (!t.floats) Matter.Body.setStatic(t.body, true);
            Matter.Body.setPosition(t.body, { x: req.x * W(), y: req.y * H() });
            Matter.Body.setVelocity(t.body, { x: 0, y: 0 });
          }
        }
        toyMoveReqRef.current = [];
      }

      // Persist settled (or floating) local drops so they sync to the partner.
      for (const t of toys) {
        if (t.pinId || t.persisting) continue;
        if (t.floats || (t.body.position.y > feetY() - 34 && Math.abs(t.body.velocity.x) < 0.5 && Math.abs(t.body.velocity.y) < 0.5)) persistToy(t);
      }

      // Keep the ground/walls tracking the current feet line + screen size.
      Matter.Body.setPosition(ground, { x: W() / 2, y: feetY() + 30 });
      Matter.Body.setPosition(rightW, { x: W() + 30, y: H() / 2 });

      // Float the butterflies (bob in place).
      for (const t of toys)
        if (t.floats) Matter.Body.setPosition(t.body, { x: t.body.position.x, y: feetY() - H() * 0.32 + Math.sin(now / 500 + t.body.position.x) * 10 });

      // Broadcast the motion of any swatted/bounced toy so the partner tracks it;
      // rest it (static) + persist the spot once it settles. Only the side whose
      // cat/pointer is moving a toy ever has a non-static one here.
      for (const t of toys) {
        if (t.floats || t.body.isStatic || t === draggedToy || !t.pinId) continue;
        const slow = Math.abs(t.body.velocity.x) < 0.5 && Math.abs(t.body.velocity.y) < 0.5;
        if (slow && t.body.position.y > feetY() - 40) {
          Matter.Body.setStatic(t.body, true); // rest on the ground
          broadcastToyMove(t, true, t.userDragged); // persist the spot only after a deliberate user drag
          t.userDragged = false;
        } else broadcastToyMove(t, false);
      }

      // Apply an incoming trap / release from the partner.
      const treq = trapReqRef.current;
      if (treq) {
        trapReqRef.current = null;
        if (treq.action === 'release') {
          if (!treq.pinId || treq.pinId === trapPinId) {
            const held = toys.find((t) => t.pinId === treq.pinId);
            if (held) held.nextInteract = now + TRAP_COOLDOWN; // don't instantly re-trap
            trapSprite = null;
            trapPinId = null;
            trapUntil = 0;
            busyUntil = 0;
            wake();
          }
        } else {
          trapSprite = trapSheets[treq.emoji] ?? null;
          trapPinId = treq.pinId ?? null;
          trapPinSeen = false; // wait until we actually see the pin before auto-releasing
          trapAt = now;
          trapUntil = now + TRAP_MS; // mirror the timed pose so both pop out together
          wake();
        }
      }

      // Auto-release the pose after a few seconds and cool the sticker down so it
      // doesn't instantly re-spring — keeps the playground flowing.
      if (trapSprite && trapUntil && now > trapUntil) {
        const held = toys.find((t) => t.pinId === trapPinId);
        if (held) held.nextInteract = now + TRAP_COOLDOWN;
        const p = profileRef.current;
        if (p && trapPinId) sendRef.current.sendPetReaction({ action: 'release', sprite: null, trap: false, pinId: trapPinId, arriveMs: 0, bubble: '', emoji: '', actorId: p.id });
        trapSprite = null;
        trapPinId = null;
        trapUntil = 0;
        busyUntil = 0;
        playMeow();
        wake();
      }

      // Release a trap if its sticker is removed entirely — but only after we've
      // confirmed the pin existed locally, so a reaction that races ahead of
      // pin-reconcile doesn't clear the pose the instant it's applied.
      if (trapPinId) {
        const hasPin = toys.some((t) => t.pinId === trapPinId);
        if (hasPin) trapPinSeen = true;
        else if (trapPinSeen) {
          trapSprite = null;
          trapPinId = null;
          trapUntil = 0;
          busyUntil = 0;
          playMeow();
          wake();
        }
      }
      if (reactSprite && now >= reactUntil) reactSprite = null;

      // Partner tucked the cat onto a pillow — nap too so both sides sleep on it.
      if (napReqRef.current) {
        napReqRef.current = false;
        asleep = true;
        lastActive = now - IDLE_MS - 1;
      }
      // Partner's cat got the zoomies — the authority sprints so both sides see it.
      if (zoomReqRef.current) {
        zoomReqRef.current = false;
        zoomUntil = now + 6000;
        asleep = false;
      }
      // Partner clicked a toy — head the cat over to it.
      if (commandReqRef.current) {
        const cmd = toys.find((t) => t.pinId === commandReqRef.current);
        commandPinId = commandReqRef.current;
        commandUntil = now + 9000;
        if (cmd) {
          cmd.handled = false;
          cmd.nextInteract = 0;
        }
        commandReqRef.current = null;
        asleep = false;
        wake();
      }
      if (commandPinId && now > commandUntil) commandPinId = null; // gave up reaching it

      // Laser: shine our cursor as the dot and stream it to the partner. Only
      // when a partner is actually present, and throttled to 10/s (NOT 20/s) so
      // it can't push us past Supabase's rate limit and drop the connection.
      if (laserActive && mouse.x >= 0) {
        const lp = { x: mouse.x / W(), y: mouse.y / H() };
        laserRef.current = lp; // show our own dot too
        const p = profileRef.current;
        if (p && partnerPresentRef.current && now - lastLaserBroadcast > 100) {
          lastLaserBroadcast = now;
          sendRef.current.sendLaser({ x: lp.x, y: lp.y, active: true, actorId: p.id });
        }
      }

      // ── Authority: who drives the cat this frame? ─────────────────────────
      // Hands-on (drag/fling) wins for whoever's doing it; otherwise the stable
      // default driver runs the roaming AI and the other side mirrors it fully.
      const handsOnRemote = now < remoteHandsOnRef.current;
      const onGround = catBottom() > feetY() - 6;
      // Calibrate the laser pounce: measure how high the last jump actually went
      // and nudge jumpCoeff so the next apex matches the target reach (pinpoint).
      if (jumpTrack) {
        jumpTrack.peak = Math.max(jumpTrack.peak, jumpTrack.launchBottom - catBottom());
        if (onGround && jumpTrack.peak > 6) {
          jumpCoeff = Math.max(0.15, Math.min(4, jumpCoeff * (jumpTrack.targetReach / jumpTrack.peak)));
          jumpTrack = null;
        }
      }
      if (flinging && onGround && Math.abs(cat.velocity.x) < 0.7 && Math.abs(cat.velocity.y) < 0.7) flinging = false;
      const iControl = dragging || flinging || (!handsOnRemote && driver);
      if (wasControlling && !iControl) controlReleasedAt = now; // just handed back
      wasControlling = iControl;
      // Taking the wheel via AI/physics? make sure the body isn't still frozen.
      if (iControl && !dragging && cat.isStatic) Matter.Body.setStatic(cat, false);

      let followState: PetPositionPayload['state'] | null = null;
      const freshMirror = mirrorRef.current && mirrorRef.current.at >= controlReleasedAt ? mirrorRef.current : null;

      if (now - lastActive > IDLE_MS && iControl && !dragging && !flinging && now > busyUntil && !laserRef.current && !trapSprite) asleep = true;

      if (dragging || trapSprite) {
        // held or trapped: no AI, position driven by pointer / frozen pose
      } else if (!iControl && freshMirror) {
        // ── Follower: puppet the cat to mirror the partner exactly ──────────
        const m = freshMirror;
        facingLeft = m.facingLeft;
        asleep = m.state === 'sleep';
        followState = m.state;
        if (cat.isStatic) Matter.Body.setStatic(cat, false);
        Matter.Body.setVelocity(cat, { x: 0, y: 0 });
        const grabby = m.state === 'drag' || m.state === 'fling' || m.state === 'fall' || m.state === 'jump';
        const lerp = grabby ? 0.5 : 0.3;
        // m.x / m.y are normalized (0..1) — map them onto OUR screen size.
        const tx = m.x * W();
        const ty = m.y * H();
        Matter.Body.setPosition(cat, { x: cat.position.x + (tx - cat.position.x) * lerp, y: cat.position.y + (ty - cat.position.y) * lerp });
      } else if (!iControl) {
        // No fresh mirror since we released control (or none yet) — freeze in
        // place instead of snapping back to a stale position while the partner
        // re-takes the wheel.
        if (!cat.isStatic) Matter.Body.setStatic(cat, true);
        Matter.Body.setVelocity(cat, { x: 0, y: 0 });
      } else if (flinging) {
        // our own fling settling — let local physics run, we broadcast it below
      } else if (iControl && !asleep && now > busyUntil) {
        nestToy = null; // the cat is up and about — no longer napping on the pillow
        const laser = laserRef.current;
        if (laser) {
          const lx = laser.x * W();
          const heightPx = Math.max(0, feetY() - laser.y * H());
          if (onGround) {
            const dx = lx - cat.position.x;
            facingLeft = dx < 0;
            Matter.Body.setVelocity(cat, { x: Math.max(-7, Math.min(7, dx * 0.09)), y: cat.velocity.y });
            // Pounce so the cat's BODY (not just its feet) lands on the dot — hence
            // reach = height minus most of the cat's size. `jumpCoeff` self-tunes
            // (below) so the apex is pinpoint regardless of the engine's gravity.
            const reach = heightPx - CATS * 0.6;
            if (reach > 8 && Math.abs(dx) < W() * 0.5 && now > jumpUntil) {
              const vy = Math.sqrt(jumpCoeff * reach); // apex ≈ reach
              const gPerStep = jumpCoeff / 2; // apex = vy²/(2·g) ⇒ g = jumpCoeff/2
              const tApex = vy / gPerStep; // engine steps to the apex
              const vx = Math.max(-26, Math.min(26, dx / tApex)); // arrive over the dot at apex
              Matter.Body.setVelocity(cat, { x: vx, y: -vy });
              jumpTrack = { targetReach: reach, launchBottom: catBottom(), peak: 0 };
              jumpUntil = now + 550; // re-pounce quickly so it keeps chasing a moving dot
            }
          }
        } else if (now < zoomUntil) {
          // 🍦 ZOOMIES — dart back and forth fast with excited little hops.
          if (now >= nextThink) {
            targetX = 60 + Math.random() * (W() - 120);
            nextThink = now + 250 + Math.random() * 400;
          }
          if (onGround) {
            const dx = targetX - cat.position.x;
            facingLeft = dx < 0;
            Matter.Body.setVelocity(cat, { x: Math.max(-9.5, Math.min(9.5, dx * 0.16)), y: cat.velocity.y });
            if (Math.random() < 0.05 && now > jumpUntil) {
              Matter.Body.setVelocity(cat, { x: cat.velocity.x, y: -9 });
              jumpUntil = now + 350;
            }
          }
        } else {
          const item = nearestInteractable();
          if (item) {
            const fx = item.body.position.x;
            const fy = item.body.position.y;
            const dx = fx - cat.position.x;
            const isBug = item.floats;
            if (isBug) {
              if (Math.abs(dx) < 40 && Math.abs(cat.position.y - fy) < 52) {
                interact(item);
              } else if (onGround) {
                facingLeft = dx < 0;
                Matter.Body.setVelocity(cat, { x: Math.max(-3.5, Math.min(3.5, dx * 0.05)), y: cat.velocity.y });
                if (Math.abs(dx) < 60 && now > jumpUntil) {
                  // Leap up to the butterfly (calibrated like the laser pounce).
                  const reach = Math.max(10, feetY() - fy - CATS * 0.5);
                  const vy = Math.sqrt(jumpCoeff * reach);
                  const vx = Math.max(-14, Math.min(14, dx / (vy / (jumpCoeff / 2))));
                  Matter.Body.setVelocity(cat, { x: vx, y: -vy });
                  jumpTrack = { targetReach: reach, launchBottom: catBottom(), peak: 0 };
                  jumpUntil = now + JUMP_MS;
                }
              }
            } else if (Math.abs(dx) < 34 && onGround) {
              interact(item);
            } else if (onGround) {
              // Walk straight to it, slowing on approach so we settle within
              // reach instead of overshooting and leaping back and forth over it.
              facingLeft = dx < 0;
              const near = Math.abs(dx) < 120;
              const maxV = near ? 2.6 : 4.4;
              Matter.Body.setVelocity(cat, { x: Math.max(-maxV, Math.min(maxV, dx * (near ? 0.08 : 0.06))), y: cat.velocity.y });
            }
          } else {
            if (now >= nextThink) {
              targetX = 60 + Math.random() * (W() - 120);
              nextThink = now + 1600 + Math.random() * 2800;
            }
            if (onGround) {
              const dx = targetX - cat.position.x;
              if (Math.abs(dx) > 8) {
                facingLeft = dx < 0;
                Matter.Body.setVelocity(cat, { x: Math.max(-3.2, Math.min(3.2, dx * 0.05)), y: cat.velocity.y });
              }
            }
          }
        }
      }

      // ── Broadcast our cat whenever WE'RE the one driving it (drag / fling /
      // AI / asleep). Only while a partner is present, throttled, and only when
      // something actually changed (plus a 1s heartbeat) to spare the server.
      if (iControl && !trapSprite && partnerPresentRef.current) {
        const p = profileRef.current;
        let sendState: PetPositionPayload['state'];
        if (dragging) sendState = 'drag';
        else if (flinging) sendState = 'fling';
        else if (asleep) sendState = 'sleep';
        else if (catBottom() < feetY() - 12) sendState = 'jump';
        else if (Math.abs(cat.velocity.x) > 0.6) sendState = 'roam';
        else sendState = 'idle';
        const moved = Math.hypot(cat.position.x - lastSentX, cat.position.y - lastSentY) > 2;
        const changed = sendState !== lastSentState;
        const heartbeat = now - lastBroadcast > 1000;
        if (p && now - lastBroadcast > POS_MS && (moved || changed || heartbeat)) {
          lastBroadcast = now;
          lastSentX = cat.position.x;
          lastSentY = cat.position.y;
          lastSentState = sendState;
          // Normalized (0..1) so it maps correctly even if the partners' screens
          // are different resolutions (same reason pins/laser are normalized).
          sendRef.current.sendPetPosition({ x: cat.position.x / W(), y: cat.position.y / H(), facingLeft, state: sendState, actorId: p.id });
        }
      }

      Matter.Engine.update(engine, dt);
      ctx.clearRect(0, 0, W(), H());

      // Polaroids.
      for (const pol of polaroidsRef.current) {
        if (!pol.img.complete || !pol.img.naturalWidth) continue;
        const w = 108;
        const h = (pol.img.naturalHeight / pol.img.naturalWidth) * w;
        ctx.save();
        ctx.translate(pol.x * W(), pol.y * H());
        ctx.rotate(((parseInt(pol.id.slice(-2), 36) % 11) - 5) * (Math.PI / 180));
        ctx.shadowColor = 'rgba(0,0,0,0.4)';
        ctx.shadowBlur = 6;
        ctx.shadowOffsetY = 3;
        ctx.drawImage(pol.img, -w / 2, -h / 2, w, h);
        ctx.restore();
      }

      // Toys (hide the one currently trapping the cat).
      for (const t of toys) {
        if (t.pinId && t.pinId === trapPinId) continue;
        const img = toyImgs[t.emoji];
        ctx.save();
        ctx.translate(t.body.position.x, t.body.position.y);
        if (!t.floats) ctx.rotate(t.body.angle);
        const sz = 34;
        if (img && img.complete && img.naturalWidth) {
          ctx.imageSmoothingEnabled = false;
          ctx.drawImage(img, -sz / 2, -sz / 2, sz, sz);
        } else {
          // No pixel icon → draw the emoji itself (e.g. 🍦) rather than a blob.
          ctx.font = '28px serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(t.emoji, 0, 0);
        }
        ctx.restore();
      }

      // Cat (draw so its feet sit on the body's bottom, scaled to catSize).
      const airborne = catBottom() < feetY() - 10 && !dragging;
      const reacting = reactSprite && now < reactUntil;
      // When we're mirroring the partner, pick the sprite from their motion
      // state (velocity is puppeted to 0, so it can't be inferred locally).
      let sheet: Sheet | null;
      if (trapSprite) sheet = trapSprite;
      else if (reacting) sheet = reactSprite;
      else if (asleep) sheet = sheets.sleep;
      else if (dragging) sheet = sheets.drag;
      else if (followState)
        sheet =
          followState === 'drag'
            ? sheets.drag
            : followState === 'jump' || followState === 'fall' || followState === 'fling'
            ? sheets.jump
            : followState === 'roam' || followState === 'run'
            ? sheets.walk
            : sheets.sit;
      else sheet = airborne ? sheets.jump : Math.abs(cat.velocity.x) > 0.5 ? sheets.walk : sheets.sit;
      // Sleeping next to a pillow → lift the sleeping cat so it sits ON the
      // pillow (drawn just before it) instead of overlapping the floor. Detected
      // from the nearby pillow toy, so BOTH machines show it (no extra sync).
      const pillowUnder = asleep && sheet === sheets.sleep ? toys.find((t) => t.emoji === '☁️' && Math.abs(t.body.position.x - cat.position.x) < CATS * 0.6) : null;
      const cy = catBottom() - CATS / 2 - (pillowUnder ? CATS * 0.16 : 0);
      // Traps pop in then gently bob so the box / wet / startled poses feel alive.
      let scale = 1;
      if (trapSprite) {
        const age = now - trapAt;
        scale = age < 300 ? 0.5 + 0.5 * (age / 300) : 1 + Math.sin(now / 260) * 0.04;
      }
      if (sheet) {
        if (anim.sheet !== sheet) anim.setSheet(sheet);
        anim.update(dt);
        ctx.imageSmoothingEnabled = false;
        anim.draw(ctx, cat.position.x, cy, CATS * scale, CATS * scale, facingLeft && !trapSprite && !reacting);
      }

      // Wardrobe.
      const acc = accessoryById(accessoryRef.current);
      const accImg = acc ? accImgs[acc.id] : null;
      if (acc && accImg && accImg.complete && !asleep && !trapSprite) {
        const w = acc.scale * CATS;
        const hh = (accImg.naturalHeight / accImg.naturalWidth) * w;
        const sign = facingLeft ? -1 : 1;
        ctx.save();
        ctx.translate(cat.position.x + sign * acc.dx * CATS, cy + acc.dy * CATS);
        if (facingLeft) ctx.scale(-1, 1);
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(accImg, -w / 2, -hh / 2, w, hh);
        ctx.restore();
      }

      // Laser dot.
      const laser = laserRef.current;
      if (laser) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(laser.x * W(), laser.y * H(), 7, 0, Math.PI * 2);
        ctx.fillStyle = '#ff2020';
        ctx.shadowColor = 'rgba(255,0,0,0.8)';
        ctx.shadowBlur = 16;
        ctx.fill();
        ctx.restore();
      }

      // Cutesy pixel bubble as a DOM node above the cat.
      const heart = heartRef.current;
      const bub = bubbleRef.current;
      if (bub) {
        if (heart && now < heart.until) {
          bub.textContent = heart.text;
          bub.style.left = cat.position.x + 'px';
          bub.style.top = cy - CATS / 2 - 6 + 'px';
          bub.style.display = 'block';
        } else if (asleep) {
          bub.textContent = 'z z Z';
          bub.style.left = cat.position.x + 14 + 'px';
          bub.style.top = cy - CATS / 2 - 6 + 'px';
          bub.style.display = 'block';
        } else {
          bub.style.display = 'none';
        }
      }

      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);

    return () => {
      disposed = true;
      window.removeEventListener('resize', resize);
      window.removeEventListener('mousemove', trackMouse);
      clearInterval(hover);
      canvas.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      unsubSticker();
      unsubLaser();
      window.api.setPetInteractive(false);
      Matter.Engine.clear(engine);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <>
      <canvas ref={canvasRef} className="fixed inset-0" />
      <div
        ref={bubbleRef}
        className="fixed pointer-events-none font-pixel text-[9px] text-ink bg-paper border-2 border-ink shadow-pixel-btn-sm px-2 py-1 whitespace-nowrap"
        style={{ display: 'none', transform: 'translate(-50%, -100%)', zIndex: 60, maxWidth: 220, whiteSpace: 'normal', textAlign: 'center' }}
      />
    </>
  );
}
