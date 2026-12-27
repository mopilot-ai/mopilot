// Why a connection to a computer did not come about, which of those reasons waiting fixes, and the few it never does.
import { RelayRefused } from '../../shared/remote/relayRefusal.mjs';
import { accountRequiresSignIn, REFRESH_SERVICE_UPDATE } from './accountRecovery';

/** The relay is reachable but the computer is not there (asleep, off, or its app closed). */
export class Unreachable extends Error {}
/** The relay does not list the computer as joined to this phone: it was removed, and waiting will not bring it back. */
export class NotJoined extends Error {
  /** The name of the computer, as the phone listed it. */
  readonly computer: string | null | undefined;
  constructor(message: string, computer?: string | null) {
    super(message);
    this.computer = computer;
  }
}
/** A newer connection took over while this one was opening; it is not a failure of the computer. */
export class ConnectionCancelled extends Error {
  constructor() {
    super('Connection cancelled');
  }
}

/** A relay refusal that ends by itself: it is full, or the account has its most devices connected. One switched off for the account does not. */
export const isPassingRefusal = (error: unknown): error is RelayRefused => error instanceof RelayRefused && error.refusal !== 'disabled';

/** A miss worth waiting out: the computer or the network is away, the relay is full, or the account service is briefly down. A removed pair or a refused account is not. */
export function isTransient(error: unknown) {
  if (error instanceof Unreachable || error instanceof TypeError || isPassingRefusal(error)) return true;
  if (error instanceof SyntaxError || (error instanceof Error && error.name === 'AbortError')) return true;
  return (
    error instanceof Error &&
    /^(relay (connection|disconnected|acknowledgement timed out)|Aborted$|Account service returned HTTP (5\d\d|408|425|429)|Network request failed$|fetch failed(: (The Internet connection appears to be offline|The network connection was lost|The request timed out|A server with the specified hostname could not be found|Could not connect to the server)\.?)?$)/.test(
      error.message,
    )
  );
}

const FINAL_WORDS = [
  'sign in required',
  'account changed',
  'no relay token source',
  'invalid relay token response',
  REFRESH_SERVICE_UPDATE,
];

/**
 * What dialling again never fixes: the account service refused this sign-in or this build. Everything else is tried again, whatever it
 * says (a captive page breaks TLS, a proxy or a firewall answers with its own 403 or 407, a locked phone cannot read its keychain): a link
 * that gives up on words it does not know stays down until someone taps.
 */
export const isFinal = (error: unknown) =>
  error instanceof Error && (accountRequiresSignIn(error.message) || FINAL_WORDS.includes(error.message));
