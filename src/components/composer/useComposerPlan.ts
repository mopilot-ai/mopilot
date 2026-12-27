// Owns local Plan toggle state and refuses the app's Plan mode while a composer targets a machine or its owner is unresolved.
import { useState } from 'react';
import { useComposerLocation } from '../../session/useComposerLocation';
import { useHostMachines } from '../../lib/hostMachines';
import { useHostAgentChoice } from '../../session/useHostAgentChoice';
import { hostPermissionFamily } from '../../../shared/host/permissions.mjs';
import { configPlanOf } from '../../../shared/host/chatAcpView.mjs';
import { setHostPlanSetting } from '../../session/hostChatMode';
import { useMachineChatAgent } from './useHostPermission';
import type { HarnessId } from '../../harness/types';
import { blocked } from './ComposerCommands';
import { setSession, useSessionField } from '../../store/session/useSession';
import { toast } from '../../store/core';

/**
 * `chat`: the agent the chat runs on (a new chat: the one picked to run on the machine); its family is its id in a machine's agent list. On a machine Plan is the Host's, kept on the chat there: the app offers it for an agent whose
 * row says the machine's Host takes it (`planMode`), and refuses it otherwise with the machine's name (an older Host says nothing).
 */
export function useComposerPlan(
  threadId: string | null,
  sessionPlan: boolean,
  chat: { harness: HarnessId | null; basic: string | null } = { harness: null, basic: null },
) {
  const choice = useHostAgentChoice();
  const activeAgent = useMachineChatAgent(threadId, chat);
  const wanted = choice?.choice?.harness ?? choice?.want ?? '';
  // a basic agent is listed on a machine by its own id; a first-tier one by its family
  const agent = threadId ? activeAgent : (hostPermissionFamily(wanted) ?? wanted);
  const [draftPlan, setDraftPlan] = useState(false);
  const { machine, machineId, pending } = useComposerLocation(threadId);
  const { machines } = useHostMachines();
  const hostTakesPlan =
    !!machineId && !!agent && !!machines.find((m) => m.id === machineId)?.agents.some((a) => a.id === agent && a.planMode === true);
  const hostAcp = useSessionField(threadId, (s) => ({
    acp: s.hostAcp ?? null,
  })).acp;
  // a plan that is a setting of the agent's own is changed on the machine itself, as it is, and read back from there
  const basic = !!agent && !hostPermissionFamily(agent);
  const setting = threadId && machine && basic && !hostTakesPlan ? configPlanOf(hostAcp) : null;
  const planOffWhy = pending
    ? 'Checking where this chat runs.'
    : machine && !hostTakesPlan && !setting
      ? `Plan mode isn't available on ${machine} yet.`
      : null;
  // the machine is not listed (loading, offline): nothing is known of what its Host takes, so a chat keeps showing the Plan it is in, and a send of it to a Host that cannot take it is refused, never sent without Plan. A machine that is listed and does not take Plan for the agent hides a stored Plan (it is only a stale flag from before the chat moved).
  const machineListed = !!machineId && machines.some((m) => m.id === machineId);
  const kept = threadId ? sessionPlan && (hostTakesPlan || !machine || !machineListed || pending) : !planOffWhy && draftPlan;
  const planMode = setting ? setting.on : kept;
  const setPlanMode = (value: boolean) => {
    if (value && planOffWhy) {
      toast(planOffWhy);
      return false;
    }
    if (value && blocked(threadId, 'plan')) return false;
    if (setting && value !== setting.on) {
      const permissions = machines.find((m) => m.id === machineId)?.agents.find((a) => a.id === agent)?.permissions ?? [];
      return void setHostPlanSetting(threadId!, hostAcp, setting.configId, value, { hostId: machineId!, agent: agent!, permissions });
    }
    if (setting) return;
    return threadId ? void setSession(threadId, { plan: value }) : setDraftPlan(value);
  };
  return { planMode, setPlanMode, planOffWhy };
}

/** Native ACP commands belong to the agent; only app-owned Plan entries follow the app toggle's availability. */
export function planCommandOff(command: { name: string; dispatch: string }, reason: string | null): string | undefined {
  return command.name === 'plan' && command.dispatch !== 'passthrough' ? (reason ?? undefined) : undefined;
}

/**
 * "/plan <text>": Plan mode on, then `text` goes now as a plan turn. False (the typed line goes back to the box) when Plan
 * mode was refused or the message did not go out, whichever early exit of `submit` stopped it.
 */
export async function sendAsPlan(
  setPlanMode: (on: boolean) => unknown,
  submit: (o: { text: string; plan: true; raw: true; onSent: () => void }) => Promise<unknown>,
  text: string,
): Promise<boolean> {
  if ((await setPlanMode(true)) === false) return false;
  let sent = false;
  await submit({ text, plan: true, raw: true, onSent: () => (sent = true) });
  return sent;
}
