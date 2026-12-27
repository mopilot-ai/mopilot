// Shows that the phone is walking its counters forward to a computer far ahead of it, and has everything read again when it arrives.

/**
 * `phase` comes from the session. When the walk is done the frames inside the gap are gone, so `again` has the screens read what they show.
 */
export function catchUpHandler(live: () => boolean, publish: (patch: { catchingUp: boolean }) => void, again: () => void) {
  return (phase: 'start' | 'done' | 'failed') => {
    // only a start needs the computer to be the chosen one: a walk that ends after a switch or a sign-out must still clear the flag
    if (phase === 'start' && !live()) return;
    publish({ catchingUp: phase === 'start' });
    if (phase === 'done' && live()) again();
  };
}
