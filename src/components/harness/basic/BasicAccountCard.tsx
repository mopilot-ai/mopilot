// Settings → a basic harness → Account: a known account as Claude Code's page shows its own (avatar, email, plan under it,
// the sign-in buttons); with no email the plan is the name and the harness's mark the avatar.
import type { ReactNode } from 'react';
import { AccountAvatar } from '../../accounts/presentation';
import { BasicHarnessIcon } from '../../harnessPicker/HarnessPicker';
import { AccountHead } from '../AccountHead';

export function BasicAccountCard({
  id,
  email,
  plan,
  actions,
}: {
  id: string;
  email: string | null;
  plan: string | null;
  actions?: ReactNode;
}) {
  return (
    <div className="acct-card" data-account={`acp:${id}`}>
      <AccountHead
        avatar={email ? <AccountAvatar account={{ email }} size={36} /> : <BasicHarnessIcon id={id} size={32} />}
        name={email ?? plan ?? ''}
        sub={email ? (plan ?? undefined) : undefined}
        actions={actions}
      />
    </div>
  );
}
