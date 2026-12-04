// What a chat page says of its own read: a first read that failed only because the connection is down waits quietly while the page reconnects and reads again by itself; any other failure, or one that went on a few reads in a row, is said (with Retry).
import { useCallback, useRef, useState } from 'react';
import { explain, OFFLINE, UNREACHED } from './client';
import { isGone } from './useChatRows';

/** First reads in a row that may fail quietly: the feed tries again after 2, 4 and 8 s, so about 14 s of reconnecting before the page says why. */
export const QUIET_TRIES = 3;

/** True when the `tries`-th first read in a row failed for a lost or missing connection and the page should still be reconnecting quietly. */
export function reconnectingQuietly(message: string, tries: number) {
  const said = explain(message);
  return tries <= QUIET_TRIES && (said === UNREACHED || said === OFFLINE);
}

/**
 * `lost`: the read's own failure, worded. `connected()`: a read answered or the chat was opened again. `failed(message, quiet, forget)`: a
 * read failed (`quiet`: a re-read under rows already shown); `forget` runs for a first read that is said.
 */
export function useReconnecting() {
  const [lost, setLost] = useState<string | null>(null);
  const [reconnecting, setReconnecting] = useState(false);
  const tries = useRef(0);
  const connected = useCallback(() => {
    tries.current = 0;
    setReconnecting(false);
    setLost(null);
  }, []);
  const failed = useCallback((message: string, quiet: boolean, forget: () => void) => {
    // a lost connection is no failure yet: the feed reads again by itself, and a reconnect reads from the start
    const still = !quiet && reconnectingQuietly(message, ++tries.current);
    setReconnecting(still);
    if (still) return;
    if (!quiet) forget();
    const said = explain(message);
    // a read the connection lost says nothing of the chat: a page that said it is gone keeps saying so
    setLost((was) => (isGone(was) && (said === UNREACHED || said === OFFLINE) ? was : said));
  }, []);
  return { lost, reconnecting, connected, failed };
}
