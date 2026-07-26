import Matter from 'matter-js';
import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../auth/useAuth';
import { useCoupleChannel } from '../realtime/useCoupleChannel';
import { fetchPetData } from '../../lib/petStore';
import { fetchNeeds, applyStatDeltas, type PetNeeds } from '../../lib/needsStore';
import { fetchPins, addPin, removePin } from '../../lib/pinsStore';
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
} from '../../../../shared/types';

// ── The pet, fully on the canvas + Matter.js engine (path A parity) ─────────
const POS_MS = 66;
const IDLE_MS = 90000;
const PET_GAIN = 30;
const JUMP_MS = 900;

interface Toy {
  id: string;
  pinId?: string;
  body: Matter.Body;
  emoji: string;
  handled: boolean;
  floats: boolean;
  persisting?: boolean;
  nextInteract?: number; // cooldown so the cat replays with a toy (yarn)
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

  const mirrorRef = useRef<{ x: number; facingLeft: boolean } | null>(null);
  const needsRef = useRef<PetNeeds | null>(null);
  const laserRef = useRef<{ x: number; y: number } | null>(null);
  const heartRef = useRef<{ text: string; until: number } | null>(null);
  const polaroidsRef = useRef<Polaroid[]>([]);
  const pinsDirtyRef = useRef(true);
  const trapReqRef = useRef<PetReactionPayload | null>(null);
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
    partnerPresent,
  } = useCoupleChannel(
    profile?.id,
    profile?.partner_id ?? undefined,
    {
      onPetPosition: (p: PetPositionPayload) => {
        if (p.actorId === profile?.id) return;
        mirrorRef.current = { x: p.x, facingLeft: p.facingLeft };
        wakeRef.current();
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
        heartRef.current = { text: p.bubble, until: performance.now() + 2600 };
        if (p.trap) trapReqRef.current = p;
        playMeow();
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

  const isDriver = !partnerPresent || !profile?.partner_id || (!!profile && profile.id < profile.partner_id);

  const driverRef = useRef(true);
  driverRef.current = isDriver;
  const accessoryRef = useRef<string | null>(null);
  accessoryRef.current = accessory;
  const profileRef = useRef(profile);
  profileRef.current = profile;
  const sendRef = useRef({ sendPetPosition, sendLaser, sendPolaroid, sendPetInteraction, sendNeedsUpdate, sendPinsChanged, sendPetReaction });
  sendRef.current = { sendPetPosition, sendLaser, sendPolaroid, sendPetInteraction, sendNeedsUpdate, sendPinsChanged, sendPetReaction };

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

    // Falling drop (local); becomes a shared pin once it settles.
    const dropToy = (emoji: string, x: number) => {
      loadToyImg(emoji);
      const floats = !!sandboxDef(emoji)?.floats;
      const body = Matter.Bodies.circle(x, floats ? feetY() - H() * 0.35 : 40, 16, { restitution: 0.5, friction: 0.05, frictionAir: 0.008, collisionFilter: TOY_MASK });
      Matter.Composite.add(engine.world, body);
      toys.push({ id: `${Date.now()}-${Math.random().toString(36).slice(2, 5)}`, body, emoji, handled: false, floats });
      playPop();
    };

    const createRestingToy = (pin: { id: string; emoji: string; x: number; y: number }) => {
      loadToyImg(pin.emoji);
      const floats = !!sandboxDef(pin.emoji)?.floats;
      const body = Matter.Bodies.circle(pin.x * W(), pin.y * H(), 16, { restitution: 0.4, friction: 0.1, frictionAir: 0.01, collisionFilter: TOY_MASK });
      if (floats) Matter.Body.setStatic(body, true);
      Matter.Composite.add(engine.world, body);
      toys.push({ id: pin.id, pinId: pin.id, body, emoji: pin.emoji, handled: false, floats });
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
    let draggedPolaroid: Polaroid | null = null;
    let lastPtr = { x: 0, y: 0, t: 0 };
    let ptrVel = { x: 0, y: 0 };
    let downAt = { x: 0, y: 0, moved: false };
    let lastBroadcast = 0;
    let busyUntil = 0;
    let asleep = false;
    let lastActive = performance.now();
    let laserActive = false;
    let jumpUntil = 0;
    let trapSprite: Sheet | null = null;
    let trapPinId: string | null = null;
    let trapAt = 0; // when the trap started, for the pop-in animation
    let reactSprite: Sheet | null = null; // brief non-trap reaction sprite (warm/sneeze)
    let reactUntil = 0;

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
      let best: Toy | null = null;
      let bd = Infinity;
      for (const t of toys) {
        const def = sandboxDef(t.emoji);
        if (!def) continue;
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

      // Chaos traps: lock into a pose until the sticker is toggled off.
      if (def.trap) {
        if (!t.pinId) return;
        t.handled = true;
        trapSprite = trapSheets[t.emoji] ?? null;
        trapPinId = t.pinId;
        trapAt = now;
        busyUntil = now + 3_600_000;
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
          say(`${name} ${VERB[def.action]} the ${t.emoji}`);
          busyUntil = now + 500; // snappy so spammed treats get eaten quickly
          await consumePin(t);
          playCrunch();
          applyDeltas(def.deltas);
          bcast(def, t, null, false, `${name} ${VERB[def.action]} a treat`);
          break;
        case 'warm':
          reactSprite = trapSheets['🔥'] ?? null; // warming-paws sprite
          reactUntil = now + 2600;
          busyUntil = now + 2600;
          t.handled = true;
          say(`${name} warmed up by the 🔥`);
          playSparkle();
          applyDeltas(def.deltas);
          bcast(def, t, '🔥warm', false, `${name} warmed up`);
          break;
        case 'nest':
          say(`${name} curled up on the ☁️ 💤`);
          busyUntil = now + 1500;
          t.handled = true;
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
          t.handled = true;
          applyDeltas(def.deltas);
          Matter.Body.setVelocity(cat, { x: facingLeft ? 6 : -6, y: -9 }); // sneeze-jump away
          jumpUntil = now + JUMP_MS;
          playBoing();
          bcast(def, t, null, false, `${name} sneezed!`);
          break;
        case 'swat':
          say(`${name} batted the 🧶`);
          busyUntil = now + 350;
          applyDeltas(def.deltas);
          Matter.Body.setStatic(t.body, false);
          Matter.Body.setVelocity(t.body, { x: (t.body.position.x < cat.position.x ? -1 : 1) * 9, y: -3 }); // roll it away
          t.nextInteract = now + 1200; // chase & swat again, endlessly
          playBoing();
          bcast(def, t, null, false, `${name} plays with the yarn`);
          break;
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

    // ── Pointer ────────────────────────────────────────────────────────────
    const mouse = { x: -1, y: -1 };
    let interactive = false;
    const overCat = (x: number, y: number) => Math.abs(x - cat.position.x) < catSizeRef.current / 2 && Math.abs(y - cat.position.y) < catSizeRef.current / 2;
    const overPolaroid = (x: number, y: number) => polaroidsRef.current.find((p) => Math.abs(x - p.x * W()) < 60 && Math.abs(y - p.y * H()) < 76) || null;
    const trackMouse = (e: MouseEvent) => {
      mouse.x = e.clientX;
      mouse.y = e.clientY;
    };
    window.addEventListener('mousemove', trackMouse);
    const hover = window.setInterval(() => {
      if (dragging) return;
      const over = mouse.x >= 0 && (overCat(mouse.x, mouse.y) || !!overPolaroid(mouse.x, mouse.y));
      if (over !== interactive) {
        interactive = over;
        window.api.setPetInteractive(over);
      }
    }, 300);

    const onDown = (e: PointerEvent) => {
      resumeCatAudio();
      const pol = overPolaroid(e.clientX, e.clientY);
      if (pol && !overCat(e.clientX, e.clientY)) {
        draggedPolaroid = pol;
        return;
      }
      if (!overCat(e.clientX, e.clientY)) return;
      dragging = true;
      downAt = { x: e.clientX, y: e.clientY, moved: false };
      Matter.Body.setStatic(cat, true);
      lastPtr = { x: e.clientX, y: e.clientY, t: performance.now() };
      wake();
    };
    const onMove = (e: PointerEvent) => {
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
      lastPtr = { x: e.clientX, y: e.clientY, t: now };
    };
    const onUp = () => {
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
        Matter.Body.setVelocity(cat, { x: Math.max(-25, Math.min(25, ptrVel.x)), y: Math.max(-25, Math.min(25, ptrVel.y)) });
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
        if (driverRef.current) laserRef.current = null;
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

      // Apply an incoming trap from the partner (we're the follower).
      const treq = trapReqRef.current;
      if (treq) {
        trapReqRef.current = null;
        trapSprite = trapSheets[treq.emoji] ?? null;
        trapPinId = treq.pinId ?? null;
        trapAt = now;
        wake();
      }

      // Release a trap once its sticker is gone.
      if (trapPinId && !toys.some((t) => t.pinId === trapPinId)) {
        trapSprite = null;
        trapPinId = null;
        busyUntil = 0;
        playMeow();
        wake();
      }
      if (reactSprite && now >= reactUntil) reactSprite = null;

      if (laserActive && mouse.x >= 0) {
        const lp = { x: mouse.x / W(), y: mouse.y / H() };
        laserRef.current = lp; // show our own dot too
        const p = profileRef.current;
        if (p && now - lastBroadcast > 50) sendRef.current.sendLaser({ x: lp.x, y: lp.y, active: true, actorId: p.id });
      }

      const onGround = catBottom() > feetY() - 6;
      if (now - lastActive > IDLE_MS && !dragging && now > busyUntil && !laserRef.current && !trapSprite) asleep = true;

      if (dragging || trapSprite) {
        // held or trapped: no AI
      } else if (!driver && mirrorRef.current) {
        const m = mirrorRef.current;
        facingLeft = m.facingLeft;
        Matter.Body.setVelocity(cat, { x: 0, y: 0 });
        Matter.Body.setPosition(cat, { x: cat.position.x + (m.x - cat.position.x) * 0.25, y: feetY() - 21 });
      } else if (driver && !asleep && now > busyUntil) {
        const laser = laserRef.current;
        if (laser) {
          const lx = laser.x * W();
          const heightPx = Math.max(0, feetY() - laser.y * H());
          if (onGround) {
            facingLeft = lx < cat.position.x;
            Matter.Body.setVelocity(cat, { x: Math.max(-6.5, Math.min(6.5, (lx - cat.position.x) * 0.09)), y: cat.velocity.y });
            // Leap UP to the laser's height when roughly beneath it.
            if (Math.abs(lx - cat.position.x) < 55 && heightPx > 45 && now > jumpUntil) {
              Matter.Body.setVelocity(cat, { x: (lx - cat.position.x) * 0.08, y: -Math.min(27, Math.sqrt(2.2 * heightPx)) });
              jumpUntil = now + JUMP_MS;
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
              if (Math.abs(dx) < 34 && Math.abs(cat.position.y - fy) < 44) {
                interact(item);
              } else if (onGround) {
                facingLeft = dx < 0;
                Matter.Body.setVelocity(cat, { x: Math.max(-3.5, Math.min(3.5, dx * 0.05)), y: cat.velocity.y });
                if (Math.abs(dx) < 55 && now > jumpUntil) {
                  const h = Math.max(0, feetY() - fy);
                  Matter.Body.setVelocity(cat, { x: dx * 0.08, y: -Math.min(29, Math.sqrt(2.2 * h) + 3) });
                  jumpUntil = now + JUMP_MS;
                }
              }
            } else if (Math.abs(dx) < 30 && onGround) {
              interact(item);
            } else if (onGround) {
              facingLeft = dx < 0;
              Matter.Body.setVelocity(cat, { x: Math.max(-3.8, Math.min(3.8, dx * 0.05)), y: cat.velocity.y });
              if (Math.abs(dx) > W() * 0.3 && Math.random() < 0.03 && now > jumpUntil) {
                Matter.Body.setVelocity(cat, { x: Math.sign(dx) * 4, y: -11 });
                jumpUntil = now + JUMP_MS;
              }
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
        const p = profileRef.current;
        if (p && now - lastBroadcast > POS_MS) {
          lastBroadcast = now;
          sendRef.current.sendPetPosition({ x: cat.position.x, y: cat.position.y, facingLeft, state: 'roam', actorId: p.id });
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
          ctx.fillStyle = '#e07a9a';
          ctx.beginPath();
          ctx.arc(0, 0, 16, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }

      // Cat (draw so its feet sit on the body's bottom, scaled to catSize).
      const airborne = catBottom() < feetY() - 10 && !dragging;
      const reacting = reactSprite && now < reactUntil;
      const sheet = trapSprite ? trapSprite : reacting ? reactSprite : asleep ? sheets.sleep : dragging ? sheets.drag : airborne ? sheets.jump : Math.abs(cat.velocity.x) > 0.5 ? sheets.walk : sheets.sit;
      const cy = catBottom() - CATS / 2;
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
