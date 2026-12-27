// What a failed connection means to the phone runtime: the relay's refusal in it, and the line a person reads.
import { RelayRefused, type RelayRefusal } from '../../shared/remote/relayRefusal.mjs';
import { RemoteCryptoError } from '../../shared/remote/crypto.mjs';
import { PAIR_LOST_LINE } from './pairLost';
import { NotJoined } from './linkErrors';

export type { RelayRefusal };

/** The relay's refusal in a failed connect, or null for any other failure. */
export const refusalIn = (error: unknown): RelayRefusal | null => (error instanceof RelayRefused ? error.refusal : null);

/** The phone could not read or write its own store: SQLite's words for a full disk (13, 14, "database or disk is full") and the system's. */
const NO_ROOM = /database or disk is full|unable to open database file|disk I\/O error|no space left on device|NSFileWriteOutOfSpaceError/i;
export const NO_ROOM_LINE = 'This phone is out of storage. Free some space, then open MoPilot again.';

/** A pairing that ended at the computer (removed there, or revoked from the account) says so, with the way back. */
const REMOVED = 'To add it again, open Connect your phone there and scan the code.';
export const removedLine = (name?: string | null) => `${name?.trim() || 'This computer'} is no longer paired with this phone. ${REMOVED}`;
/** That line stands until the person does something: a connection to another computer must not wipe it. */
export const isRemovedLine = (line: string | null | undefined) => !!line?.endsWith(REMOVED);

/** The line an error shows on the home screen: one the person can do something about says what (a computer too far ahead, a full phone), any other keeps its own words. */
export function errorLine(error: unknown) {
  if (error instanceof RemoteCryptoError && error.code === 'lost') return PAIR_LOST_LINE;
  if (!(error instanceof Error)) return 'Operation failed';
  if (error instanceof NotJoined) return removedLine((error as NotJoined).computer);
  return NO_ROOM.test(error.message) ? NO_ROOM_LINE : error.message;
}
