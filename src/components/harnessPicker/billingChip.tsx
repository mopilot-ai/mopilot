// The composer's billing chip (the "API"/"Credits" pill beside the model picker): which harness bills to what right
// now, its tooltip naming it, and the way to Accounts & billing → Pay with. Split out of FirstTierPicker.tsx
// (docs/code-quality.md#file-growth).
import { useSyncExternalStore } from 'react';
import { useStore } from '../../store/core';
import { navigate } from '../../store/panes';
import type { HarnessId } from '../../harness/types';
import { getClaudeKey, subscribeClaudeKey } from '../../harness/claudeKeyState';
import { billedModeOf, type BillingMode } from '../../lib/billingModes';
import { Tooltip } from '../ui/Popover';

/**
 * What `h` bills its chats to: Claude Code's key setting as main last read it, Codex's account in use. Reads both
 * harnesses' own state on every render (never only `h`'s), so switching the chat's harness mid-life never changes
 * which hooks this calls (billedModeOf, not this file, picks between them by name: tests/boundary.test.ts).
 */
function useBilledTo(h: HarnessId): BillingMode | undefined {
  const claude = useSyncExternalStore(subscribeClaudeKey, getClaudeKey);
  const codexCredits = useStore((s) => !!s.accounts?.accounts?.find((a) => a.id === s.accounts.active)?.mopilot);
  return billedModeOf(h, claude?.mode, codexCredits);
}

/** What the chip says: what the chat is billed to, and where to change it (Pay with lives in Accounts & billing). */
export function billedNote(mode: BillingMode | undefined) {
  const what =
    mode === 'mopilot'
      ? 'Billed to your MoPilot credits.'
      : mode === 'routed'
        ? 'Billed per token by your own provider.'
        : 'Billed per token to your API key.';
  return `${what} Change it in Accounts & billing → Pay with.`;
}

/** The chip itself, shown beside the model button while `h` bills per use (its caller keeps that condition). */
export function BillingChip({ h }: { h: HarnessId }) {
  const billedTo = useBilledTo(h);
  return (
    <Tooltip label={billedNote(billedTo)}>
      <button type="button" className="api-chip" onClick={() => navigate({ name: 'settings', section: 'accounts' })}>
        {billedTo === 'mopilot' ? 'Credits' : 'API'}
      </button>
    </Tooltip>
  );
}
