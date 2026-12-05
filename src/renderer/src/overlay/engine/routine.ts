// What the cat learns about your day, kept on this computer only: which hours
// you are usually at the computer (to know when it is later than you normally
// stay up) and how long you have been working without a break.

const KEY = 'ld-routine';
const DAYS = 14;

type Store = Record<string, number[]>; // 'YYYY-MM-DD' -> active minutes per hour

const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export class Routine {
  private store: Store = {};
  private activeSince = Date.now();
  private timer: number;

  constructor(private idle: () => number) {
    try {
      this.store = JSON.parse(localStorage.getItem(KEY) || '{}') || {};
    } catch {
      this.store = {};
    }
    this.timer = window.setInterval(() => this.tick(), 60_000);
  }

  dispose() {
    clearInterval(this.timer);
  }

  private tick() {
    const idle = this.idle();
    if (idle > 120) this.activeSince = Date.now();
    if (idle > 60) return;
    const now = new Date();
    const k = dayKey(now);
    const day = (this.store[k] ??= new Array(24).fill(0));
    day[now.getHours()] = Math.min(60, day[now.getHours()] + 1);
    const keys = Object.keys(this.store).sort();
    while (keys.length > DAYS) delete this.store[keys.shift()!];
    try {
      localStorage.setItem(KEY, JSON.stringify(this.store));
    } catch {
      /* full or unavailable */
    }
  }

  /** Seconds at the computer without a break of two minutes or more. */
  busy(): number {
    if (this.idle() > 120) this.activeSince = Date.now();
    return (Date.now() - this.activeSince) / 1000;
  }

  /**
   * When you usually call it a day (hours after midnight count as 24+), from
   * the days it has seen; null until it has a few days to go on.
   */
  usualEnd(): number | null {
    const ends: number[] = [];
    const days = Object.keys(this.store).sort();
    for (let i = 0; i < days.length; i++) {
      const today = this.store[days[i]];
      const next = this.store[days[i + 1]];
      let end = -1;
      for (let h = 6; h < 24; h++) if (today[h] >= 5) end = h + 1;
      // a late night spills into the early hours of the next day
      if (next) for (let h = 0; h < 5; h++) if (next[h] >= 5) end = 24 + h + 1;
      if (end > 0) ends.push(end);
    }
    if (ends.length < 4) return null;
    ends.sort((a, b) => a - b);
    return ends[Math.floor(ends.length / 2)];
  }

  view(): { lateForYou: boolean; known: boolean } {
    const end = this.usualEnd();
    if (end == null) return { lateForYou: false, known: false };
    const d = new Date();
    const h = d.getHours() + d.getMinutes() / 60;
    const adj = h < 6 ? h + 24 : h;
    return { lateForYou: adj > end + 0.75 && adj < 30, known: true };
  }
}
