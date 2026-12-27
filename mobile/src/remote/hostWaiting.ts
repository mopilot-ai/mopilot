// The messages that wait for a machine the phone reaches itself: they go once each time the machine answers again, and while one waits somebody keeps looking for the machine.
import type { QueuedSend } from '../outbox';

/** How often a machine that a message waits for is looked for. The relay says at once that it is back while the phone's lane is up, and a message that waits keeps it up. */
export const LOOK_MS = 30_000;

export function createHostWaiting(o: {
  machines: () => { machineId: string }[];
  /** What the phone knows of its own path to a machine. */
  link: (machineId: string) => 'up' | 'down' | 'unknown';
  items: () => QueuedSend[];
  flush: (machineId: string) => void;
  /** Looks for the machines every `ms`; returns the stop. */
  watch: (ms: number) => () => void;
}) {
  const there = new Set<string>();
  let stop: (() => void) | null = null;
  const rest = () => {
    stop?.();
    stop = null;
  };
  return {
    /** After any change of the paths or the messages. */
    changed() {
      const ids = o.machines().map((r) => r.machineId);
      // told once per return and not by every change: a message that did not go is a change too, and would be sent again without end
      const back = ids.filter((id) => o.link(id) === 'up' && !there.has(id));
      there.clear();
      for (const id of ids) if (o.link(id) === 'up') there.add(id);
      for (const id of back) o.flush(id);
      const waits = o.items().some((i) => i.status === 'queued' && ids.includes(i.pairId));
      if (!waits) rest();
      else stop ??= o.watch(LOOK_MS);
    },
    /** Nothing is looked for any more (sign-out). */
    rest,
  };
}
