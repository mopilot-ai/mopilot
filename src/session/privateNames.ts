// The names of the signed-in accounts, which are hidden wherever they stand.
import { isAccountName } from '../../shared/privateDetails.mjs';
import type { AppState } from '../store/state';
import type { MoPilotStatus } from '../lib/native';

/** Every address's own part, the computer's user and the MoPilot user; whole addresses are hidden by their shape. */
export function privateNames(
  state: Pick<AppState, 'account' | 'accounts' | 'claudeAccounts' | 'systemUsername'>,
  mopilot: Pick<MoPilotStatus, 'user'>,
): string[] {
  const codex = state.account?.type === 'chatgpt' ? [state.account.email] : [];
  const emails = [...codex, ...[...state.accounts.accounts, ...state.claudeAccounts.accounts].map((a) => a.email), mopilot.user?.email];
  const names = [state.systemUsername, mopilot.user?.name, ...emails.map((e) => e?.split('@')[0])];
  return [...new Set(names.map((n) => n?.trim() ?? '').filter(isAccountName))].sort();
}

let shown: readonly string[] = [];
/** The names the page is hiding now, as PrivacyMask last read them: what a copy button asks about. */
export const shownNames = () => shown;
export function setShownNames(names: readonly string[]): void {
  shown = names;
}
