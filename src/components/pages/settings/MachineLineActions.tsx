// The buttons a machine's status line carries (copy a command, update, reinstall, check or start, remove), shown by its row and by its page so neither drops one.
import { copyText } from '../../../session/clipboard';
import type { HostMachineRow } from '../../../lib/hostMachines';
import type { MachineStatusLine } from '../../../lib/machineStatus';
import { UpdateButton } from '../../host/UpdateButton';
import { ReinstallButton } from '../../host/ReinstallButton';
import { CheckButton } from './MachineAgentActions';

export function MachineLineActions({
  machine,
  line,
  onRemove,
}: {
  machine: HostMachineRow;
  line: MachineStatusLine;
  /** absent: the caller has nowhere to ask before removing, so no Remove */
  onRemove?: () => void;
}) {
  return (
    <>
      {line.copy && (
        <button
          className="btn-pill soft small"
          onClick={() => copyText(line.copy!.text, 'Copied')}
          aria-label={`${line.copy.label} for ${machine.name}`}
        >
          {line.copy.label}
        </button>
      )}
      {line.update && <UpdateButton machine={machine} label={line.update.label} />}
      {line.reinstall && <ReinstallButton machine={machine} label={line.reinstall.label} by={line.reinstall.by} />}
      {line.check && <CheckButton machine={machine} label={line.check.label} />}
      {line.remove && onRemove && (
        <button className="btn-pill soft small" onClick={onRemove} aria-label={`${line.remove.label} ${machine.name}`}>
          {line.remove.label}
        </button>
      )}
    </>
  );
}
