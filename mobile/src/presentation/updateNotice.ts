// Which side must update for the chat on screen (shared/compat.mjs), and the words the notice says: this phone, the Mac, or the machine's Host.
import { FLOORS, updateLine, updateNeed } from '../../../shared/compat.mjs';

/** What the other end said of itself: a Mac's `machine.hello`, or a machine's `host.status`. `name` is the computer the notice names. */
export type Peer = { kind: 'mac' | 'host'; name: string; version: unknown; floors: unknown };
export type UpdateNotice = { text: string; phone: boolean };

/** @param floors this build's floors; tests raise one. */
export function updateNotice(phoneVersion: unknown, peer: Peer, floors: typeof FLOORS = FLOORS): UpdateNotice | null {
  const need = updateNeed({
    pair: peer.kind === 'mac' ? 'phoneMac' : 'phoneHost',
    mine: { side: 'phone', version: phoneVersion },
    theirs: { side: peer.kind, version: peer.version, floors: peer.floors },
    floors,
  });
  if (!need) return null;
  const phone = need.side === 'phone';
  return { phone, text: updateLine(phone ? 'this phone' : peer.name) };
}
