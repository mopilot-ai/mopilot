// Pending harness-switch cancellation and summary-carry indicators.
import { useStore, set as setState } from '../../store/core';
import { setSession, useSession } from '../../store/session/useSession';
import { acpHarnessOf, type HarnessId, type PendingSwitch } from '../../harness/types';
import { isFirstTier } from '../../harness/adapter';
import { harnessInfo } from '../../harness/registry';
import { switchAccountLabel, useChatAccount, useHarnessAccounts } from '../../session/harness/select';
import { usePendingPermission } from '../../session/pendingPermission';
import { useSwitchAccess } from '../../session/switchAccess';
import { resolveAccess } from '../../../shared/switchAccess.mjs';
import { SHORT } from '../../../shared/permissionCarry.mjs';
import { HarnessIcon } from './badges';
import { sentLine } from './sentLine';
import { SwitchOptions } from './SwitchOptions';
import { RestartChip } from './RestartChip';
import { useMomoChat } from '../momo/useMomoChat';
import { useMovingSend } from '../../store/movingSends';
import { undoMachineSwitch } from '../../store/machineChatSwitch';

export function clearPendingSwitch(threadId: string) {
  // cannot reject: a write main didn't take is put right from main's copy
  void setSession(threadId, { pendingSwitch: null });
  // a chat on a machine: its Host holds the choice too
  undoMachineSwitch(threadId);
}

function PendingAccount({
  threadId,
  target,
  account,
  automatic,
}: {
  threadId: string;
  target: HarnessId;
  account: PendingSwitch['account'];
  automatic?: boolean;
}) {
  const own = useChatAccount(target, threadId);
  const name = switchAccountLabel(account, own, useHarnessAccounts(target), automatic);
  return name ? <> · {name}</> : null;
}

/** What the chat's permission becomes on the target when its row is lower there ("Full access isn't on X; using Ask"). */
function PermissionNote({ threadId, harness, tapped }: { threadId: string; harness: PendingSwitch['harness']; tapped?: string }) {
  const note = usePendingPermission(threadId, acpHarnessOf(harness) ?? '')?.note;
  const access = useSwitchAccess(threadId, harness);
  // with chat.switchKeepsAccess the chip always names the access the chat will have, and says when the user chose a looser level
  if (!access) return note ? <span className="switch-chip-note">{note}</span> : null;
  const res = resolveAccess(access, tapped);
  const text =
    'line' in access && access.kind !== 'ask' && access.kind !== 'blocked'
      ? access.line
      : res.permission
        ? `Access ${SHORT[res.permission]} (your choice)`
        : res.go
          ? 'Access follows the agent'
          : access.line;
  return <span className="switch-chip-note">{text}</span>;
}

/** Above the composer while a switch waits for the next message. */
export function SwitchChip({ threadId }: { threadId: string }) {
  const { pendingSwitch: p, acp } = useSession(threadId);
  const carry = useStore((s) => s.handoffCarry[threadId]);
  const momo = useMomoChat(threadId);
  const movingTo = useMovingSend(threadId);
  // the message that carries the switch is on its way: nothing to undo now
  if (movingTo)
    return (
      <div className="switch-chip" role="status">
        <HarnessIcon h={movingTo} size={13} />
        <span>
          Moving to <b>{harnessInfo(movingTo)?.label ?? movingTo}</b>
        </span>
      </div>
    );
  if (!p && carry)
    return (
      <div className="switch-chip">
        <span>
          Your first message carries {carry.issue ? 'issue' : 'a summary of'} <b>{carry.fromTitle}</b>
        </span>
        <button
          className="switch-chip-x"
          aria-label={carry.issue ? "Don't carry the issue" : "Don't carry the summary"}
          onClick={() =>
            setState((st) => ({ handoffCarry: Object.fromEntries(Object.entries(st.handoffCarry).filter(([k]) => k !== threadId)) }))
          }
        >
          ×
        </button>
      </div>
    );
  if (!p) return null;
  if (p.restart)
    return (
      <RestartChip
        icon={<HarnessIcon h={p.harness} size={13} />}
        label={harnessInfo(p.harness)?.label ?? p.harness}
        onUndo={() => clearPendingSwitch(threadId)}
        rewind={p.restart.restore ? 'restores' : acp?.rewind && (acp.rewind.files ? 'keeps' : 'no-git')}
      />
    );
  return (
    <div className="switch-chip">
      <HarnessIcon h={p.harness} size={13} />
      {/* the label on the first line; what goes where, and the access, small on the second */}
      <span className="switch-chip-body">
        <span className="switch-chip-main">
          Next message continues on{' '}
          <b>
            {harnessInfo(p.harness)?.label ?? p.harness}
            {p.modelLabel ? ` · ${p.modelLabel}` : ''}
            {isFirstTier(p.harness) && (
              <PendingAccount threadId={threadId} target={p.harness} account={p.account} automatic={p.automaticAccount} />
            )}
          </b>
        </span>
        {/* who receives the conversation, whichever way the switch was confirmed (the sheet, or its one-click path) */}
        <span className="switch-chip-notes">
          <span className="switch-chip-note">
            {sentLine(p.mode, harnessInfo(p.harness)?.label ?? p.harness, harnessInfo(p.harness)?.vendor)}
          </span>
          <PermissionNote threadId={threadId} harness={p.harness} tapped={p.access} />
        </span>
      </span>
      {/* MoMo's brain set this switch, and only its brain chip changes it (main refuses a window's, shared/momoCommands.mjs) */}
      {!momo && <SwitchOptions threadId={threadId} p={p} />}
      {!momo && (
        <button className="btn-pill" aria-label="Cancel switch" onClick={() => clearPendingSwitch(threadId)}>
          Undo
        </button>
      )}
    </div>
  );
}
