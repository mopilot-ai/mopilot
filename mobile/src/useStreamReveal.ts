// Paces a streaming reply as a flow: one reveal a frame at a speed that eases toward what the backlog asks (presentation/frameReveal.ts), cut where the Markdown is safe (src/lib/streamCut.ts).
import { useCallback, useEffect, useRef, useState } from 'react';
import { FLOW, FrameReveal, flowCut } from './presentation/frameReveal';
import { catchingUp } from './catchUp';
import { liveSteps, type Step } from './presentation/wordFade';

/**
 * The part of `text` to show now. Text already there when the row mounts shows whole; what arrives after shows a few characters
 * a frame, each cut where its Markdown is complete, so bursts of deltas read as a steady flow and nothing shown changes form when the
 * rest arrives. A reply that stopped streaming drains what is left within FLOW.finishMs. Text that changes without streaming was
 * replaced, not written: it shows whole, in the same frame.
 */
export function useStreamReveal(id: string, text: string, streaming: boolean): string {
  return useStreamRevealSteps(id, text, streaming).shown;
}

/** As useStreamReveal, and the steps that revealed the text (where each began, when it showed) for per-word fades. */
export function useStreamRevealSteps(id: string, text: string, streaming: boolean): { shown: string; steps: Step[] } {
  const flow = useRef<FrameReveal | null>(null);
  flow.current ??= new FrameReveal(text.length);
  const [shown, setShown] = useState(text.length);
  const target = useRef(text);
  target.current = text;
  const live = useRef(streaming);
  live.current = streaming;
  /** The reply streams, or what it left is still draining. */
  const flowing = useRef(streaming);
  /** When text last arrived: a reply quiet for FLOW.quietMs shows what it held back (its last word, an open link). */
  const arrivedAt = useRef(0);
  const wake = useRef<(() => void) | null>(null);
  const steps = useRef<Step[]>([]);

  useEffect(() => {
    const f = flow.current!;
    // Corrections invalidate old reveal offsets; the retained prefix is already visible.
    if (text.length < f.target) steps.current = [];
    if (text.length > f.target) arrivedAt.current = Date.now();
    f.push(text.length);
    flowing.current ||= streaming;
    // back in front after being away: what arrived meanwhile shows now, unpaced and without the word fade
    if (catchingUp() || !flowing.current) {
      steps.current = [];
      f.flush();
    }
    setShown(f.shown);
    if (!streaming) f.finish();
    if (!streaming && f.done) flowing.current = false;
    wake.current?.();
  }, [text, streaming]);

  const record = useCallback((from: number) => {
    const now = Date.now();
    steps.current = [...liveSteps(steps.current, now), { at: from, time: now }];
  }, []);

  useEffect(() => {
    const f = flow.current!;
    let frame: number | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let lastNow = -1;
    const stop = () => {
      if (frame !== null) cancelAnimationFrame(frame);
      if (timer !== null) clearTimeout(timer);
      frame = timer = null;
    };
    const run = () => {
      frame = timer = null;
      const now = Date.now();
      const again = now === lastNow;
      lastNow = now;
      const from = f.shown;
      const quiet = now - arrivedAt.current >= FLOW.quietMs;
      const showed = f.tick(now, flowCut(id, target.current, !live.current || quiet));
      if (showed > 0) {
        record(from);
        setShown(f.shown);
      }
      if (f.done) {
        flowing.current = live.current;
        return;
      }
      // held back while the reply pauses: shown once the pause has lasted quietMs; otherwise the next frame
      if (f.held) timer = setTimeout(run, Math.max(1, Math.ceil(arrivedAt.current + FLOW.quietMs - now)));
      // a frame that finds the clock where it was (a clock that stands still) waits a few ms instead of asking for the next frame at once
      else if (again) timer = setTimeout(run, 8);
      else frame = requestAnimationFrame(run);
    };
    wake.current = () => {
      stop();
      if (!f.done) frame = requestAnimationFrame(run);
    };
    return () => {
      wake.current = null;
      stop();
    };
  }, [id, record]);

  const whole = shown >= text.length || !(streaming || flowing.current);
  return { shown: whole ? text : text.slice(0, shown), steps: steps.current };
}
