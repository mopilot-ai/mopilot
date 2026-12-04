// The permission mode and active agent of a chat on a machine: the pick kept for that machine and agent, else what the Host reported, else this Mac's default (the mode a message there would start in).
import { useStore } from '../../store/core';
import { useSessionField } from '../../store/session/useSession';
import { currentFamily, firstTierOf } from '../../harness/family';
import { currentNativeId } from '../../harness/ownership';
import { acpHarnessOf, type HarnessId } from '../../harness/types';
import { switchTargetOf } from '../../session/switchTarget';
import {
  hostPermissionFamily,
  isHostPermission,
  hostPermissionOf,
  machineChatAgent,
  startingHostMode,
} from '../../../shared/host/permissions.mjs';
import type { PermissionMode } from '../../../shared/model/store';

export function useHostPermission(threadId: string | null, agent: string, hostId: string): PermissionMode {
  const saved = useStore((s) =>
    threadId ? s.chatConfig[threadId]?.hostPermission : s.newChatHost?.id === hostId ? s.newChatHost.permission : null,
  );
  const told = useSessionField(threadId, (s) => s.permission);
  const mine = useStore((s) => s.prefs.permission);
  const picked = hostPermissionOf(saved, hostId, agent);
  return picked ?? (isHostPermission(told) ? (told as PermissionMode) : startingHostMode({ hostId, harness: agent, macDefault: mine }));
}

/** Whether the chat's agent on the machine is in a mode of its own and no permission has been picked since: the menu then names that mode. */
export function useHostOwnMode(threadId: string | null, agent: string, hostId: string): boolean {
  return useStore((s) => {
    const config = threadId ? s.chatConfig[threadId] : null;
    return config?.hostOwnMode === hostId && !hostPermissionOf(config.hostPermission, hostId, agent);
  });
}

/**
 * The agent a started chat runs on its machine now ('claude', 'codex', or a basic agent's bare id), or null when unknown.
 * Reads the Host's reported agent (`chatConfig.hostAgent`) and the chat's own current segment before composer props, so a
 * switched chat or a chat with a held switch still matches what its Host applies model, permission and plan picks to.
 */
export function useMachineChatAgent(
  threadId: string | null,
  fallback: { basic?: string | null; harness?: HarnessId | null } = {},
): string | null {
  const pending = useSessionField(threadId, (s) => !!switchTargetOf(s));
  return useStore((s) => {
    if (!threadId) return null;
    const segments = s.segments?.[threadId];
    return machineChatAgent({
      hostAgent: s.chatConfig?.[threadId]?.hostAgent,
      ownBasic: acpHarnessOf(currentNativeId(segments, threadId)),
      basic: fallback.basic,
      harness: fallback.harness,
      pending,
      currentFirstTier: firstTierOf(currentFamily(segments, threadId)),
    });
  });
}

/** The first-tier permission family ('claude' | 'codex') of a started chat on a machine, or null for an ACP agent without Host permission anchors. */
export function useMachinePermissionFamily(
  threadId: string | null,
  fallback: { basic?: string | null; harness?: HarnessId | null } = {},
): HarnessId | null {
  return hostPermissionFamily(useMachineChatAgent(threadId, fallback) ?? '');
}
