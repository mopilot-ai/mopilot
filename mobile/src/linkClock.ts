// The link's clock: it never runs backwards, and it counts the time the phone slept.

/**
 * `steady` (performance.now) never jumps, but may stand still while the phone sleeps; `wall` (Date.now) runs on through sleep, but a
 * person or a time server can set it back, and every deadline of the link would then wait for that jump. So the steady clock leads and
 * the wall clock may only push it ahead. A wall clock set ahead looks like a sleep, which costs one check of the link.
 */
export function createLinkClock(steady: () => number, wall: () => number): () => number {
  let ahead = Number.NEGATIVE_INFINITY;
  return () => {
    const at = steady();
    ahead = Math.max(ahead, wall() - at);
    return Math.round(at + ahead);
  };
}
