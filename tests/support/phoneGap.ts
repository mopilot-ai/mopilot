// What the phone of the full-stack rig says while its connection is away, and a request that waits for the way back: neither takes a busy machine for a fault.
import { RECONNECT_DELAY_MS } from '../../mobile/src/calmStatus.ts';
import { until } from './mobileStack.ts';

/**
 * The phone shows nothing of an earlier outage any more. Its words stay at least 1.5 s once drawn, and a gap that starts
 * meanwhile goes on under them, in sight from its first moment (mobile/src/calmStatus.ts).
 */
export const calm = (phone: { snap: () => any }) =>
  until(() => {
    const { phase, calm: shown } = phone.snap();
    return phase === 'online' && !shown?.line && !shown?.chip;
  }, 'the phone to show nothing of the last outage');

/**
 * Listens from now on to every phase but online that the phone shows. A phone that has just shown an outage must be `calm`
 * first. A gap is shown once it has lasted RECONNECT_DELAY_MS: whether the way back is shorter depends on the machine, so a
 * test cannot ask that nothing is ever shown; what was shown sooner than that (`early`) is wrong on any machine.
 */
export function listenForGaps(phone: { runtime: any; snap: () => any }) {
  const from = Date.now();
  const shown: { phase: string; afterMs: number }[] = [];
  const stop: () => void = phone.runtime.subscribe(() => {
    const { phase } = phone.snap();
    if (phase !== 'online') shown.push({ phase, afterMs: Date.now() - from });
  });
  return { stop, shown, early: () => shown.filter((s) => s.afterMs < RECONNECT_DELAY_MS) };
}

/** The computer's hello once a request goes through: asked again while the connection is being replaced, which refuses or ends the ones that meet it half way. */
export async function reachable(phone: { ask: (method: string) => Promise<any> }, ms = 30_000) {
  let hello: any;
  await until(
    () =>
      phone.ask('machine.hello').then(
        (answer) => ((hello = answer), true),
        () => false,
      ),
    'a request to go through',
    ms,
  );
  return hello;
}
