// How long something has been under way, once there is something to say about it: null for its first ten seconds, and when nobody saw it begin; then the time, a second at a time.
import { useEffect, useState } from 'react';
import { SAY_TIME_MS } from '../presentation/workingLine';

export function useElapsed(since: number | null): number | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (since === null) return;
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      setNow(Date.now());
      timer = setTimeout(tick, 1000);
    };
    // nothing is drawn again before there is a time to show
    timer = setTimeout(tick, Math.max(0, since + SAY_TIME_MS - Date.now()));
    return () => clearTimeout(timer);
  }, [since]);
  const ms = since === null ? 0 : now - since;
  return ms >= SAY_TIME_MS ? ms : null;
}
