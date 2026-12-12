// Renews the account's token on the open relay socket before the relay's grace runs out, for as long as the connection it was scheduled for lives.

const MAX_WAIT_MS = 10 * 60 * 1000;
const EARLY_MS = 60_000;

export function createRelayRefresh(o: {
  token: (force: boolean) => Promise<string>;
  authenticate: (token: string) => Promise<unknown>;
  /** When the relay token in use expires (epoch ms). */
  expiresAt: () => number;
  generation: () => number;
  /** The renewal failed for the connection that is still live. */
  lost: (error: unknown) => void;
}) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const stop = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };
  function schedule(owner: number) {
    stop();
    timer = setTimeout(
      async () => {
        try {
          const token = await o.token(true);
          if (owner !== o.generation()) return;
          await o.authenticate(token);
          if (owner === o.generation()) schedule(owner);
        } catch (error) {
          // a socket that closed under the renewal is the close handler's to answer (a quiet reopen schedules the next renewal)
          if (owner === o.generation() && !(error instanceof Error && error.message === 'relay disconnected')) o.lost(error);
        }
      },
      Math.max(1000, Math.min(MAX_WAIT_MS, o.expiresAt() - Date.now() - EARLY_MS)),
    );
  }
  return { schedule, stop };
}
