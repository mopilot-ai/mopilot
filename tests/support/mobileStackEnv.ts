// The test state of one phone in the mobile full-stack rig: what the platform seams (socket, sign-in, foreground, network) read and the fault hooks change.
import type WebSocket from 'ws';
import type { Gate, LinkState } from './phoneLinkFaults.ts';
import type { memoryStorage } from './mobileStackStorage.ts';
import type { Relay } from './mobileStack.ts';

/** The network as the system names it (mobile/src/linkTypes.ts; the phone's own types stay out of the node typecheck). */
export type NetType = 'wifi' | 'cellular' | 'other' | 'none' | 'unknown';

export type PhoneEnv = {
  id: string;
  userId: string;
  relay: Relay;
  storage: ReturnType<typeof memoryStorage>;
  foreground: Set<(awayMs: number) => void>;
  background: Set<() => void>;
  /** The network the system names, and how long the app has been suspended in all. */
  net: NetType;
  slept: number;
  sockets: WebSocket[];
  refreshes: number;
  /** When set, the next sockets the phone opens fail (the phone is offline). */
  offline: boolean;
  /** The path to the relay and the account service's gates (see phoneLinkFaults.ts). */
  link: LinkState;
  mint: Gate;
  refresh: Gate;
  tokenTtl: number;
  /** The close code of each socket that closed. */
  closes: number[];
  /** The phone's sockets that are half open now: what it sends is lost and what the relay says never reaches it, with no close on either side. */
  silent: WeakSet<object>;
  /** The type of every message the phone sent the relay, in order. */
  sent: string[];
  /** The phone's network listeners. */
  network: Set<(net: NetType) => void>;
  /** When set, the receipts the phone sends for delivered frames are lost on the way. */
  dropAcks: boolean;
  /** The receipts the phone sent the relay, by counter. */
  acked: number[];
  /** How many times the phone tried to open the relay socket. */
  opened: number;
  /** Bytes the phone's relay sockets received and sent, text frames as they went over the wire. */
  bytes: { in: number; out: number };
};

/** What mobile/src/platform/lifecycle.ts gives the app, on the events a test makes; `current` is the phone being started. */
export const lifecycleSeam = (current: () => PhoneEnv) => ({
  isActive: () => true,
  onForeground: (listener: (awayMs?: number) => void, _laterMs?: number, onNetwork?: (net: NetType) => void, onBackground?: () => void) => {
    const env = current();
    env.foreground.add(listener);
    if (onNetwork) {
      env.network.add(onNetwork);
      // the system names the network it has as soon as it is asked
      onNetwork(env.net);
    }
    if (onBackground) env.background.add(onBackground);
    return () => {
      env.foreground.delete(listener);
      if (onNetwork) env.network.delete(onNetwork);
      if (onBackground) env.background.delete(onBackground);
    };
  },
});

/** The phone's clock (mobile/src/linkClock.ts) runs on while the app is suspended, though none of its timers do. */
export const linkClockSeam = (current: () => PhoneEnv) => ({
  createLinkClock: () => {
    const env = current();
    return () => Math.round(performance.now() + env.slept);
  },
});
