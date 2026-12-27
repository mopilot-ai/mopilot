// What the connection log says of the phone's own connection and of its computers: one line when either changes, with the reason and how long a gap was. A gap too short to be told on a page is still noted here.
import type { DownCause, Halt, LinkSnapshot, NetType } from './linkTypes';
import type { MacPresence, PresenceMap } from './presence';

type Add = (level: 'info' | 'ok' | 'warn', text: string) => void;

const NET: Partial<Record<NetType, string>> = { wifi: ' on Wi-Fi', cellular: ' on mobile data' };
const WHY: Record<DownCause, string> = {
  offline: 'this phone has no internet',
  refused: 'the relay turned this phone away',
  busy: 'the relay is full',
  // the socket says only that it is over: a relay that restarts, a network that is gone and a write that failed look alike
  closed: 'the network or the relay ended it',
  dialFailed: 'the relay did not answer',
  checkFailed: 'no answer in time',
};
/** Why this phone let its own socket go to open another, by the reason the link gives. A close with any other reason speaks for itself. */
const OWN: Record<string, string> = {
  'network changed': 'this phone changed networks',
  away: 'the app was away',
  'late wake': 'the app was away',
  'token expired': 'its sign-in ran out',
  'another computer': 'another computer was chosen',
  'asked by hand': 'asked for on this phone',
  'inbox overflow': 'more arrived than it could hold',
};
const ENDED: Record<Halt, string> = {
  unauthorized: 'this phone has to sign in again',
  notJoined: 'the computer no longer lists this phone',
  pairRemoved: 'the computer removed this phone',
  disabled: 'this account is switched off',
};
const COMPUTER: Record<MacPresence, string> = { online: 'is online', sleeping: 'went to sleep', gone: 'is offline' };

export function createConnectionNotes(add: Add) {
  let before: LinkSnapshot | null = null;
  /** Why the gap that is still open was last said to last: a dial that fails the same way every few seconds is one line. */
  let said: DownCause | null = null;
  /** What the change that comes next was for: this phone's own doing, or an end that has its line already. */
  let own: string | undefined;
  let ended = false;
  const seen = new Map<string, MacPresence>();
  return {
    /** This phone lets its socket go (createRelayTransport's `closing`); the link's own word follows. */
    closing(reason: string) {
      own = OWN[reason];
    },
    /** The connection is over until the person does something. */
    ended(why: Halt) {
      ended = true;
      add('warn', `Not connected: ${ENDED[why]}`);
    },
    link(now: LinkSnapshot, net: NetType) {
      const was = before;
      const mine = own;
      const told = ended;
      before = now;
      own = undefined;
      ended = false;
      if (now.state === 'up') {
        if (was?.state === 'up') return;
        const gap = was?.downSince && now.upSince ? Math.round((now.upSince - was.downSince) / 1000) : 0;
        said = null;
        add('ok', `Connected${NET[net] ?? ''}${gap ? ` after ${gap} s` : ''}`);
      } else if (now.state === 'idle') {
        said = null;
        if (was?.state === 'up' && !told) add('info', 'Connection closed while it was not needed');
      } else if (now.cause && now.cause !== said) {
        said = now.cause;
        if (mine && now.cause === 'closed') return add('info', `Reconnecting: ${mine}`);
        add('warn', `${was?.state === 'up' ? 'Connection lost' : 'Not connected'}: ${WHY[now.cause]}`);
      }
    },
    /** The computers as the relay tells them; `chosen` is the one on the screens. Their names stay out of a log that is copied and sent. */
    computers(presence: PresenceMap, chosen: string | null) {
      for (const [pair, { state }] of Object.entries(presence)) {
        if (seen.get(pair) === state) continue;
        seen.set(pair, state);
        add(state === 'online' ? 'ok' : 'info', `${pair === chosen ? 'The computer' : 'Another computer'} ${COMPUTER[state]}`);
      }
    },
  };
}
