/** The one rule for the harness a new chat starts on, wherever it starts (this Mac, a machine, the phone). */
/** Why the asked-for harness can't start a new chat now: a basic harness's state, or a first-tier harness that can't run. */
export type StartFallback = 'missing' | 'signin' | 'checking' | 'unsupported' | 'off' | 'unusable';
export interface StartInput {
  /** what the chat asks for: 'codex', 'claude' or 'acp:<id>' */
  saved: string;
  /** Codex and Claude Code: whether each can run a chat, and whether each is still being looked for */
  usable: Record<'codex' | 'claude', boolean>;
  pending: Record<'codex' | 'claude', boolean>;
  /** why each one can't run when it can't (signed out, not installed, turned off); unsaid: it just can't */
  why?: Partial<Record<'codex' | 'claude', StartFallback>>;
  /** the basic harnesses, in the order the place lists them; 'admitted' can run */
  basics: readonly { id: string; state: string }[];
  /** the place is still settling what it has (this Mac: Codex not started yet, the basic harnesses not listed yet): a start is never refused then */
  settling?: boolean;
}
export interface StartResult {
  /** what the chat asked for */
  saved: string;
  /** what it starts on */
  kind: string;
  /** the first-tier harness for what only Codex or Claude Code does: `kind` when it is one */
  firstTier: 'codex' | 'claude';
  /** why `kind` is not `saved`, or null when it is */
  fallback: StartFallback | null;
}
export interface StartPrefs {
  saved: string;
  last: string | null;
  followLast: boolean;
  /** each machine's last agent (prefs.hostPicks), by machine id */
  machines: Record<string, string>;
}
export declare const basicIdOf: (kind: string) => string | null;
export declare const agentIdOf: (kind: string) => string;
export declare const kindOfAgent: (id: string) => string;
export declare const wantedKind: (o: { pick?: string | null; last?: string | null; followLast: boolean; saved: string }) => string;
export declare function startPrefsOf(prefs: unknown, saved: string): StartPrefs;
export declare function resolveStart(input: StartInput, orElse?: string | null): StartResult;
export declare function startBlocked(input: StartInput, d: StartResult): StartFallback | null;
export declare function rowsStartInput(
  rows: readonly { kind: string; state: 'ready' | 'signin' | 'missing' | 'checking' }[],
): Omit<StartInput, 'saved'>;
export declare function startHarnessFromList(o: {
  listed: readonly { id: string; unavailable?: boolean; state?: 'ready' | 'signin' | 'missing'; checking?: boolean }[];
  remote: boolean;
  host: string;
  pick: string | null;
  remembered: string | null;
  start: StartPrefs | null;
}): string;
export declare function startNote(
  d: Pick<StartResult, 'saved' | 'kind' | 'fallback'>,
  label: (kind: string) => string,
  o?: { blocked?: StartFallback | null; place?: string | null },
): string | null;
