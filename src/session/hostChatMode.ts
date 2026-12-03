// Sets a mode or setting of the agent's own on a chat on a machine, says a refusal in one line with the one way on, and drops the permission pick the change replaces.
import { native } from '../lib/native';
import type { HostChatModeSet } from '../lib/hostChatMode';
import { PERMISSION_LABEL } from '../harness/permissionsMenu';
import { errorText } from '../lib/ignored';
import { get, toast } from '../store/core';
import { setChatConfig } from '../store/projects';
import type { PermissionMode } from '../../shared/model/store';
import { acpCurrentMode } from '../../shared/acpMode.mjs';
import { planExitOf, type ChatAcp } from '../../shared/host/chatAcpView.mjs';

export async function chooseHostMode(
  threadId: string,
  what: HostChatModeSet,
  { hostId, agent, permissions }: { hostId: string; agent: string; permissions: readonly string[] },
): Promise<boolean> {
  const picked = () => JSON.stringify(get().chatConfig[threadId]?.hostPermission ?? null);
  const before = picked();
  try {
    const done = await native.host.chatMode(threadId, what);
    if (done.ok) {
      // the mode just set is the chat's word now: an older permission pick must not go out over it with the next message
      // (a pick made while the change was on its way is newer, and stays)
      if (picked() === before) setChatConfig(threadId, { hostPermission: null });
      return true;
    }
    const most = done.mode && permissions.includes(done.mode) ? (done.mode as PermissionMode) : null;
    const action = most
      ? {
          label: `Use ${PERMISSION_LABEL[most]}`,
          run: () =>
            setChatConfig(threadId, {
              hostPermission: { hostId, harness: agent, value: most },
            }),
        }
      : undefined;
    toast(done.line, 'error', { action });
  } catch (error) {
    toast(errorText(error), 'error');
  }
  return false;
}

/** The mode each chat's agent was in when Plan was turned on here, which turning it off goes back to; another agent's mode of the same name is never restored. */
const beforePlan = new Map<string, string>();

export const NO_PLAN_EXIT = 'Pick a mode in the permission menu to leave Plan.';

/** Turns Plan on or off for an agent whose plan mode is a setting of its own: the setting is changed on the machine, since no message can carry it. */
export function setHostPlanSetting(
  threadId: string,
  acp: ChatAcp | null,
  configId: string,
  on: boolean,
  where: { hostId: string; agent: string; permissions: readonly string[] },
): Promise<boolean> {
  const key = JSON.stringify([threadId, where.hostId, where.agent]);
  if (on) {
    const current = acpCurrentMode(acp);
    if (current) beforePlan.set(key, current);
    return chooseHostMode(threadId, { configId, value: 'plan' }, where);
  }
  const modes = get().basicHarnesses.find((h) => h.id === where.agent)?.permissionModes;
  const back = planExitOf(acp, modes, beforePlan.get(key));
  if (!back) {
    toast(NO_PLAN_EXIT);
    return Promise.resolve(false);
  }
  return chooseHostMode(threadId, { configId, value: back }, where);
}
