// A shared frame clock for fading words: it ticks once a frame while a fade is running and stops by itself, so a streamed reply redraws only the words that fade, not the blocks around them.

export type FrameClock = {
  /** `useSyncExternalStore`'s subscribe: the loop runs while anyone listens and a fade is due. */
  subscribe(listener: () => void): () => void;
  /** How many frames have ticked: the store snapshot that changes once a frame and not otherwise. */
  frame(): number;
  /** Words are fading until `time` (Date.now() ms): the loop runs until then. */
  until(time: number): void;
};

type Env = { now: () => number; raf: (cb: () => void) => unknown; caf: (handle: unknown) => void };

export function createFrameClock(env: Env): FrameClock {
  const listeners = new Set<() => void>();
  let frames = 0;
  let end = 0;
  // frames left: it bounds the loop should the time stand still
  let budget = 0;
  let handle: unknown = null;
  const running = () => handle !== null;
  const tick = () => {
    handle = null;
    frames += 1;
    for (const listener of [...listeners]) listener();
    if (env.now() < end && listeners.size && --budget > 0) handle = env.raf(tick);
  };
  const start = () => {
    if (running() || !listeners.size || env.now() >= end) return;
    handle = env.raf(tick);
  };
  return {
    subscribe(listener) {
      listeners.add(listener);
      start();
      return () => {
        listeners.delete(listener);
        if (!listeners.size && running()) {
          env.caf(handle);
          handle = null;
        }
      };
    },
    frame: () => frames,
    until(time) {
      end = Math.max(end, time);
      budget = Math.max(budget, Math.ceil((end - env.now()) / 8) + 1);
      start();
    },
  };
}

/** The app's clock, on the platform's frames. */
export const frameClock = createFrameClock({
  now: () => Date.now(),
  raf: (cb) => requestAnimationFrame(cb),
  caf: (handle) => cancelAnimationFrame(handle as number),
});
