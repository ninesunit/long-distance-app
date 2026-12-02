import { describe, it, expect } from 'vitest';
import { ledgesFrom } from './desk';

const area = { x: 0, y: 0, width: 1920, height: 1040 };

describe('ledgesFrom', () => {
  it('turns a window top edge into a ledge', () => {
    const l = ledgesFrom([{ id: 'a', l: 200, t: 300, r: 900, b: 800 }], area);
    expect(l).toEqual([{ id: 'a', x0: 200, x1: 900, y: 300, front: false }]);
  });

  it('cuts away the parts covered by windows in front', () => {
    // front window (listed first) covers the middle of the back window's top edge
    const l = ledgesFrom(
      [
        { id: 'front', l: 400, t: 200, r: 700, b: 600, front: true },
        { id: 'back', l: 100, t: 300, r: 1000, b: 900 },
      ],
      area
    );
    const back = l.filter((x) => x.id === 'back').map((x) => [x.x0, x.x1]);
    expect(back).toEqual([
      [100, 400],
      [700, 1000],
    ]);
    expect(l.find((x) => x.id === 'front')?.front).toBe(true);
  });

  it('ignores maximized, tiny and off-screen-top windows, but lets them hide others', () => {
    const l = ledgesFrom(
      [
        { id: 'max', l: 0, t: 0, r: 1920, b: 1040, max: true },
        { id: 'under', l: 100, t: 300, r: 1000, b: 900 },
        { id: 'tiny', l: 100, t: 300, r: 180, b: 330 },
      ],
      area
    );
    expect(l).toEqual([]);
  });

  it('drops slivers too narrow to stand on', () => {
    const l = ledgesFrom(
      [
        { id: 'front', l: 150, t: 100, r: 960, b: 700 },
        { id: 'back', l: 100, t: 300, r: 1000, b: 900 },
      ],
      area
    );
    expect(l.filter((x) => x.id === 'back')).toEqual([]);
  });
});
