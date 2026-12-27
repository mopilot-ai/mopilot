// One saved login as a row in Accounts & billing, for every harness: avatar, name (renamed in place from its menu), plan, "In use" and "Paused", how it is doing, its one main action, the ⋯ menu (Rename, Pause or Resume, Sign out or Remove), its usage meters and their history. Everything shown comes from the account view (harness/accountView.ts).
// @plain-copy: user text here names no ACP, CLI, endpoint, Basic or billing type (tests/userCopyJargon.invariant.test.ts)
import { useState } from 'react';
import { toast } from '../../store/core';
import { setAccountMeta } from '../../session/harness/accountMeta';
import type { AccountRowView } from '../../harness/accountView';
import { COPY } from '../../harness/copy';
import { pluralize } from '../../lib/format';
import { Ellipsis } from '../ui/icons';
import { Menu, MenuItem, useAnchor } from '../ui/Popover';
import { AccountAvatar, type AvatarLabel } from './presentation';
import { AccountName } from './AccountName';
import { LimitMeters } from './meters';
import { UsageHistory } from './UsageHistory';

/** An account row's ⋯ menu: what is done to an account less often than using it (Rename, Pause, Sign out, Remove). */
function RowMenu({
  label,
  removeLabel,
  onRemove,
  paused,
  onRename,
  onPause,
}: {
  label: string;
  removeLabel: string | null;
  onRemove: () => void;
  /** null: nothing to pause (a key is never switched to by itself) */
  paused: boolean | null;
  onRename: () => void;
  onPause: () => void;
}) {
  const menu = useAnchor<HTMLButtonElement>();
  return (
    <>
      <button
        ref={menu.ref}
        className="btn-pill icon"
        aria-label={`More for ${label}`}
        aria-haspopup="menu"
        aria-expanded={menu.open}
        onClick={menu.toggle}
      >
        <Ellipsis size={14} />
      </button>
      <Menu anchor={menu.anchor} open={menu.open} onClose={menu.close} placement="bottom-end" width={220}>
        <MenuItem onSelect={onRename}>Rename</MenuItem>
        {paused !== null && <MenuItem onSelect={onPause}>{paused ? 'Resume' : 'Pause'}</MenuItem>}
        {removeLabel && (
          <MenuItem danger onSelect={onRemove}>
            {removeLabel}
          </MenuItem>
        )}
      </Menu>
    </>
  );
}

/** A note under an account row, in the tone of an account status. */
interface RowNote {
  text: string;
  tone: 'ok' | 'warn' | 'muted';
}

/**
 * One account in Accounts & billing, for every harness: avatar, name, plan, "In use", what it is and how it is
 * doing, one main action (Use, or Sign in again when its login lapsed), Sign out or Remove, and its usage meters.
 * Everything shown comes from the account view (harness/accountView.ts).
 */
export function AccountListRow({
  row,
  avatar,
  notes = [],
  onAction,
  removeLabel,
  onRemove,
}: {
  row: AccountRowView;
  avatar?: AvatarLabel;
  notes?: RowNote[];
  onAction: () => void;
  /** null: nothing to sign out or remove from here */
  removeLabel: string | null;
  onRemove: () => void;
}) {
  const { name, plan, active, cli, status, chats, action, windows, paused } = row;
  const { harness, id, name: given, email, kind } = row.account;
  const [renaming, setRenaming] = useState(false);
  // the meters already say how much is left; the line keeps a status that says something else
  const said = windows.length > 0 && status.tone === 'ok' ? '' : status.text;
  // under a name the user gave, the email says which login it is
  const line = [given ? email : '', cli, said, chats > 0 ? pluralize(chats, 'chat') : ''].filter(Boolean).join(' · ');
  // the only way a save is refused is that the notes file cannot be written: one plain sentence, never a path or a system message
  const refused = (what: string) => () => toast(`Couldn't ${what} on this computer.`, 'error');
  return (
    <div data-account={row.key} className={`acct-row ${active ? 'active' : ''}`}>
      <div className="acct-row-main">
        <AccountAvatar account={row.account} size={28} label={avatar} />
        <div className="acct-row-text">
          <div className="acct-row-title">
            <AccountName
              name={name}
              own={!given}
              editing={renaming}
              onSave={(next) =>
                setAccountMeta(harness, id, { name: next }).catch((e: unknown) => {
                  refused('save the new name')();
                  throw e;
                })
              }
              onClose={() => setRenaming(false)}
            />
            {plan && <span className="acct-chip">{plan}</span>}
            {active && <span className="acct-chip on">In use</span>}
            {paused && (
              <span className="acct-chip" title="Automatic switching skips this account">
                Paused
              </span>
            )}
          </div>
          {line && <div className={`acct-status ${status.tone}`}>{line}</div>}
          {notes.map((n) => (
            <div key={n.text} className={`acct-status ${n.tone}`}>
              {n.text}
            </div>
          ))}
        </div>
        <div className="acct-row-actions">
          {action === 'relogin' && (
            <button className="btn primary sm" onClick={onAction}>
              Sign in again
            </button>
          )}
          {action === 'verify' && (
            <button className="btn primary sm" onClick={onAction}>
              {COPY.accounts.verify}
            </button>
          )}
          {action === 'use' && (
            <button className="btn-pill" onClick={onAction}>
              Use
            </button>
          )}
          <RowMenu
            label={name}
            removeLabel={removeLabel}
            onRemove={onRemove}
            // a paused login can always be resumed, also once it bills as a key
            paused={kind === 'apiKey' && !paused ? null : paused}
            onRename={() => setRenaming(true)}
            onPause={() =>
              setAccountMeta(harness, id, { paused: !paused }).catch(refused(paused ? 'resume the account' : 'pause the account'))
            }
          />
        </div>
      </div>
      <LimitMeters windows={windows} variant="detail" />
      <UsageHistory harness={harness} account={id} windows={windows} />
    </div>
  );
}
