// The head of a harness page's account card, the same for every harness: avatar, name, a line under it, buttons beside.
import type { ReactNode } from 'react';

/** The account card's head, the same for every harness: avatar, name, a line under it and the buttons beside. */
export function AccountHead({
  avatar,
  name,
  sub,
  subTone = '',
  actions,
}: {
  avatar: ReactNode;
  name: string;
  sub?: string;
  subTone?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="acct-card-head">
      {avatar}
      <div className="acct-card-text">
        <div className="acct-card-name">{name}</div>
        {sub !== undefined && <div className={`acct-card-sub acct-status ${subTone}`}>{sub}</div>}
      </div>
      {actions && <span className="acct-card-actions">{actions}</span>}
    </div>
  );
}
