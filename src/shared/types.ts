// Shared types for the main process, preload and renderers.

// ---------------------------------------------------------------------------
// Persistent, synced records
// ---------------------------------------------------------------------------

export type Collection =
  | 'people' // one per device: name, status, mood
  | 'couple' // id "main": anniversary, next date, couple settings
  | 'pet' // id "main": the shared cat
  | 'toys' // stickers/toys placed on the desktop
  | 'notes' // letters (incl. "open when" letters)
  | 'photos' // photobooth gallery
  | 'songs' // shared music library
  | 'doodles' // shared doodle board snapshots
  | 'answers' // daily question answers, id "<day>:<deviceId>"
  | 'dates' // countdowns / plans
  | 'milestones' // memories timeline entries
  | 'gifts' // trinkets the cat found, links and notes sent as parcels
  | 'moments'; // the cat's diary: one record per moment worth remembering

export const COLLECTIONS: Collection[] = [
  'people',
  'couple',
  'pet',
  'toys',
  'notes',
  'photos',
  'songs',
  'doodles',
  'answers',
  'dates',
  'milestones',
  'gifts',
  'moments',
];

export interface Rec<T = any> {
  col: Collection;
  id: string;
  data: T;
  hlc: string; // hybrid logical clock stamp of this version
  origin: string; // deviceId that wrote this version
  deleted?: boolean;
  /**
   * Per-field stamps (top-level keys of data). A field missing here was written
   * at `hlc`. Lets two computers change different fields of one record at the
   * same time without one overwriting the other.
   */
  fh?: Record<string, string>;
}

export type StatusValue = 'free' | 'busy' | 'missing' | 'sleeping' | 'away';

export interface Person {
  name: string;
  status: StatusValue;
  statusAt: number;
  mood?: string | null; // one of MOODS ids
  moodAt?: number;
  accent?: string; // personal accent colour
  /** Silent status flag: changes what the cat does on the partner's screen. */
  flag?: FlagId | null;
  flagAt?: number;
  tz?: string; // IANA time zone, written by each computer itself
  city?: string | null; // "Manila, Philippines", set in Settings
  lat?: number | null;
  lon?: number | null;
  wx?: Weather | null; // current weather where they are
  /** Rough activity, only if they chose to share it: 'gaming' | 'watching' | 'call'. */
  activity?: 'gaming' | 'watching' | 'call' | null;
  activityAt?: number;
}

export type FlagId = 'studying' | 'gaming' | 'eating' | 'hugs' | 'afk';

export interface Weather {
  temp: number; // degrees C
  code: number; // WMO weather code
  day: boolean;
  at: number;
}

/** couple/focus: a shared pomodoro. */
export interface FocusRec {
  startAt: number;
  mins: number;
  by: string;
  state: 'running' | 'done' | 'stopped';
  endedBy?: string;
  endedAt?: number;
}

/** A parcel: a trinket the cat found, or a link or note, sent to the other person. */
export interface Gift {
  kind: 'trinket' | 'link' | 'file';
  item?: string; // trinket id (lib/trinkets.ts)
  url?: string;
  text?: string;
  /** A file sent over: its blob, original name and size in bytes. */
  blob?: string;
  name?: string;
  size?: number;
  /** null while the cat is still carrying it over; unset on older gifts (delivered). */
  deliveredAt?: number | null;
  from: string;
  to: string;
  at: number;
  openedAt?: number | null;
}

export interface CoupleInfo {
  anniversary?: string | null; // YYYY-MM-DD
  since?: number; // first paired timestamp
}

/** couple/player: shared music state, followed by both computers. */
export interface PlayerState {
  songId: string | null;
  playing: boolean;
  pos: number; // seconds at time `at`
  at: number; // ms timestamp
  by: string;
  shuffle?: boolean;
}

/** couple/room: shared ambience + lamp glow. */
export interface RoomState {
  ambience: string | null;
  ambVol: number;
  lamp: number; // 0..1 warm glow on both desktops
  by: string;
}

/** couple/game: the current board game, saved and synced like everything else. */
export interface GameRec {
  game: 'c4' | 'ttt';
  board: (0 | 1 | 2)[];
  turn: 1 | 2;
  n: number; // moves made
  p1: string; // deviceId, goes first
  p2: string; // deviceId or 'cat'
  winner: 0 | 1 | 2 | 3; // 3 = draw
  line: number[];
  last: number;
  at: number;
  by: string;
}

