// The fade's clock for a streaming reply: records a step whenever the reply's plain text grows, and runs a frame loop only while words are still fading.
import { useEffect, useRef, useState } from 'react';
import { fadeEnd, liveSteps, type Step } from './fade';

/** The steps still fading and the frame's time, or null when every word is opaque (nothing is scheduled then). */
export type Live = { steps: readonly Step[]; now: number } | null;

/**
 * `total` is the plain length of `source`. When it grows while `fade` is on, a step starts where it was and shows at `clock()`;
 * text there at mount never fades, and a reply that gets shorter (a correction) forgets its steps. A plain text that gets
 * shorter while the source only grew (raw pipes turning into a table) is not a correction: the fades before the cut run on. A frame loop sets the
 * time once a frame for as long as words fade, so only the blocks the steps reach draw again, and stops once the last word
 * is opaque. Turning `fade` off records no more steps and lets the running fades play out.
 */
export function useFade(total: number, source: string, fade: boolean, clock: () => number): Live {
  const seen = useRef<{ total: number; source: string; steps: Step[] }>({ total, source, steps: [] });
  const state = seen.current;
  const appended = source.startsWith(state.source);
  state.source = source;
  if (total !== state.total) {
    if (total < state.total) state.steps = appended ? state.steps.filter((step) => step.at < total) : [];
    else if (fade) {
      const time = clock();
      state.steps = [...liveSteps(state.steps, time), { at: state.total, time }];
    }
    state.total = total;
  }
  const { steps } = state;
  const [now, setNow] = useState(clock);
  const latest = useRef(steps);
  latest.current = steps;
  const last = steps.length ? steps[steps.length - 1]!.time : null;
  useEffect(() => {
    if (last === null) return;
    let frame = 0;
    // the frame count bounds the loop should the clock stand still
    let frames = Math.ceil((fadeEnd(latest.current) - last) / 8);
    const tick = () => {
      const time = clock();
      setNow(time);
      if (time < fadeEnd(latest.current) && --frames > 0) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [last, clock]);
  return steps.length > 0 && now < fadeEnd(steps) ? { steps, now } : null;
}
