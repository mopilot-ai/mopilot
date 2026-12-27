// The accounts of a first-class harness as the store holds them, with the names and pauses the user gave them laid over: read once (harnessAccounts) or as a hook (useHarnessAccounts), the same list on every surface.
import { useMemo } from 'react';
import { codexAccounts, claudeAccounts, claudeKeyForAll, type HarnessAccounts } from '../../harness/accounts';
import { withAccountMeta } from '../../harness/accountMeta';
import { getClaudeKey } from '../../harness/claudeKeyState';
import type { HarnessId } from '../../harness/types';
import { getMoPilot, useMoPilot } from '../../lib/mopilot';
import { get as getState, useStore } from '../../store/core';
import type { AppState } from '../../store/state';
import { useClaudeKey } from './billing';
import { getAccountMeta, useAccountMeta } from './accountMeta';

export const harnessAccounts = (h: HarnessId, s: AppState = getState()): HarnessAccounts =>
  withAccountMeta(
    h === 'codex'
      ? codexAccounts({ ...s, balanceMicros: getMoPilot().balanceMicros })
      : claudeAccounts(s.claude.status, s.claudeAccounts, s.claudeUsage, claudeKeyForAll(getClaudeKey())),
    getAccountMeta(),
  );

export function useHarnessAccounts(h: HarnessId): HarnessAccounts {
  const pool = useStore((s) => s.accounts);
  const account = useStore((s) => s.account);
  const rateLimits = useStore((s) => s.rateLimits);
  const requiresAuth = useStore((s) => s.requiresAuth);
  const claude = useStore((s) => s.claude.status);
  const claudePool = useStore((s) => s.claudeAccounts);
  const claudeUsage = useStore((s) => s.claudeUsage);
  const claudeKey = useClaudeKey();
  const balanceMicros = useMoPilot().balanceMicros;
  const notes = useAccountMeta();
  const base = useMemo(
    () =>
      h === 'codex'
        ? codexAccounts({ accounts: pool, account, rateLimits, requiresAuth, balanceMicros })
        : claudeAccounts(claude, claudePool, claudeUsage, claudeKeyForAll(claudeKey)),
    [h, pool, account, rateLimits, requiresAuth, balanceMicros, claude, claudePool, claudeUsage, claudeKey],
  );
  // the user's names and pauses, over what the harness reports
  return useMemo(() => withAccountMeta(base, notes), [base, notes]);
}