export interface Needs {
  fullness: number; // 0..100
  thirst: number;
  energy: number;
  happiness: number;
  at: number; // ms timestamp these values were computed at
  /** When something last really changed them (food, play, a nap), not just time passing. */
  cared?: number;
}

export interface PetData {
  name: string;
  accessory: string | null;
  /** XP from before 1.8.1 (kept as a floor; it only ever goes up). */
  xp: number;
  /** XP earned on each computer (deviceId), so care on both sides adds up. */
  xpBy?: Record<string, number>;
  needs: Needs;
  born: number;
  /** Inner drives (0-100) that pick what the cat feels like doing. */
  drives?: Drives;
  /** What the cat has learned from how it is treated. */
  habits?: Habits;
  /** Coat (see lib/coat.ts); missing = the original lilac. */
  breed?: string;
  /** How it is being looked after: shows in how it looks. */
  condition?: Condition;
  /** Set when someone gives it a bath (from either computer). */
  bathAt?: number;
  bathBy?: string;
  /** Care points per person (deviceId), fading over a few weeks: the higher one is its favourite. */
  bond?: Record<string, number>;
  bondAt?: number;
  /**
   * Growing up: `grow` only ever goes up (meals add to it); a new kitten is
   * adopted by setting `growBase` to the current `grow`. Growth = grow - growBase,
   * 0 = newborn kitten, 1 = grown. Missing on both = a grown cat (pre-1.9).
   */
  grow?: number;
  growBase?: number;
  /** When the current cat was adopted (for growing old). */
  adoptedAt?: number;
  /** Meals given by each person (deviceId): who raised it. */
  fedBy?: Record<string, number>;
  /** Traits it picked up from how it was raised (0-100 each). */
  traits?: Partial<Record<'playful' | 'cuddly' | 'lazy' | 'brave' | 'foodie', number>>;
}

/** The shared food and water bowls (record couple/bowls). Levels 0-100. */
/** One line in the cat's diary. */
export interface Moment {
  text: string;
  icon: string; // an icon name from sprites/icons
  at: number;
  by?: string; // device that was there
}

export interface BowlsRec {
  food: number;
  water: number;
  at: number;
  /** Who last topped them up. */
  by?: string;
}

export interface Condition {
  weight: number; // 0-100, 50 is healthy; overfeeding makes it chonky
  dirt: number; // 0-100; baths and splashes clean it
}

export interface Drives {
  play: number;
  affection: number;
  curiosity: number;
}

export interface Habits {
  foods: Partial<Record<string, number>>; // times eaten, by kind
  throws: number; // times thrown hard
  pets: number; // pets and strokes
}

export type ToyKind =
  | 'sushi'
  | 'cupcake'
  | 'milk'
  | 'fish'
  | 'campfire'
  | 'pillow'
  | 'flower'
  | 'yarn'
  | 'butterfly'
  | 'mouse'
  | 'box'
  | 'cucumber'
  | 'splash'
  | 'plant'
  | 'lamp'
  | 'heart';

export interface Toy {
  kind: ToyKind;
  x: number; // normalized 0..1 of work-area width
  y: number; // normalized 0..1 of work-area height (bottom anchor)
  permanent: boolean;
  by: string;
  at: number;
  uses?: number;
  /** The screen it was put down on (the one the cat was on). Permanent ones show on both. */
  screen?: string;
}

export interface Note {
  text: string;
  by: string;
  at: number;
  paper: string; // paper style id
  openAt?: number | null; // "open when" letters unlock at this time
  openHint?: string | null; // e.g. "Open when you miss me"
  seenAt?: number | null;
  pinned?: boolean;
  /** null while the cat is still carrying it over; unset on older letters (delivered). */
  deliveredAt?: number | null;
}

export interface Photo {
  blob: string; // "<sha256>.<ext>"
  by: string;
  at: number;
  caption?: string;
  w: number;
  h: number;
  frame?: string;
}

export interface Song {
  title: string;
  artist?: string;
  blob?: string; // local audio file
  youtube?: string; // youtube video id
  by: string;
  at: number;
}

export interface Doodle {
  blob: string;
  by: string;
  at: number;
  title?: string;
}

export interface Answer {
  day: string; // YYYY-MM-DD
  q: number; // question index
  text: string;
  by: string;
  at: number;
}

