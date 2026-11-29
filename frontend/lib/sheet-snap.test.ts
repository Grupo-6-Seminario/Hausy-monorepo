import { describe, expect, it } from 'vitest';

import {
  dragVelocity,
  nextSnap,
  rubberBand,
  settleSnap,
  trackDrag,
  type DragSample,
} from './sheet-snap';

// translateY of each snap on a 700px sheet: full at the top.
const points = { full: 0, half: 350, peek: 600 };

describe('settleSnap', () => {
  it('settles a slow release on the nearest snap', () => {
    expect(settleSnap(120, 0.05, points)).toBe('full');
    expect(settleSnap(300, -0.05, points)).toBe('half');
    expect(settleSnap(520, 0, points)).toBe('peek');
  });

  it('moves a flick on to the next snap in its direction, whatever the distance', () => {
    // From half, 20px up and fast: full, though half is nearer.
    expect(settleSnap(330, -0.2, points)).toBe('full');
    // From half, 20px down and fast: peek.
    expect(settleSnap(370, 0.2, points)).toBe('peek');
    // From just under full, down: half, not past it.
    expect(settleSnap(40, 0.5, points)).toBe('half');
  });

  it('needs more than 0.11 px/ms to count as a flick', () => {
    expect(settleSnap(330, -0.11, points)).toBe('half');
    expect(settleSnap(330, -0.12, points)).toBe('full');
  });

  it('stays at the end it is flicked past', () => {
    expect(settleSnap(-30, -1, points)).toBe('full');
    expect(settleSnap(640, 1, points)).toBe('peek');
  });
});

describe('nextSnap', () => {
  it('cycles peek, half, full and back to peek', () => {
    expect(nextSnap('peek')).toBe('half');
    expect(nextSnap('half')).toBe('full');
    expect(nextSnap('full')).toBe('peek');
  });
});

describe('rubberBand', () => {
  it('moves 1:1 inside the bounds', () => {
    expect(rubberBand(200, 0, 600)).toBe(200);
  });

  it('resists past either end, less the further it goes, without stopping', () => {
    const near = rubberBand(-20, 0, 600);
    const far = rubberBand(-200, 0, 600);
    expect(near).toBeLessThan(0);
    expect(near).toBeGreaterThan(-20);
    expect(far).toBeLessThan(near);
    expect(far - near).toBeLessThan(180 * 0.5);
    expect(rubberBand(640, 0, 600)).toBeGreaterThan(600);
    expect(rubberBand(640, 0, 600)).toBeLessThan(640);
  });
});

describe('dragVelocity', () => {
  it('measures the last 100ms of a drag, not the slow start', () => {
    const samples: DragSample[] = [{ y: 0, t: 0 }];
    // 400ms of creeping 10px, then 60px in the last 50ms.
    trackDrag(samples, 5, 200);
    trackDrag(samples, 10, 400);
    trackDrag(samples, 40, 425);
    trackDrag(samples, 70, 450);
    expect(dragVelocity(samples)).toBeCloseTo(60 / 50);
  });

  it('is zero for a press that never moved in time', () => {
    expect(dragVelocity([{ y: 10, t: 5 }])).toBe(0);
  });
});
