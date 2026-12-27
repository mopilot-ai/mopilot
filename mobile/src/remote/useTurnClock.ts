// What the phone saw of an open chat's turn, which the computer does not send: what ends the transcript, since when that is so, and whether the last turn failed.
import { useEffect, useMemo, useRef, useState } from 'react';
import { tailOf } from '../presentation/workingLine';

/** How the chat's list row says its last turn ended, where it did not simply finish. */
export type Ended = 'failed' | 'lost';

export function useTurnClock(o: {
  /** The computer's rows are in. */
  loaded: boolean;
  status: string | undefined;
  running: boolean;
  /** The rows as they are drawn, a message on its way to the computer included. */
  rows: Parameters<typeof tailOf>[0];
  /** The key of the last of them. */
  tailKey: string;
  /** What the computer's list says of the turn before the chat was opened. */
  ended?: string;
}) {
  const { loaded, status, running, rows, tailKey, ended } = o;
  const tail = useMemo(() => tailOf(rows), [rows]);
  // what was there when the chat opened began at a time nobody here saw: no time is claimed for it
  const [since, setSince] = useState<number | null>(null);
  const seen = useRef<string | null>(null);
  const now = JSON.stringify([tailKey, tail.type === 'step' && tail.running, running]);
  useEffect(() => {
    if (!loaded) {
      seen.current = null;
      setSince(null);
      return;
    }
    if (seen.current !== null && seen.current !== now) setSince(Date.now());
    seen.current = now;
  }, [loaded, now]);
  // a read again says "idle" of a turn that failed: what was seen of it stays until the next one runs
  const [turn, setTurn] = useState<'unseen' | 'ran' | 'failed'>('unseen');
  useEffect(() => {
    if (!loaded) return;
    if (running) setTurn('ran');
    else if (status === 'failed') setTurn('failed');
  }, [loaded, running, status]);
  const before: Ended | null = turn === 'unseen' && (ended === 'failed' || ended === 'lost') ? ended : null;
  return { tail, since, failed: running ? null : turn === 'failed' ? ('failed' as const) : before };
}
