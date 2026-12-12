// Whether a streamed reply's words are still fading, from the steps its reveal made: one change of state when the last word is opaque, and no frame loop of its own.
import { useEffect, useRef, useState } from 'react';
import { frameClock } from './frameClock';
import { fadeEnd, type Step } from './wordFade';

/** `steps` as the caller gave them, or the array held before when it says the same: a caller may build the list anew on every render. */
export function useSteadySteps(steps: readonly Step[]): readonly Step[] {
  const held = useRef(steps);
  const same =
    held.current.length === steps.length && steps.every((step, i) => step.at === held.current[i].at && step.time === held.current[i].time);
  if (!same) held.current = steps;
  return held.current;
}

/** Whether the words of `steps` are still fading: one change of state when the last is opaque, and no frame loop in this reply (the shared clock ticks the words that fade). */
export function useFading(steps: readonly Step[], on: boolean): boolean {
  const end = fadeEnd(steps);
  const [doneAt, setDoneAt] = useState(0);
  useEffect(() => {
    if (!on || !steps.length) return;
    frameClock.until(end);
    const wait = end - Date.now();
    if (wait <= 0) return setDoneAt(end);
    const timer = setTimeout(() => setDoneAt(end), wait);
    return () => clearTimeout(timer);
  }, [on, end, steps.length]);
  return on && steps.length > 0 && doneAt !== end && Date.now() < end;
}
