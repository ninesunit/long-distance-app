export type StatusValue = 'busy' | 'free' | 'missing_you';
export type BroadcastEventType = 'lamp_update' | 'pet_interaction' | 'note_sent' | 'status_changed';

export interface ToastPayload {
  id: string;
  type: 'note' | 'pet' | 'status';
  title: string;
  message?: string;
  emoji?: string;
}

export interface LampEvent {
  intensity: number; // 0 - 1
  holderId: string;
}

export interface PetEvent {
  interactionType: 'feed' | 'pet';
  actorId: string;
}

export interface Profile {
  id: string;
  display_name: string;
  partner_id: string | null;
  pairing_code: string;
  created_at: string;
}

export interface PairResult {
  success: boolean;
  error?: string;
  partner_name?: string;
}

export interface LampBroadcastPayload {
  intensity: number; // 0 - 1
  holderId: string;
}

export interface PetBroadcastPayload {
  interactionType: 'feed' | 'pet';
  actorId: string;
  actorName: string;
}

export interface NoteBroadcastPayload {
  id: string;
  content: string;
  senderId: string;
  senderName: string;
}

export interface StatusBroadcastPayload {
  status: StatusValue;
  userId: string;
}

export interface MusicBroadcastPayload {
  songId: string | null;
  isPlaying: boolean;
  positionSeconds: number;
  actorId: string;
}

export interface NoteDeletedPayload {
  noteId: string;
}

export interface PetPositionPayload {
  x: number;
  y: number;
  facingLeft: boolean;
  // 'drag' | 'fall' | 'fling' are "hands-on" states — receiving one means the
  // partner is actively manipulating the cat, so the other side yields control.
  state: 'roam' | 'run' | 'jump' | 'drag' | 'fall' | 'fling' | 'idle' | 'sleep';
  actorId: string;
}

// A toy body (yarn etc.) being moved — by the cat swatting it or a user dragging
// it. Normalized coords, broadcast only WHILE the toy is in motion (throttled),
// so the partner's identical toy tracks it. Persisted to the pin only on settle.
export interface ToyTransformPayload {
  pinId: string;
  x: number; // normalized 0..1
  y: number; // normalized 0..1
  settled: boolean; // final frame — the partner should stop and rest the toy
  actorId: string;
}

// Photobooth: "snap on 3" — the presser broadcasts a shared start time so both
// clients run the identical countdown and capture at the same instant.
export interface PhotoSnapPayload {
  startAt: number; // epoch ms when the countdown began
  actorId: string;
}

// A sandbox reaction the cat plays (eat / warm / trap / …). Broadcast by the
// authority so BOTH partners see the same sprite change + hear the same SFX,
// not just the client that happens to drive the cat.
export interface PetReactionPayload {
  action: string; // CatAction ('eat' | 'warm' | 'inspect' | …)
  sprite: string | null; // sprite override to show
  trap: boolean; // true = lock into the pose until the sticker is removed
  pinId: string | null; // the trapping sticker (for traps)
  arriveMs: number; // how long a non-trap reaction lasts
  bubble: string; // status bubble text ("Kitty ate the 🍣")
  emoji: string; // the sticker emoji (for SFX)
  actorId: string;
}

export interface NeedsBroadcastPayload {
  fullness: number;
  happiness: number;
  energy: number;
  thirst: number;
  experience: number;
  stage: number;
  updatedAt: string;
  actorId: string;
}

// Laser prank: normalized cursor coords broadcast so the partner's cat chases
// the dot. High-frequency → Broadcast only, never the DB.
export interface LaserPayload {
  x: number; // normalized 0..1
  y: number; // normalized 0..1
  active: boolean;
  actorId: string;
}

// Wardrobe: which accessory the cat is wearing. Low-frequency (a click), synced
// live via Broadcast and persisted once to the pets row.
export interface WardrobePayload {
  accessory: string | null; // accessory id, or null = bare
  actorId: string;
}

// A photobooth polaroid floating on the desktop. The image is a small
// compressed data URL sent once on creation (well under the broadcast size
// limit); subsequent drags send position only. Never touches the DB.
export interface PolaroidPayload {
  id: string;
  dataUrl?: string; // present only on creation
  x: number; // normalized 0..1
  y: number;
  remove?: boolean;
  actorId: string;
}

// WebRTC signaling relayed over the couple channel (Supabase is ONLY the
// signaling path — the actual audio/video is peer-to-peer, never through the DB).
export interface RtcSignalPayload {
  kind: 'offer' | 'answer' | 'ice' | 'bye';
  data: unknown; // SDP or ICE candidate
  purpose: 'walkie' | 'photobooth';
  fromId: string;
}

// "Treat Catch" mini-game. In both Solo and Versus each player runs their own
// board locally, so the only thing that crosses the wire is match control +
// live scores. Discriminated on `kind`.
export type GameSignal =
  | { kind: 'versus_ready'; actorId: string } // in the versus lobby, heartbeat
  | { kind: 'versus_go'; startAt: number; roundSeconds: number; hostId: string }
  | { kind: 'score'; score: number; finished: boolean; actorId: string }
  | { kind: 'cancel'; actorId: string };