// "<computer> · <folder>" under an approval card's command (flag `chat.approvalTarget`): the chat's machine or this computer, and the folder the request names or else the chat's.
import { createContext, useContext } from 'react';
import { useChatMachine } from '../../../lib/chatMachine';
import { useFlag } from '../../../lib/flags';
import { isMac } from '../../../lib/platform';
import type { PendingRequest } from '../../../store/types';
import { runsInFolder, runsOnLine } from '../../../../shared/runsOn.mjs';
import { hostFamilyOfHarness } from '../../../../shared/host/chatIds.mjs';

/** The folder of the chat whose cards are being drawn ('' where nothing says). */
export const ApprovalFolder = createContext('');

export const thisComputer = (mac = isMac) => (mac ? 'This Mac' : 'This computer');

export function RunsOn({ req }: { req: PendingRequest }) {
  return useFlag('chat.approvalTarget') && runsInFolder(req.method, req.params) ? <Line req={req} /> : null;
}

/** Mounted only while the flag is on, so an app without it asks nothing about the chat's machine. */
function Line({ req }: { req: PendingRequest }) {
  const chatFolder = useContext(ApprovalFolder);
  const { machine, pending } = useChatMachine(req.threadId ?? null, true);
  // a chat whose machine is not known (not read yet, the read failed, or a machine no longer listed) names no computer
  // rather than the wrong one or a raw id; nor does a Host's chat that reads as local while Host is closed to the account
  const hostChat = !!hostFamilyOfHarness(/^acp:([^:]+):/.exec(req.threadId ?? '')?.[1] ?? '');
  const here = hostChat ? '' : thisComputer();
  const computer = pending ? '' : machine ? (machine.row?.name ?? '') : here;
  const line = runsOnLine({ computer, folder: chatFolder, params: req.params });
  return line ? <div className="approval-cwd approval-runs-on">{line}</div> : null;
}
