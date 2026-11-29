// Where the phone's conversation sheet rests. Positions are the sheet's
// translateY in px, so `full` is the smallest and `peek` the largest.

export type Snap = 'peek' | 'half' | 'full';
export type SnapPoints = Record<Snap, number>;

// How much chat the half snap keeps in view above the composer.
const CHAT_ROOM = 140;

// halfSnap places the half snap 45% down the sheet, higher when the matter
// above the chat (chatTop, from the sheet's top) would leave the chat less
// than CHAT_ROOM px above the composer; never above full nor below peek.
export function halfSnap({
  height,
  peek,
  dock,
  chatTop,
}: {
  height: number;
  peek: number;
  dock: number;
  chatTop: number;
}): number {
  const roomy = height - dock - chatTop - CHAT_ROOM;
  return Math.max(0, Math.min(peek, Math.round(height * 0.45), roomy));
}

// A release faster than this (px/ms) is a flick: it moves on one snap in its
// direction whatever the distance.
export const FLICK = 0.11;

const order: Snap[] = ['peek', 'half', 'full'];

export function nextSnap(snap: Snap): Snap {
  return order[(order.indexOf(snap) + 1) % order.length];
}

// settleSnap picks where a released sheet goes from where it is and how fast
// it was moving (positive = down): a flick goes to the next snap that way, a
// slow release to the nearest one.
export function settleSnap(
  y: number,
  velocity: number,
  points: SnapPoints,
): Snap {
  const byPosition = order.toSorted((a, b) => points[a] - points[b]);
  if (velocity > FLICK) {
    return byPosition.find((snap) => points[snap] > y + 1) ?? 'peek';
  }
  if (velocity < -FLICK) {
    return byPosition.findLast((snap) => points[snap] < y - 1) ?? 'full';
  }
  return byPosition.reduce((best, snap) =>
    Math.abs(points[snap] - y) < Math.abs(points[best] - y) ? snap : best,
  );
}

// rubberBand lets a drag pass the ends with growing resistance instead of a
// hard stop.
export function rubberBand(y: number, min: number, max: number): number {
  const give = (d: number) => 120 * (1 - 1 / ((d * 0.55) / 120 + 1));
  if (y < min) return min - give(min - y);
  if (y > max) return max + give(y - max);
  return y;
}

export interface DragSample {
  y: number;
  t: number;
}

// trackDrag keeps a drag's pointer samples from about the last 100ms, so the
// release speed is how fast the finger left, not the drag's average.
export function trackDrag(samples: DragSample[], y: number, t: number) {
  samples.push({ y, t });
  while (samples.length > 2 && t - samples[0].t > 100) samples.shift();
}

// dragVelocity is the release speed in px/ms (positive = down).
export function dragVelocity(samples: DragSample[]): number {
  const first = samples[0];
  const last = samples.at(-1);
  if (!first || !last || last.t <= first.t) return 0;
  return (last.y - first.y) / (last.t - first.t);
}
