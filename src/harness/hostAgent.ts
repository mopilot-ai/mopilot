// Which agent a new chat on a remote machine starts on: the same rule as this Mac's (shared/harnessStart.mjs), judged by that machine's own per-agent readiness (ready, signin, missing, checking), never by what this Mac has signed in.
import type { HarnessKind } from './adapter';
import { agentLabel } from '../../shared/host/agentReadiness.mjs';
import {
  agentIdOf as agentOfKind,
  kindOfAgent,
  resolveStart,
  rowsStartInput,
  startBlocked,
  startNote,
  wantedKind,
} from '../../shared/harnessStart.mjs';
import type { MachineAgent } from '../lib/hostMachines';

export interface HostAgentChoice {
  /** the agent id the chat starts on ('claude', 'codex' or a basic agent's id), or null when none is ready on the machine */
  harness: string | null;
  /** the agents the machine can run now, in the order it lists them */
  offered: MachineAgent[];
  /** the asked-for agent when the machine can't run it (the reason to show), else null */
  blocked: MachineAgent | null;
  /** one line for the composer when `harness` is not the pick (or nothing is ready), else null */
  note: string | null;
}

/** The agent id a saved kind names: 'claude' and 'codex' as they are, 'acp:kimi' as 'kimi'. */
export const agentIdOf = (kind: HarnessKind): string => agentOfKind(kind);

/**
 * The agent a new chat on a machine asks for, by the rule a chat on this Mac follows (shared/harnessStart.mjs wantedKind):
 * the draft's pick (the machine picker's own, else this draft's harness picker), else, while new chats follow the last
 * used, the agent the last chat there started on (else the last used here), else the saved default.
 */
export function wantedHostAgent(o: {
  pick?: string;
  draft: HarnessKind | null;
  remembered?: string;
  last: HarnessKind | null;
  followLast: boolean;
  saved: HarnessKind;
}): string {
  const pick = o.pick ? kindOfAgent(o.pick) : o.draft;
  const last = o.remembered ? kindOfAgent(o.remembered) : o.last;
  return agentOfKind(wantedKind({ pick, last, followLast: o.followLast, saved: o.saved }));
}

/** What a new chat's draft and the prefs say about where it starts (the store's state, or a slice of it). */
type StartState = {
  newChatHarnessPick: HarnessKind | null;
  prefs?: {
    lastHarness?: HarnessKind | null;
    newChatStart?: 'last' | 'default';
    hostPicks?: Record<string, { agent: string }>;
  };
};

/**
 * The agent a new chat on machine `host` asks for (wantedHostAgent) from the store: the draft's pick there or here, else
 * (while new chats follow the last used) the machine's last agent or the last used here, else `saved`, the saved default
 * (store/chats.ts savedDefaultHarness, its one reader).
 */
export const hostStartWant = (host: { id: string; agent?: string }, s: StartState, saved: HarnessKind): string =>
  wantedHostAgent({
    pick: host.agent,
    draft: s.newChatHarnessPick,
    remembered: s.prefs?.hostPicks?.[host.id]?.agent,
    last: s.prefs?.lastHarness ?? null,
    followLast: s.prefs?.newChatStart !== 'default',
    saved,
  });

/**
 * The agent a remembered one gives way to first when the machine can't run it: the saved default, when the draft picked
 * nothing (a pick is never second-guessed), else null.
 */
export const hostStartOrElse = (host: { agent?: string }, s: StartState, saved: HarnessKind): string | null =>
  host.agent || s.newChatHarnessPick ? null : agentOfKind(saved);

/**
 * Resolve the agent for a machine from its row, by the rule this Mac's default follows: what can't run gives way to the
 * other of Codex and Claude Code, then the first ready basic agent; nothing ready refuses. `want` is wantedHostAgent's;
 * `orElse` (hostStartOrElse) is the saved default a remembered agent that can't run gives way to first.
 * Returns null while the row reports no readiness at all (an older Host): the caller keeps `want` then.
 */
export function chooseHostAgent(
  want: string,
  agents: readonly MachineAgent[],
  machine: string,
  orElse: string | null = null,
): HostAgentChoice | null {
  const known = agents.filter((a) => a.state !== null);
  if (!known.length) return null;
  const offered = known.filter((a) => a.state === 'ready');
  const rows = known.map((a) => ({
    kind: kindOfAgent(a.id),
    state: a.checking && a.state === 'signin' ? ('checking' as const) : a.state!,
  }));
  const input = { saved: kindOfAgent(want), ...rowsStartInput(rows) };
  const d = resolveStart(input, orElse && kindOfAgent(orElse));
  const none = startBlocked(input, d);
  const label = (k: string) => agentLabel(agentOfKind(k));
  const harness = none ? null : agentOfKind(d.kind);
  const own = known.find((a) => a.id === want);
  // an agent the machine does not list at all is as missing as one it lists without a binary
  const blocked =
    harness === want
      ? null
      : (own ?? { id: want, label: agentLabel(want), state: 'missing' as const, reason: `Not installed on ${machine}` });
  return { harness, offered, blocked, note: startNote(d, label, { blocked: none, place: machine }) };
}
