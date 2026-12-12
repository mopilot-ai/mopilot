// The order the phone gets ready in at launch: once the account is read, the relay token, the direct hosts and the paired computers are fetched side by side instead of one after another, and each step is marked in the launch trace.
import { mark } from './launchTrace';

/** `value => value`, noting the launch step it was reached at. */
export const marked =
  (step: string) =>
  <T>(value: T): T => {
    mark(step);
    return value;
  };

export async function restoreAccount<A extends { user?: unknown }>(o: {
  auth: { restore(): Promise<A | null>; relayToken(): Promise<unknown> };
  direct: { restore(): Promise<unknown> };
  /** Reads the paired computers and the pairing in progress (the seam the vault's one-read snapshot slots into). */
  updatePairs: () => Promise<unknown>;
}): Promise<A | null> {
  const account = await o.auth.restore().then(marked('account-restored'));
  // fetched while the rest is read, so the connect that follows finds it ready (one request at a time per sign-in; a failure is the connect's to report)
  if (account?.user) void o.auth.relayToken().catch(() => undefined);
  await Promise.all([account ? o.direct.restore() : undefined, o.updatePairs().then(marked('pairs-read'))]);
  return account;
}
