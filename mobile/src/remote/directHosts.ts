// The phone's direct path to its Hosts, made once per signed-in vault (X3): the Host lane on the relay (`?as=hostlink`, the account's token), the sessions of shared/remote/phoneHosts.mjs on it, and the card store the machine page reads.
import { createPhoneHosts } from '../../../shared/remote/phoneHosts.mjs';
import type { NetType } from '../linkTypes';
import type { RelayTokens } from '../relayTransport';
import { createCardStore } from './hostCards';
import { createHostChatKit, type StartedChat } from './hostChat';
import { createHostLane, LANE_LOST } from './hostLane';
import { createHostWaiting } from './hostWaiting';

type Prim = Parameters<typeof createPhoneHosts>[0]['prim'];
type Vault = Parameters<typeof createPhoneHosts>[0]['vault'];

/** The Host lane's address for the relay's WebSocket URL. */
export const hostLaneUrl = (url: string) => `${url}${url.includes('?') ? '&' : '?'}as=hostlink`;

const bytesHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

export type DirectHosts = ReturnType<typeof createDirectHosts>;

export function createDirectHosts(o: {
  prim: Prim;
  vault: Vault & {
    /** The chats the phone started on each Host, kept in the vault (phoneVault.mjs); a vault without them keeps none. */
    getStarted?: () => Promise<Record<string, unknown>>;
    setStarted?: (machineId: string, chats: StartedChat[]) => Promise<unknown>;
    /** The messages that wait for a machine; a vault without them keeps none. */
    getHostOutbox?: () => Promise<{ user?: string; items?: unknown } | null>;
    setHostOutbox?: (saved: { user: string; items: unknown[] } | null) => Promise<unknown>;
  };
  relayUrl: string;
  auth: RelayTokens;
  /** The link's clock, timer and randomness (the same as the Mac lane's); the real ones when not given. */
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => () => void;
  random?: () => number;
  /** How long a Host gets to answer a request, and the short question after a read that timed out (the sessions' own limits when not given). */
  requestMs?: number;
  checkMs?: number;
  /** How long the lane is kept after its last use (the lane's own limit when not given). */
  idleMs?: number;
  // biome-ignore lint/suspicious/noExplicitAny: the platform's WebSocket, typed by createPhoneRelay's own contract
  open: (url: string, token: string) => any;
  deviceName: () => string;
  /** The host-chat flag (hostChatFlag.ts): read for every chat, and told what the Mac says. */
  hostChat?: {
    on: () => boolean;
    why: () => 'saved' | 'build' | 'mac' | 'off';
    told: (on: boolean, mac?: string) => void;
    subscribe: (fn: () => void) => () => void;
  };
  /** A request to the Mac over the phone channel (`machines.enroll`, `machines.forget`). */
  // biome-ignore lint/suspicious/noExplicitAny: the Mac's answers are read by shared/remote/phoneDirectEnroll.mjs, which checks them
  request: (method: string, params: Record<string, unknown>) => Promise<any>;
}) {
  const cards = createCardStore();
  const listeners = new Set<() => void>();
  const changed = () => listeners.forEach((fn) => fn());
  cards.subscribe(changed);
  // the flag's late read or a Mac's answer changes what the screens that follow it show
  o.hostChat?.subscribe(changed);
  // the lane's frames and presence go to the sessions made below, which exist by the time the first one arrives
  const kit = createHostChatKit({
    phones: () => phones,
    held: () => phones.holdsChanged(),
    cards,
    newId: () => bytesHex(o.prim.randomBytes(16)),
    changed,
    store:
      o.vault.getStarted && o.vault.setStarted
        ? { load: () => o.vault.getStarted!(), save: (m, c) => o.vault.setStarted!(m, c) }
        : undefined,
    waiting:
      o.vault.getHostOutbox && o.vault.setHostOutbox ? { getOutbox: o.vault.getHostOutbox, setOutbox: o.vault.setHostOutbox } : undefined,
    enabled: o.hostChat?.on,
    why: o.hostChat?.why,
    told: o.hostChat?.told,
  });
  // the Host's own list of a machine's chats is read once when the machine first answers in a session (a new pairing, a Host that came back), and
  // again at each probe; a machine that cannot list is not asked again by every change, and a read in flight is shared
  const synced = new Set<string>();
  const reading = new Map<string, Promise<boolean>>();
  const sync = (machineId: string) => {
    synced.add(machineId);
    let going = reading.get(machineId);
    if (!going) reading.set(machineId, (going = kit.sync(machineId).finally(() => reading.delete(machineId))));
    return going;
  };
  const ended = (machineId: string) => {
    synced.delete(machineId);
    kit.chats.sessionEnded(machineId);
  };
  // one lane for the vault's life: it holds no socket until a Host is used, and none a while after the last use
  const lane = createHostLane({
    url: hostLaneUrl(o.relayUrl),
    open: o.open,
    auth: o.auth,
    onFrame: (frame) => phones.handleFrame(frame),
    onEvent: (event) => phones.handleEvent(event as Parameters<typeof phones.handleEvent>[0]),
    onAbsent: (pair) => phones.absent(pair),
    // a socket that went away leaves its sessions with nothing on them: they end, and the lane is already dialling again
    onLost: () => phones.laneLost(LANE_LOST),
    // nothing has used it for a while: the sessions that linger (a card read opened them) go with it
    onIdle: () => phones.laneIdle(),
    now: o.now,
    setTimer: o.setTimer,
    random: o.random,
    idleMs: o.idleMs,
  });
  const phones: ReturnType<typeof createPhoneHosts> = createPhoneHosts({
    onEvent: kit.chats.onEvent,
    onSessionEnd: ended,
    // direct access given up: the machine's chats go, and when it is enrolled again its list is read again (not skipped as already read)
    onForget: (machineId: string, key?: string) => {
      synced.delete(machineId);
      kit.outbox.drop(machineId);
      kit.forgetStarted(machineId);
      kit.chats.forget(machineId);
      if (key) cards.forget(key);
    },
    prim: o.prim,
    vault: o.vault,
    relayUrl: o.relayUrl,
    lane: () => lane,
    use: (u) => lane.use(u),
    holds: (machineId) => kit.chats.holds(machineId),
    requestMs: o.requestMs,
    checkMs: o.checkMs,
    macEnroll: (hostId: string, params: object) => o.request('machines.enroll', { ...params, hostId }),
    macForget: (hostId: string) => o.request('machines.forget', { hostId }),
    cards,
    deviceName: o.deviceName,
    changed,
  });
  /** Reads the enrolled machines from the vault; whether it could. */
  const loaded = () =>
    phones.load().then(
      () => true,
      () => false,
    );
  const waiting = createHostWaiting({
    machines: () => phones.records(),
    link: (machineId) => phones.link(machineId),
    items: () => kit.items(),
    flush: (machineId) => kit.flush(machineId),
    watch: (ms) => phones.watch(ms),
  });
  listeners.add(waiting.changed);
  listeners.add(() => {
    for (const r of phones.records() as { machineId: string }[])
      if (!synced.has(r.machineId) && phones.link(r.machineId) === 'up') void sync(r.machineId);
  });
  return {
    phones,
    cards,
    chat: kit,
    /** Read before publishing the signed-in snapshot, so an already paired phone skips initial setup. */
    async restore() {
      void this.probe(await loaded());
    },
    /** The app came back after `awayMs`: the lane's socket, if one is open, is asked now whether it still works. */
    returned: (awayMs: number) => lane.returned(awayMs),
    /** The app went to the background. */
    left: () => lane.left(),
    /** The phone's network changed: the lane's socket is replaced when it must be, or asked whether it still works. */
    network: (net: NetType) => lane.network(net),
    async afterSignOut() {
      waiting.rest();
      phones.background();
      kit.forget();
      await phones.load().catch(() => undefined);
      cards.forget();
    },
    /** Asks every enrolled Host now, so a machine's row is right before its page is opened (launch and foreground, #4604); a Host that does not answer reads Offline. */
    async probe(known = false) {
      // a vault that cannot be read yet is read at the next probe: to take it for empty would write over what waits in it
      if (known || (await loaded())) await kit.restore(phones.records().map((r: { machineId: string }) => r.machineId));
      await Promise.all(
        phones.records().map(async (r: { machineId: string }) => {
          // the Host's own list of its chats, once the machine answers
          if (await phones.refresh(r.machineId)) await sync(r.machineId);
        }),
      );
      // the app was away (or just started): frames sent to a followed chat meanwhile may have been missed, so each is read again
      for (const r of phones.records() as { machineId: string }[]) kit.chats.sessionEnded(r.machineId);
    },
    /** What a machine's Host says of its version and the oldest phone it works with (shared/compat.mjs); rejects when it cannot be asked. @param machineId */
    async compat(machineId: string): Promise<{ name: string; version: unknown; floors: unknown }> {
      const session = await phones.session(machineId);
      const status = (await session.status()) as { appVersion?: unknown; floors?: unknown };
      const name = (phones.records() as { machineId: string; name?: string }[]).find((r) => r.machineId === machineId)?.name;
      return { name: name || 'that machine', version: status.appVersion, floors: status.floors };
    },
    /** A machine's session ended: its chats are read again from it when it next answers. */
    sessionEnded: ended,
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
  };
}
