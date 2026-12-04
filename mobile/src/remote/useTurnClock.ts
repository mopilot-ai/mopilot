// What the phone saw of an open chat's turn, which the computer does not send: when it began and how long it took, what ends the transcript, and since when that last grew.
import { useEffect, useMemo, useState } from 'react';
import { tailOf } from '../presentation/workingLine';
import { tick, type Clock } from '../presentation/toolRuns';

export function useTurnClock(o: {
  /** The computer's rows are in. */
  loaded: boolean;
  status: string | undefined;
  running: boolean;
  rows: Parameters<typeof tailOf>[0];
  /** The key of the transcript's last row; a step the rows leave out (the wrap-up) ends the turn's reply too. */
  tailKey: string;
}) {
  const { loaded, status, running, rows, tailKey } = o;
  // set after the status changes, so in the commit where a turn has just ended it still says the turn ran: the end line is kept on `clock.active`, or it would leave for a commit and the chat dip by its height (#4826)
  const [clock, setClock] = useState<Clock>(null);
  useEffect(() => {
    setClock((old) => (loaded ? tick(old, status, Date.now()) : null));
  }, [loaded, status]);
  // what ends the transcript names the working line's activity; the thinking copy grows from when it last changed
  const tail = useMemo(() => tailOf(rows), [rows]);
  const [since, setSince] = useState(() => Date.now());
  useEffect(() => {
    void tailKey; // a new row ends the transcript
    void running; // or the turn starts or resumes
    setSince(Date.now());
  }, [tailKey, running]);
  return { clock, tail, since };
}
