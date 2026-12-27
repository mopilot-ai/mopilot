// The user's own notes on saved logins (a name, paused from automatic switching) laid over the account list a harness reports, the same for Claude Code's and Codex's. Pure; the store that holds the notes is session/harness/accountMeta.ts.
import { metaKey, type AccountMetaEntry } from '../../shared/accountMeta.mjs';
import type { Account, HarnessAccounts } from './accounts';
import type { HarnessId } from './types';

export type AccountMetaList = Record<string, AccountMetaEntry>;

/** One account with its notes; the same object when it has none, so an untouched list stays equal. */
function noted(a: Account, meta: AccountMetaList): Account {
  const m = meta[metaKey(a.harness, a.id)];
  return m ? { ...a, ...(m.name ? { name: m.name } : {}), ...(m.paused ? { paused: true } : {}) } : a;
}

/** The accounts of `view` with the user's names and pauses on them. */
export function withAccountMeta(view: HarnessAccounts, meta: AccountMetaList): HarnessAccounts {
  const accounts = view.accounts.map((a) => noted(a, meta));
  const active = view.active ? (accounts.find((a) => a.id === view.active?.id) ?? noted(view.active, meta)) : null;
  return { ...view, active, accounts };
}

/** Whether the user paused this login from automatic switching. */
export const isPaused = (meta: AccountMetaList, harness: HarnessId, id: string) => meta[metaKey(harness, id)]?.paused === true;
