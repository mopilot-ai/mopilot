// The paired Mac's link as every screen draws it: its name, whether it can be used now, and the one line that says why not (no page changes shape).
import { createContext, createElement, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { cutOff } from './calmStatus';
import type { MobileRuntime, MobileSnapshot } from './contracts';
import { followMachines, withDirect, type Machine } from './remote/machines';
import { onRelinked } from './remote/relinked';
import { useDirect } from './remote/useDirect';

/** A computer as a row or a chip shows it: the live connection, reachable but not connected, or away. */
export type MacState = 'connected' | 'available' | 'offline';
export type MacLink = {
  pairId: string | null;
  /** The computer's own name ("MacBook Pro"); "Computer" only when the pair never told one. */
  name: string;
  state: MacState;
  /** True only while this phone is connected to the computer (a gap too short to be told of counts as connected): what sends and approvals need. */
  online: boolean;
  /** This phone itself has no way to any computer: nothing is known of the computer now, least of all that it is offline. */
  cutOff: boolean;
  /** The computer is known to be away, long enough for the person to be told; null while it is there, and while nobody knows. */
  away: 'asleep' | 'offline' | null;
  /** What a page says of the connection now ("Reconnecting…", "Studio Mac · Asleep"); null while there is nothing to say. */
  line: string | null;
  /** The word beside a computer's row in Settings. */
  word: string;
  /** The phone has more than one computer: a page names the one it is about. */
  several: boolean;
};

/** Under a message the phone holds until the Mac is back (the outbox). */
export const QUEUED_LINE = 'Will send when your computer reconnects';
/** Under an approval card whose buttons are disabled while the Mac cannot be reached, whichever side is away. */
export const APPROVAL_OFFLINE_LINE = 'No connection to your computer. Answer here once it is back, or on the computer.';

/** One paired computer's state. The chosen one is connected for as long as the connection says so: it, not the relay's last word, decides when an absence is told. */
export function macState(state: MobileSnapshot, pairId: string): MacState {
  if (state.phase === 'online' && state.selectedPair === pairId) return 'connected';
  return state.presence[pairId]?.state === 'online' && !cutOff(state) ? 'available' : 'offline';
}

/** A Mac that told the relay it is going to sleep says so; one that is simply gone may have quit or lost its network, and nothing here can tell which. Without the relay nothing is known of any. */
export function macWord(state: MobileSnapshot, pairId: string) {
  const mac = macState(state, pairId);
  if (mac !== 'offline') return mac === 'connected' ? 'Connected' : 'Available';
  const told = cutOff(state) ? undefined : state.presence[pairId]?.state;
  return told === 'sleeping' ? 'Asleep' : told === 'gone' ? 'Offline' : 'Not connected';
}

/** The one line about the connection to the chosen computer, in the words every page uses: whose side is away, never a guess. */
function lineOf(state: MobileSnapshot, name: string) {
  const { line, chip } = state.calm ?? {};
  if (line) return line.text;
  return chip ? `${name} · ${chip.kind === 'asleep' ? 'Asleep' : 'Offline'}` : null;
}

/** The link to `pairId`, by default the selected computer (else the first paired one, which a reconnect brings back). */
export function macLink(state: MobileSnapshot, pairId: string | null = state.selectedPair ?? state.pairs[0]?.pairId ?? null): MacLink {
  const name = state.pairs.find((pair) => pair.pairId === pairId)?.name?.trim() || 'Computer';
  const mac: MacState = pairId ? macState(state, pairId) : 'offline';
  const chosen = pairId !== null && pairId === state.selectedPair;
  const chip = chosen ? state.calm?.chip : null;
  return {
    pairId,
    name,
    state: mac,
    online: mac === 'connected',
    cutOff: cutOff(state),
    away: chip ? (chip.kind === 'asleep' ? 'asleep' : 'offline') : null,
    line: chosen ? lineOf(state, name) : null,
    word: pairId ? macWord(state, pairId) : 'Not connected',
    several: state.pairs.length > 1,
  };
}

/** The phone is making its first try at a computer by itself (the app just opened): nothing has failed yet, so nothing is said about a lost connection. */
export const connectingNow = (state: MobileSnapshot) =>
  state.phase === 'offline' && state.reconnect?.attempt === 0 && state.reconnect.nextAt === null && !state.error;

/** Signed in with a paired Mac that is not connected (and not on its first try): pages keep their shape, only states turn gray. */
export const awayFromMac = (state: MobileSnapshot) =>
  !!state.user && state.pairs.length > 0 && state.phase === 'offline' && !connectingNow(state);

/** Outside a provider (a screen drawn alone, as in a component test) the Mac counts as connected, so nothing is disabled by default. */
const CONNECTED: Omit<MacLink, 'line'> = {
  pairId: null,
  name: 'Computer',
  state: 'connected',
  online: true,
  cutOff: false,
  away: null,
  word: 'Connected',
  several: false,
};
const MacLinkContext = createContext(CONNECTED);
// apart from the link: the line changes its words while the link stays the same, and only a page's title draws it
const MacLineContext = createContext<string | null>(null);
/** The whole snapshot, and a try at the chosen computer now, for the sheet that explains the line; it changes with every publish, so only that sheet reads it, while it is open. */
const ComputerStateContext = createContext<{ state: MobileSnapshot; retry: () => Promise<void> } | null>(null);
export const useComputerState = () => useContext(ComputerStateContext);

type Machines = {
  machines: Machine[] | null;
  /** The connected Mac was asked and has not answered yet, within `MACHINES_WAIT_MS`: `machines` says nothing about Hosts then. */
  pending: boolean;
  /** The Mac has answered for this connection (an answer of no Hosts counts). */
  answered: boolean;
  /** What the Mac itself listed then (null: it has none), without the phone's own paths; undefined until it has answered, and when its list could not be read. */
  listed: Machine[] | null | undefined;
  want: () => () => void;
};
const NONE: Machines = { machines: null, pending: false, answered: false, listed: undefined, want: () => () => undefined };
const MachinesContext = createContext<Machines>(NONE);

/** How long a screen waits for the Mac's machines before it goes on without them (a slow Mac must not hold up a chat on itself). */
export const MACHINES_WAIT_MS = 4000;

/**
 * The Mac's machines while it is connected and some screen shows them; null otherwise, and on a Mac without Host access.
 * Nothing is asked of the Mac until a screen calls useMachines(), and a new connection reads them again.
 */
function useFollowedMachines(runtime: MobileRuntime | undefined, state: MobileSnapshot): Machines {
  // the Mac's answer for one connection; null is an answer too (nothing to show), no answer yet is `answer === null`
  const [answer, setAnswer] = useState<{ for: string; list: Machine[] | null; failed: boolean } | null>(null);
  // the connection whose wait ran out
  const [gaveUp, setGaveUp] = useState<string | null>(null);
  const [wanted, setWanted] = useState(0);
  const want = useCallback(() => {
    setWanted((n) => n + 1);
    return () => setWanted((n) => n - 1);
  }, []);
  const connected = state.phase === 'online' ? `${state.generation}:${state.selectedPair}` : null;
  const shown = wanted > 0;
  useEffect(() => {
    setAnswer(null);
    if (!runtime || !connected || !shown) return;
    const timer = setTimeout(() => setGaveUp(connected), MACHINES_WAIT_MS);
    const told = (list: Machine[] | null, failed = false) => (clearTimeout(timer), setAnswer({ for: connected, list, failed }));
    let stop = followMachines(runtime, told);
    const off = onRelinked(runtime, () => {
      stop();
      stop = followMachines(runtime, told, true);
    });
    return () => (clearTimeout(timer), off(), stop());
  }, [runtime, connected, shown]);
  const answered = !!connected && answer?.for === connected;
  const pending = !!runtime && !!connected && !answered && gaveUp !== connected;
  const machines = answered ? (answer?.list ?? null) : null;
  const listed = answered && !answer?.failed ? machines : undefined;
  // the phone's own paths join the Mac's list: they stay when the Mac is away (X3)
  const direct = useDirect(runtime);
  // the one fact the phone cannot read from its own path: which machines the Mac reaches now, so a Host that does not answer while the Mac reaches it is enrolled again (#4721)
  const macSays = direct?.macSays;
  useEffect(() => macSays?.((machines ?? []).filter((m) => m.status === 'online').map((m) => m.id)), [macSays, machines]);
  return useMemo(
    () => ({ machines: direct ? withDirect(machines, direct.facts) : machines, pending, answered, listed, want }),
    [machines, pending, answered, listed, want, direct],
  );
}

/** Set once by the app from its snapshot; every row, header, transcript note and approval card below reads the same link and machines. */
export function MacLinkProvider({ state, runtime, children }: { state: MobileSnapshot; runtime?: MobileRuntime; children?: ReactNode }) {
  const machines = useFollowedMachines(runtime, state);
  const { line, ...link } = macLink(state);
  // one object while its fields hold, so the rows' memo below survives a root render that changed nothing about the link
  const held = useRef(link);
  if (!(Object.keys(link) as (keyof typeof link)[]).every((key) => Object.is(held.current[key], link[key]))) held.current = link;
  const value = held.current;
  const pairId = link.pairId;
  const retry = useCallback(async () => {
    if (runtime && pairId) await runtime.connect(pairId);
  }, [runtime, pairId]);
  const computer = useMemo(() => ({ state, retry }), [state, retry]);
  return createElement(
    MacLinkContext.Provider,
    { value },
    createElement(
      MacLineContext.Provider,
      { value: line },
      createElement(
        MachinesContext.Provider,
        { value: machines },
        createElement(ComputerStateContext.Provider, { value: computer }, children),
      ),
    ),
  );
}

/** The selected Mac's link, for a glyph that turns gray, a chip that says Offline, a queued note or a disabled approval. */
export const useMacLink = () => useContext(MacLinkContext);
/** What a page says of the connection under its title; null while there is nothing to say. */
export const useMacLine = () => useContext(MacLineContext);

/**
 * Every machine the Mac runs chats on (id "local" is the Mac itself, the rest its Hosts), with the Mac's own `line` and `tone`;
 * null while not connected or when the Mac has no Host access, so a screen hides its machines then. The Mac is asked only while
 * at least one screen that calls this is mounted.
 */
export function useMachines() {
  const { machines, want } = useContext(MachinesContext);
  useEffect(() => want(), [want]);
  return machines;
}

/** Whether the connected Mac's machines are still awaited (within the wait) and whether it has answered; a screen waits quietly, never says "none" or "offline" for what it was not told. */
export function useMachinesState() {
  const { pending, answered, listed } = useContext(MachinesContext);
  return { pending, answered, listed };
}
