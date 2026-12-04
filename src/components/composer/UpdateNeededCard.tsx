// The card above a machine chat's composer when this Mac or the machine's Host is older than the other works with (shared/compat.mjs, docs/compatibility.md): one sentence naming which to update, with that side's update where it can be run from here. Behind `shared.compat.updateCard`.
import { Server } from '../ui/icons';
import { UpdateButton } from '../host/UpdateButton';
import { useChatMachine } from '../../lib/chatMachine';
import { hostUpdateLine } from '../../lib/machineStatus';
import { useAppVersion } from '../../lib/useAppVersion';
import { useFlag } from '../../lib/flags';
import { native } from '../../lib/native';
import { t } from '../../lib/i18n';
import type { HostMachineRow } from '../../lib/hostMachines';
import { FLOORS, updateNeed } from '../../../shared/compat.mjs';

/** @param floors this build's floors; tests raise one. */
export function UpdateNeeded({ machine, floors = FLOORS }: { machine: HostMachineRow; floors?: typeof FLOORS }) {
  const version = useAppVersion();
  const need = updateNeed({
    pair: 'macHost',
    mine: { side: 'mac', version },
    theirs: { side: 'host', version: machine.hostVersion, floors: machine.hostFloors },
    floors,
  });
  if (!need) return null;
  const mine = need.side === 'mac';
  // shared/compat.mjs updateLine's sentence, written as a key so the interface language can carry it
  const text = t('Update MoPilot on {0}.', [mine ? t('this Mac') : machine.name]);
  // the row's own Update, so a button is offered only where this Mac can run it (not a machine added by command, nor a newer Host)
  const host = mine ? null : hostUpdateLine(machine);
  return (
    <div className="fa-banner host-away-strip update-needed" role="status" aria-label={text}>
      <Server size={16} strokeWidth={1.8} className="fa-icon" aria-hidden="true" />
      <div className="fa-text">
        <div className="fa-title">{text}</div>
        <div className="fa-hint">{t('It needs version {0} or newer.', [need.at])}</div>
      </div>
      {mine && (
        <button type="button" className="btn-pill host-strip-action" onClick={() => void native.updates.check()}>
          {t('Check for updates')}
        </button>
      )}
      {host?.update && <UpdateButton machine={machine} label={host.update.label} />}
    </div>
  );
}

export function UpdateNeededCard({ threadId }: { threadId: string }) {
  const { machine } = useChatMachine(threadId);
  const on = useFlag('shared.compat.updateCard');
  return on && machine?.row ? <UpdateNeeded machine={machine.row} /> : null;
}