export interface DatePlan {
  title: string;
  at: number; // timestamp of the date
  by: string;
  createdAt: number;
  place?: string;
}

export interface Milestone {
  title: string;
  at: number;
  by: string;
  kind: 'custom' | 'first' | 'anniversary' | 'trip';
}

// ---------------------------------------------------------------------------
// Live (ephemeral) messages between partners. Never persisted.
// ---------------------------------------------------------------------------

/** Where the one shared cat is right now (store record couple/cat). */
export type MailKind = 'letter' | 'parcel' | 'file';

export interface CatHome {
  home: string; // deviceId of the screen the cat is on
  from: 'left' | 'right'; // edge it walks in from there
  at: number;
  by: string;
  /** Something it carries over in its mouth: a letter, parcel or file. */
  carry?: { col: 'notes' | 'gifts'; id: string; kind?: MailKind } | null;
  /** Thrown across: it comes flying in on the other side instead of walking. */
  how?: 'walk' | 'fling' | 'wander';
}

export interface PetSnap {
  x: number; // normalized centre x (0..1 of work area width)
  y: number; // height above the taskbar in sprite pixels
  yh?: number; // the same height as a share of the screen (for window ledges)
  perch?: boolean; // standing on an app window
  pose: string; // sprite id
  frame: number;
  flip: boolean;
  rot: number;
  sx: number;
  sy: number;
  mood: string; // emote id shown above the cat or ''
  fx?: string; // transient effect id
  mode?: string; // what the cat is doing (drives small idle animations)
  t: number; // sender time
}

export type LiveMsg =
  | { t: 'pet'; s: PetSnap; seq: number }
  | { t: 'pet-grab'; on: boolean; by: string }
  | { t: 'pet-drag'; x: number; y: number; vx: number; vy: number; by: string }
  | { t: 'pet-act'; act: string; by: string; arg?: any }
  | { t: 'laser'; on: boolean; x: number; y: number; by: string }
  | { t: 'tap'; by: string; kind: 'think' | 'kiss' | 'hug' | 'boop' }
  | { t: 'hold'; on: boolean; by: string }
  | { t: 'music'; songId: string | null; playing: boolean; pos: number; sentAt: number; by: string; vol?: number }
  | { t: 'ambience'; id: string | null; vol: number; lamp: number; by: string }
  | { t: 'doodle'; op: 'stroke' | 'clear' | 'cursor'; data: any; by: string }
  | { t: 'toy-move'; id: string; x: number; y: number; by: string }
  | { t: 'toy-fx'; id: string; fx: string }
  | { t: 'polaroid'; photoId: string; by: string }
  | { t: 'walkie'; on: boolean; by: string }
  | { t: 'cam'; on: boolean; by: string }
  | { t: 'cam-shot'; by: string; at: number }
  | { t: 'game'; game: string; data: any; by: string }
  | { t: 'presence'; page: string | null; by: string }
  | { t: 'goodnight'; by: string }
  | { t: 'cat-call'; by: string } // "come over here" from the partner without the cat
  | { t: 'cat-refuse'; by: string; secs: number } // the cat is too dizzy to come
  | { t: 'cat-arrived'; by: string; at: number } // the partner's screen got the cat (handshake)
  | { t: 'cat-peek'; by: string; on: boolean; side: 'left' | 'right'; y: number; pose?: string } // held against the shared edge: it pokes out on their side
  | { t: 'toy-peek'; by: string; on: boolean; side: 'left' | 'right'; y: number; kind: string }
  | { t: 'scare'; by: string }
  | { t: 'plane'; by: string; text: string }
  | { t: 'edge-hand'; by: string; on: boolean; side: 'left' | 'right'; y: number } // resting the cursor on the shared edge
  | { t: 'knock'; by: string; side: 'left' | 'right'; y: number }
  // how long since this person last touched their computer (s); q = something fullscreen or a call; busy = s at work without a break
  | { t: 'attn'; by: string; idle: number; q?: boolean; busy?: number }
  | { t: 'blink'; by: string }; // a slow blink at the cat: hearts drift over to the other screen

/** Binary live payload kinds (audio / video frames). */
export type LiveBinKind = 'walkie-pcm' | 'cam-jpeg';

// ---------------------------------------------------------------------------
// Network / pairing status
// ---------------------------------------------------------------------------

export type NetMode = 'tailnet' | 'direct';

