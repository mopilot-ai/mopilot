// Phone runtime: the shared state and services its split modules reach through one explicit object instead of closure variables.
import type { createPhoneVault } from '../../shared/remote/phoneVault.mjs';
import type { createPhoneAuth } from '../../shared/remote/phoneAuth.mjs';
import type { createPhonePairing } from '../../shared/remote/phonePairing.mjs';
import type { createPhoneRelay } from '../../shared/remote/phoneRelay.mjs';
import type { createPhoneSession } from '../../shared/remote/phoneSession.mjs';
import type { RemoteMessage } from '../../shared/remote/transport.mjs';
import type { CalmStatus } from './calmStatus';
import type { phonePrimitives } from './platform/crypto';
import type { createInboxGuard } from './inboxGuard';
import type { createInboxQueue } from './inboxQueue';
import type { createRelayRouting } from './relayRouting';
import type { createOutbox } from './outbox';
import type { createOutboxStore } from './outboxStore';
import type { presenceAcrossConnect } from './presence';
import type { Connection } from './runtimeConnect';
import type { Requests } from './runtimeRequest';
import type { MobileState } from './snapshot';
import type { MobileRuntime } from './contracts';
import type { DirectHosts } from './remote/directHosts';
import type { HostChatFlag } from './remote/hostChatFlag';

export type InboxEntry = { frame: { pair: string; ctr: number }; owner: number };
export type PhoneSession = ReturnType<typeof createPhoneSession>;
/** What the connection shows of itself while a computer is chosen. */
export type ConnectionPatch = Pick<MobileState, 'phase' | 'error' | 'refusal' | 'reconnect'> & { status: CalmStatus };

/** Everything the runtime's modules share. Plain fields read and write the runtime's own variables, so a module sees the same value the runtime does at every moment. */
export interface RuntimeContext {
  /** The computer removed this phone: forgotten here, and said. */
  removed(pair: string): void;
  readonly relayUrl: string;
  readonly plainRelay: boolean;
  readonly hostChat: Omit<HostChatFlag, 'setOverride'> | undefined;
  readonly prim: ReturnType<typeof phonePrimitives>;
  /** The connection's clock (linkClock.ts): never back, and through sleep. */
  readonly now: () => number;
  readonly state: MobileState;
  /**
   * Counts the sign-ins and pair sets: what belongs to one (its channels, its queue, a flow in progress) ends when it changes, and only
   * then. The screens have a count of their own, `state.generation`, which another chosen computer changes too. No socket changes either.
   */
  readonly generation: number;
  readonly runtime: MobileRuntime;
  vault: ReturnType<typeof createPhoneVault>;
  auth: ReturnType<typeof createPhoneAuth>;
  pairing: ReturnType<typeof createPhonePairing>;
  direct: DirectHosts | null;
  /** The chosen computer's channel. */
  session: PhoneSession | null;
  processing: object | null;
  routing: boolean;
  started: Promise<void> | null;
  readonly pairScope: {
    timer: ReturnType<typeof setTimeout> | null;
    task: Promise<unknown> | null;
    owner: string | null;
    cleanup: Promise<void> | null;
    /** The pairing the vault holds that this run is not making (pairLeftover.ts), and the attempt under way to take it back. */
    leftover: { owner: string; pairId: string; phase?: string } | null;
    taking: Promise<void> | null;
  };
  readonly channels: Map<string, PhoneSession>;
  readonly events: Set<(event: RemoteMessage) => void>;
  readonly inbox: ReturnType<typeof createInboxQueue<InboxEntry>>;
  readonly guard: ReturnType<typeof createInboxGuard>;
  readonly incoming: ReturnType<typeof createRelayRouting>;
  readonly relay: ReturnType<typeof createPhoneRelay>;
  readonly outbox: ReturnType<typeof createOutbox>;
  readonly outboxStore: ReturnType<typeof createOutboxStore>;
  readonly connectPresence: ReturnType<typeof presenceAcrossConnect>;
  readonly connection: Connection;
  readonly requests: Requests;
  /** What each computer can do for a repeated send, as it said last; asked again after it was away. */
  readonly sendIds: Map<string, boolean>;
  readonly resumeLastPair: (owner: number, first?: () => Promise<unknown>) => Promise<void>;
  readonly backToLast: (owner: number) => Promise<void>;
  readonly observeHello: (answer: Promise<unknown>, pairId: string) => void;
  publish(patch: Partial<MobileState>): void;
  /** Several changes the screens see as one. */
  batch(change: () => void): void;
  show(patch: ConnectionPatch): void;
  fail(error: unknown): void;
  /** Ends everything bound to this sign-in and its pairs; the connection closes. */
  disconnect(): void;
  /** The screens let go of the computer they were about. */
  leave(): void;
  updatePairs(owner?: number): Promise<void>;
  rememberPair(pairId: string | null): void;
  flushWhenRestored(pairId: string): void;
  addChannel(pairId: string, owner: number): PhoneSession;
  prepareChannels(owner: number): Promise<void>;
  drain(): Promise<void>;
}
