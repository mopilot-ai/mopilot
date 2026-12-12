// Accounts & billing's provider order: providers you are signed in to first (your MoPilot account, then the provider of
// the agent new chats start on, then the one you used last), those whose sign-in is not known yet next, those with no
// account last, each group otherwise in the page's usual order. The other agents (basic harnesses) are grouped by the
// brand that bills them (Antigravity under Google, opencode on its own) and each group is ordered like any provider.
import { useMoPilot, isMoPilotKnown } from '../../../lib/mopilot';
import { useAccountView } from '../../../session/harness/useAccountView';
import type { HarnessAccountView } from '../../../harness/accountView';
import type { BasicHarness } from '../../../session/harness/acp';
import { ACP_CATALOG } from '../../../../shared/harnessCatalog.mjs';

/** A block of other agents billed by one brand: `agents:Google`. */
export type AgentsBlock = `agents:${string}`;
export type PageProvider = 'mopilot' | 'anthropic' | 'openai' | AgentsBlock;

/** Signed in (an account listed or in use), not yet known, or known to have no account. */
export type Presence = 'signed-in' | 'unknown' | 'none';

/**
 * A first-class harness's presence: an account in use counts even when the list leaves it out (MoPilot credits). Only
 * signed out or not installed is known to have none: one still detecting or idle, one that runs before its account is
 * read (Codex just connected) or without one (its own provider), and one in error (a refused key) may still have one.
 */
export function harnessPresence(v: Pick<HarnessAccountView, 'active' | 'accounts' | 'phase'>): Presence {
  if (v.active || v.accounts.length) return 'signed-in';
  return v.phase === 'signed-out' || v.phase === 'missing' ? 'none' : 'unknown';
}

/** The MoPilot account's presence: signed out only once its status has been read. */
export const mopilotPresence = (signedIn: boolean, known: boolean): Presence => (signedIn ? 'signed-in' : known ? 'none' : 'unknown');

/** An other agent's presence: ready runs on its own sign-in (or free models); checking is not known yet. */
const basicPresence = (b: Pick<BasicHarness, 'state'>): Presence =>
  b.state === 'admitted' ? 'signed-in' : b.state === 'checking' ? 'unknown' : 'none';

const RANK: Record<Presence, number> = { 'signed-in': 0, unknown: 1, none: 2 };

/** A group of other agents' presence: its best agent's. */
export function basicsPresence(list: readonly Pick<BasicHarness, 'state'>[]): Presence {
  return list.map(basicPresence).reduce<Presence>((best, p) => (RANK[p] < RANK[best] ? p : best), 'none');
}

/** The other agents, ready ones first, then those still being checked, then the rest; each group in the list's order. */
export function orderBasics<T extends Pick<BasicHarness, 'state'>>(list: readonly T[]): T[] {
  return [...list].sort((a, b) => RANK[basicPresence(a)] - RANK[basicPresence(b)]);
}

/** Who bills an other agent's sign-in: its catalog's `billedBy` (Google for Antigravity), else the agent itself. */
export const billedByOf = (b: Pick<BasicHarness, 'id' | 'label'>): string => ACP_CATALOG[b.id]?.billedBy ?? b.label;

export interface AgentsGroup<T> {
  block: AgentsBlock;
  /** the brand, the block's heading */
  name: string;
  list: T[];
}

/** The other agents grouped by who bills them, each group where its first agent is in the list. */
export function groupBasics<T extends Pick<BasicHarness, 'id' | 'label'>>(list: readonly T[]): AgentsGroup<T>[] {
  const groups = new Map<string, AgentsGroup<T>>();
  for (const b of list) {
    const name = billedByOf(b);
    const group = groups.get(name) ?? { block: `agents:${name}` as const, name, list: [] };
    group.list.push(b);
    groups.set(name, group);
  }
  return [...groups.values()];
}

/** Which providers you use: the one new chats start on and when each last had a chat turn (Unix seconds). */
export interface ProviderUse {
  favorite: PageProvider | null;
  lastAt: Partial<Record<PageProvider, number>>;
}

const NO_USE: ProviderUse = { favorite: null, lastAt: {} };

/**
 * The page's blocks from which harnesses you use (providerUse.ts, by harness kind): Codex is OpenAI's, Claude Code
 * Anthropic's and an other agent its group's; a harness with no block here (not installed) counts for none.
 */
export function providerUseOf(
  use: { favorite: string | null; lastAt: Record<string, number> },
  groups: readonly AgentsGroup<Pick<BasicHarness, 'id'>>[],
): ProviderUse {
  const blockOf = new Map<string, PageProvider>([
    ['claude', 'anthropic'],
    ['codex', 'openai'],
  ]);
  for (const g of groups) for (const b of g.list) blockOf.set(`acp:${b.id}`, g.block);
  const lastAt: ProviderUse['lastAt'] = {};
  for (const [kind, at] of Object.entries(use.lastAt)) {
    const block = blockOf.get(kind);
    if (block) lastAt[block] = Math.max(lastAt[block] ?? 0, at);
  }
  return { favorite: (use.favorite ? blockOf.get(use.favorite) : null) ?? null, lastAt };
}

/**
 * `order` by presence: signed in, then not yet known, then none. Among the signed-in ones your MoPilot account (it pays
 * for the rest) comes first, then the provider new chats start on, then the most recently used; ties keep `order`.
 */
export function orderProviders(
  order: readonly PageProvider[],
  presence: Record<PageProvider, Presence>,
  use: ProviderUse = NO_USE,
): PageProvider[] {
  const pin = (p: PageProvider) => (p === 'mopilot' ? 0 : p === use.favorite ? 1 : 2);
  const signedIn = (a: PageProvider, b: PageProvider) => pin(a) - pin(b) || (use.lastAt[b] ?? 0) - (use.lastAt[a] ?? 0);
  return order
    .map((p, i) => ({ p, i, rank: RANK[presence[p]] }))
    .sort((a, b) => a.rank - b.rank || (a.rank === 0 ? signedIn(a.p, b.p) : 0) || a.i - b.i)
    .map((x) => x.p);
}

/** Each first-class provider's presence, from the same views its block shows; each agents group's from its agents. */
export function useProviderPresence(groups: readonly AgentsGroup<Pick<BasicHarness, 'state'>>[]): Record<PageProvider, Presence> {
  const mp = useMoPilot();
  const claude = useAccountView('claude');
  const codex = useAccountView('codex');
  return {
    mopilot: mopilotPresence(mp.signedIn, isMoPilotKnown()),
    anthropic: harnessPresence(claude),
    openai: harnessPresence(codex),
    ...Object.fromEntries(groups.map((g) => [g.block, basicsPresence(g.list)])),
  };
}
