// Claude Code's account card, while credits or a key bill its chats: says the login's own subscription is signed in, and moves back to it.
import { payWithClaudeSubscription, useClaudeKey } from '../../../session/harness/billing';
import type { Account } from '../../../harness/accounts';

export function OwnSubscription({ account }: { account: Account }) {
  const key = useClaudeKey();
  // under the subscription setting the card already is the subscription
  if (!account.ownPlan || !key || key.mode === 'subscription') return null;
  return (
    <div className="acct-card-note acct-own-sub">
      <span>{account.ownPlan} is signed in, not in use.</span>{' '}
      <button className="text-link" onClick={() => void payWithClaudeSubscription()}>
        Use it
      </button>
    </div>
  );
}
