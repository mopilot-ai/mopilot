// The small mark under a message the `mopilot` command line sent (shared/cliMark.mjs), in the transcript as it streams, after a restart and in the chat's history.
import { SquareTerminal } from '../../ui/icons';

export function ViaCliMark() {
  return (
    <div className="user-mentions">
      <span className="mention-chip file tab" data-kind="via-cli" title="Sent by the mopilot command line">
        <SquareTerminal size={12} strokeWidth={1.8} />
        via command line
      </span>
    </div>
  );
}