export interface NetStatus {
  mode: NetMode;
  paired: boolean;
  tailnet: {
    state: 'off' | 'starting' | 'needs-key' | 'needslogin' | 'running' | 'error' | string;
    ip?: string;
    dns?: string;
    error?: string;
    partnerOnline?: boolean;
    partnerDirect?: boolean;
  };
  link: 'idle' | 'connecting' | 'connected';
  rtt?: number;
  partnerName?: string;
  partnerId?: string;
  lastSeen?: number; // last time the partner was connected
  syncing?: boolean;
  pendingBlobs?: number;
}

export interface Identity {
  deviceId: string;
  name: string;
  partnerId: string | null;
  partnerName: string | null;
  isHost: boolean;
}

export interface Prefs {
  catSize: number; // 0.6 .. 1.8
  volume: number; // master 0..1
  sfx: number;
  music: number;
  ambience: number;
  reduceMotion: boolean;
  /** edge 'bottom' = horizontal bar, 'right' = vertical bar (own saved spot vx/vy). */
  dock: { x: number | null; y: number | null; edge: 'bottom' | 'right'; mini?: boolean; mx?: number | null; my?: number | null; vx?: number | null; vy?: number | null };
  climbWindows: boolean; // the cat may jump onto app windows
  autoUpdate: boolean; // install updates by itself
  launchAtLogin: boolean;
  /** The little clock and distance sign on the desktop. */
  clockBadge?: boolean;
  micId?: string;
  speakerId?: string;
  camId?: string;
  laserHotkey: string;
  walkieHotkey: string;
  /** Which monitor the cat and dock live on (null: the main one). */
  displayId?: number | null;
  /** Dock size, 0.7 .. 1.5. */
  dockScale?: number;
  /** Let the partner see roughly what you are doing (gaming, watching, in a call). Off by default. */
  shareActivity?: boolean;
  /** Fit in around the computer: quiet for fullscreen and calls, react to downloads and battery. */
  deskLife?: boolean;
}

export const DEFAULT_PREFS: Prefs = {
  catSize: 1,
  climbWindows: true,
  autoUpdate: true,
  volume: 0.8,
  sfx: 0.8,
  music: 0.7,
  ambience: 0.5,
  reduceMotion: false,
  dock: { x: null, y: null, edge: 'bottom' },
  launchAtLogin: true,
  laserHotkey: 'CommandOrControl+Alt+L',
  walkieHotkey: 'CommandOrControl+Alt+T',
};

export type HubPage =
  | 'home'
  | 'cat'
  | 'letters'
  | 'music'
  | 'photos'
  | 'doodle'
  | 'daily'
  | 'dates'
  | 'memories'
  | 'games'
  | 'settings';

/** Local (same computer) messages between windows. */
export type BusMsg =
  | { t: 'open'; page: HubPage; arg?: any }
  | { t: 'overlay-interactive'; on: boolean }
  | { t: 'spawn-toy'; kind: string }
  | { t: 'scare-local' }
  | { t: 'plane-local' }
  | { t: 'knock-local' }
  | { t: 'laser-local'; on: boolean }
  | { t: 'walkie-local'; on: boolean }
  | { t: 'prefs'; prefs: Prefs }
  | { t: 'toast'; title: string; body?: string; icon?: string }
  | { t: 'show-polaroid'; photoId: string }
  | { t: 'note-arrived'; id: string }
  | { t: 'sfx'; id: string }
  | { t: 'cat-say'; text: string }
  | { t: 'tap-local'; kind: 'think' | 'kiss' | 'hug' | 'boop' | 'goodnight' }
  | { t: 'hold-local'; on: boolean }
  | { t: 'player'; cmd: 'play' | 'pause' | 'toggle' | 'next' | 'prev' | 'seek' | 'song' | 'shuffle'; arg?: any }
  | { t: 'player-state'; time: number; duration: number; songId: string | null; playing: boolean; level: number }
  | { t: 'walkie-state'; tx: boolean; rx: boolean }
  | { t: 'update-ready'; version: string }
  | { t: 'cat-call-local' }
  | { t: 'tool'; kind: 'food' | 'water' | 'sponge' | 'brush' | 'wand' | 'treat' | null }
  | { t: 'cat-deliver' }; // the cat carries a parcel to the partner's screen

export interface ImportProgress {
  stage: string;
  done: number;
  total: number;
  error?: string;
  finished?: boolean;
}
