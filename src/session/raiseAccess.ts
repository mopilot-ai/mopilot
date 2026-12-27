// Raising a chat to Full access from its switch divider: the chat's own setting now, never the default new chats start with. One call for every harness: Codex and Claude Code keep it in the chat's config (as the composer's picker does), a basic agent takes the mode its quirks anchor to Full access.
import { get as getState } from '../store/core';
import { setChatConfig } from '../store/projects';
import { chatBasicHarness } from '../store/chats';
import { sessionOf } from '../store/session/useSession';
import { acpModeControl, isAgentMode } from '../../shared/acpMode.mjs';
import { toast } from '../store/core';
import { setAcpConfig, setAcpMode } from './harness/acp';

/** The rows a switch can lower Full access to: a chat on one of them is offered the way back. */
const BELOW = new Set(['read-only', 'default', 'auto-review']);

/** Whether the chat's row is one a lowered Full access can be raised from. */
export const canRaiseAccess = (row: string | null): boolean => row !== null && BELOW.has(row);

/**
 * Whether a switch divider offers "Allow Full access": only the latest divider (the chat's last segment is the one this switch made, and the
 * divider is its own: a saved one by its index, a live one is the newest), and only while the chat stands on the row the switch left it on.
 * Once the person changed the access by hand after the move, in either direction, it is gone.
 * @param item the divider: its id and what the switch lowered @param segments the chat's saved segments @param row the chat's row now
 */
export function offersFullAccess(
  item: { id: string; lowered?: { from: string; to: string } },
  segments: { handoff: { lowered?: { from: string; to: string } } | null }[] | undefined,
  row: string | null,
): boolean {
  const lowered = item.lowered;
  const last = segments?.at(-1)?.handoff?.lowered;
  if (!lowered || !last || last.to !== lowered.to || row !== lowered.to || !canRaiseAccess(row)) return false;
  const saved = /^switch-(\d+)$/.exec(item.id);
  return !saved || Number(saved[1]) === segments!.length - 1;
}

/** Put the chat on Full access now; false (and said why) when its agent has no such mode or refused. */
export async function allowFullAccess(chatId: string): Promise<boolean> {
  const s = getState();
  const source = chatBasicHarness(chatId, s);
  if (!source) {
    setChatConfig(chatId, { permission: 'full-access' });
    if (getState().chatConfig[chatId]?.permission === 'full-access') return true;
    toast('Full access could not be set for this chat.', 'error');
    return false;
  }
  const entry = s.basicHarnesses.find((h) => h.id === source);
  const mode = Object.entries(entry?.permissionModes ?? {}).find(
    ([id, row]) => row === 'full-access' && !isAgentMode(entry?.agentModes, id),
  )?.[0];
  const control = acpModeControl(sessionOf(chatId).acp);
  if (!mode || !control) {
    toast('This agent has no Full access mode you can set from here.', 'error');
    return false;
  }
  try {
    return await (control.via === 'config' ? setAcpConfig(chatId, control.configId!, mode) : setAcpMode(chatId, mode));
  } catch {
    toast('Full access could not be set for this chat.', 'error');
    return false;
  }
}
