// Low disk or memory: the words, the once-a-day memory of what was dismissed, and the reading of this Mac and of a machine while something shows it.
import { useEffect, useState } from 'react';
import { native } from './native';
import { visiblePoll } from './visiblePoll';
import { noteIgnored } from './ignored';
import { lowKinds } from '../../shared/machineHealth.mjs';

export type LowKind = 'disk' | 'memory';
const DISMISSED = 'mopilot.lowResources';

export const lowText = (kind: LowKind) => (kind === 'disk' ? 'Low on disk space' : 'Low on memory');

const today = (now = new Date()) => `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;

function dismissals(): Partial<Record<LowKind, string>> {
  try {
    return JSON.parse(localStorage.getItem(DISMISSED) ?? '{}') ?? {};
  } catch (error) {
    noteIgnored('read the dismissed warnings', error);
    return {};
  }
}

/** Not again today, for this kind. */
export function dismissLow(kind: LowKind) {
  try {
    localStorage.setItem(DISMISSED, JSON.stringify({ ...dismissals(), [kind]: today() }));
  } catch (error) {
    noteIgnored('keep a dismissed warning', error);
  }
}

/**
 * The kind to show after a reading: the first that is low and not yet dismissed today. A line that showed and whose
 * cause has passed counts as dismissed, so a reading that moves around the limit warns once a day.
 */
export function nextLow(kinds: LowKind[], shown: LowKind | null): LowKind | null {
  if (shown && !kinds.includes(shown)) dismissLow(shown);
  const done = dismissals();
  return kinds.find((kind) => done[kind] !== today()) ?? null;
}

/** How often to read: this Mac every minute; a machine, which is asked over the network, every five. */
const readEvery = (of: string) => (of === 'local' ? 60_000 : 300_000);

/** Reads now and again while mounted: `local` is this Mac, else a machine's id; null reads nothing. */
function useHealth(of: string | null) {
  const [kinds, setKinds] = useState<LowKind[]>([]);
  useEffect(() => {
    setKinds([]);
    if (!of) return;
    let alive = true;
    // a read that throws at once costs only this line, never what it stands on
    const once = () =>
      void Promise.resolve()
        .then(() => (of === 'local' ? native.resources.health() : native.host.health(of)))
        .then(
          (health) => alive && setKinds(lowKinds(health)),
          // a Host older than the feature, or a machine that went away: no warning
          (error) => noteIgnored('read a computer’s free disk and memory', error),
        );
    once();
    const stop = visiblePoll(`health:${of}`, readEvery(of), once);
    return () => {
      alive = false;
      stop();
    };
  }, [of]);
  return kinds;
}

/** This Mac's line under the chats, with its dismissal. */
export function useLocalWarning() {
  const kinds = useHealth('local');
  const [shown, setShown] = useState<LowKind | null>(null);
  useEffect(() => {
    setShown((was) => nextLow(kinds, was));
  }, [kinds]);
  // only a line that shows can be dismissed
  const dismiss = () => {
    dismissLow(shown!);
    setShown(nextLow(kinds, null));
  };
  return { kind: shown, dismiss };
}

/** The short warning for a machine's row and its chats, or null. */
export function useMachineWarning(hostId: string | null): string | null {
  const kinds = useHealth(hostId);
  return kinds.length ? kinds.map(lowText).join(' · ') : null;
}
