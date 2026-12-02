// Hybrid logical clock. Timestamps are strings that sort lexicographically in
// causal order: "<13-digit ms>:<4-digit counter>:<node>". Every write to the
// shared store is stamped with one, and the higher stamp wins a conflict
// (last-writer-wins), so both computers converge to the same state no matter
// what order they see changes in.

export class HLC {
  private ms = 0;
  private counter = 0;

  constructor(private readonly node: string, private readonly clock: () => number = Date.now) {}

  now(): string {
    const wall = this.clock();
    if (wall > this.ms) {
      this.ms = wall;
      this.counter = 0;
    } else {
      this.counter++;
    }
    return HLC.format(this.ms, this.counter, this.node);
  }

  /** Fold in a timestamp seen from the partner so our next stamp is later. */
  observe(stamp: string): void {
    const p = HLC.parse(stamp);
    if (!p) return;
    const wall = this.clock();
    const max = Math.max(wall, this.ms, p.ms);
    if (max === this.ms && max === p.ms) this.counter = Math.max(this.counter, p.counter) + 1;
    else if (max === this.ms) this.counter++;
    else if (max === p.ms) this.counter = p.counter + 1;
    else this.counter = 0;
    this.ms = max;
  }

  static format(ms: number, counter: number, node: string): string {
    return `${String(ms).padStart(13, '0')}:${String(counter).padStart(4, '0')}:${node}`;
  }

  static parse(stamp: string): { ms: number; counter: number; node: string } | null {
    const m = /^(\d{13}):(\d{4,}):(.+)$/.exec(stamp);
    if (!m) return null;
    return { ms: Number(m[1]), counter: Number(m[2]), node: m[3] };
  }

  static ms(stamp: string): number {
    return HLC.parse(stamp)?.ms ?? 0;
  }
}

export const MIN_HLC = '0000000000000:0000:';
