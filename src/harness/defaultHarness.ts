// The default harness for new chats on this Mac: the shared start rule (shared/harnessStart.mjs) typed for the app's kinds,
// turning the saved choice ('codex', 'claude' or 'acp:<id>') into the harness the next new chat starts on, and saying when that is not the saved one and why.
import type { HarnessKind } from './adapter';
import type { BasicHarness } from './types';
import { harnessInfo } from './registry';
import type { HarnessId } from './types';
import { resolveStart, startBlocked, startNote, type StartFallback } from '../../shared/harnessStart.mjs';
import { acpHarnessOf } from './types';

/** Why the default can't start a new chat now: a basic harness's state, or a first-tier harness that can't run. */
export type DefaultFallback = StartFallback;

export interface DefaultHarnessInput {
  saved: HarnessKind;
  /** Codex and Claude Code: whether each can run a chat, and whether each is still being looked for */
  usable: Record<HarnessId, boolean>;
  pending: Record<HarnessId, boolean>;
  /** why each one can't run when it can't (signed out, not installed, turned off); unsaid: it just can't */
  why?: Partial<Record<HarnessId, DefaultFallback>>;
  basics: readonly Pick<BasicHarness, 'id' | 'state'>[];
  /** still settling what can run (Codex not started yet: it starts on first use; the basic harnesses not listed yet): a start is never refused then */
  settling?: boolean;
}

export interface DefaultHarness {
  /** the user's choice, as saved */
  saved: HarnessKind;
  /** what the next new chat starts on */
  kind: HarnessKind;
  /** the first-tier harness for what only Codex or Claude Code does (a review, a plugin list): `kind` when it is one */
  firstTier: HarnessId;
  /** why `kind` is not `saved`, or null when it is */
  fallback: DefaultFallback | null;
}

/** The basic harness id a kind names ('opencode' for 'acp:opencode'), or null for Codex and Claude Code. */
export const basicIdOf = (k: HarnessKind) => acpHarnessOf(k);

/**
 * Resolve the default harness (shared/harnessStart.mjs resolveStart, the rule a machine and the phone follow too). The
 * fallback is for this run only: prefs keep the user's choice. `orElse` is the saved default when `input.saved` is the
 * last used: a last used one that can't run gives way to it first.
 */
export const resolveDefaultHarness = (input: DefaultHarnessInput, orElse: HarnessKind | null = null): DefaultHarness =>
  resolveStart(input, orElse) as DefaultHarness;

/**
 * Why no harness on this Mac can start the chat `input` asks for, said as a machine's refusal is ("Codex isn’t signed in;
 * no agent is ready on this Mac"), or null when one can, or may: it is being looked for, or what can run isn't known yet.
 */
export function defaultHarnessBlocked(input: DefaultHarnessInput, orElse: HarnessKind | null): string | null {
  const d = resolveDefaultHarness(input, orElse);
  const why = startBlocked(input, d);
  return why ? defaultHarnessNote(d, why) : null;
}

/** What a harness is called ('Codex', 'opencode'); one this build doesn't know goes by its id. */
export const harnessKindLabel = (k: HarnessKind) => harnessInfo(k)?.label ?? k.replace(/^acp:/, '');

/**
 * What a page showing the default says when it fell back ("opencode isn’t signed in; new chats start in Codex"), or that
 * nothing can run ("Codex isn’t signed in; no agent is ready on this Mac"), else null.
 */
export function defaultHarnessNote(
  d: Pick<DefaultHarness, 'saved' | 'kind' | 'fallback'>,
  blocked: DefaultFallback | null = null,
): string | null {
  return startNote(d, (k) => harnessKindLabel(k as HarnessKind), { blocked });
}
