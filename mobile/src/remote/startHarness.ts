// The agent New chat starts on, by the app's own rule (shared/harnessStart.mjs): the screen's pick, else the last one there while new chats follow it, else the Mac's saved default, given what the picked computer can run.
import {
  agentIdOf,
  kindOfAgent,
  resolveStart,
  rowsStartInput,
  startBlocked,
  wantedKind,
  type StartPrefs,
} from '../../../shared/harnessStart.mjs';

/** An agent as New chat lists it: this Mac's by kind ('codex', 'acp:kimi'), a machine's by its agent id ('codex', 'kimi'), with the machine's state when it said one. */
type Listed = { id: string; unavailable?: boolean; state?: 'ready' | 'signin' | 'missing'; checking?: boolean };

/** What the computer can run, as the rule reads it: this Mac lists only what can run; a machine says each agent's state. */
const rowOf = (h: Listed) => ({
  kind: kindOfAgent(h.id),
  state:
    h.checking && h.state === 'signin' ? ('checking' as const) : (h.state ?? (h.unavailable ? ('missing' as const) : ('ready' as const))),
});

/**
 * The agent id New chat starts on, or '' when nothing on the computer can run. `start` is where the Mac's prefs start a
 * new chat (null from an older Mac: its first ready agent is the default, as before); `pick` is the agent picked on the
 * screen (a kind), `remembered` the agent the last chat started on this computer from the phone used.
 */
export function startHarness(o: {
  listed: readonly Listed[];
  remote: boolean;
  host: string;
  pick: string | null;
  remembered: string | null;
  start: StartPrefs | null;
}): string {
  const rows = o.listed.map(rowOf);
  const saved = o.start?.saved ?? rows.find((r) => r.state === 'ready')?.kind ?? rows[0]?.kind;
  if (!saved) return '';
  // the phone's own memory of this computer first, then the Mac's: its last agent on that machine, or its last used here
  const macLast = (o.remote && o.start?.machines[o.host]) || o.start?.last;
  const last = o.remembered ?? macLast ?? null;
  const want = wantedKind({ pick: o.pick, last: last && kindOfAgent(last), followLast: o.start?.followLast ?? true, saved });
  const input = { saved: want, ...rowsStartInput(rows) };
  // with no pick of its own, a remembered agent that can't run gives way to the saved default first, as in the app
  const d = resolveStart(input, o.pick ? null : saved);
  if (startBlocked(input, d)) return '';
  return o.remote ? agentIdOf(d.kind) : d.kind;
}
