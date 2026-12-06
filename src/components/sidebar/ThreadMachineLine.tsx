// A sidebar chat's Host location and the attention state the row shows when it needs a second line.
import { useChatMachine } from '../../lib/chatMachine';
import { useChatAttention } from '../../lib/chatAttention';
import { useFlag } from '../../lib/flags';
import { attentionLine } from '../../../shared/host/attentionLine.mjs';

/**
 * The machine is useful independently of unattended attention states. `headingHostId` is the Host the containing
 * heading already names: that heading says once that its Host is offline, so the row keeps only its attention word.
 */
export function useRowMachineLine(threadId: string, headingHostId?: string) {
  const on = useFlag('host.unattended');
  const { machine } = useChatMachine(threadId);
  const attention = useChatAttention(threadId);
  if (!machine) return null;
  const offline = machine.away && machine.id !== headingHostId;
  const word = on ? attentionLine({ attention, machineName: machine.name, machine: offline ? 'offline' : 'online' }).row : null;
  return { id: machine.id, name: machine.name, cloud: machine.row?.cloud, away: machine.away, word };
}

export function ThreadMachineLine({ word }: { word: string }) {
  return <span className="side-row-sub">{word}</span>;
}
