// Where the Servers section's rows come from: this Mac, or the Host of a chat on a machine (read while the section is shown).
import { noteIgnored } from '../../lib/ignored';
import { native } from '../../lib/native';
import type { PreviewServer } from '../../lib/native/previews';
import { sshTargetOf } from '../../lib/machineShell';
import { visiblePoll } from '../../lib/visiblePoll';

/** How often a machine's servers are asked for while they are shown. Each ask is a connection of its own, over a relay or a phone's data too. */
export const MACHINE_SERVERS_MS = 15_000;

export interface ServerSource {
  list(): Promise<PreviewServer[]>;
  stop(id: string): Promise<unknown>;
  /** calls `changed` when the list may differ; returns the way to end it */
  watch(changed: () => void): () => void;
  canOpen: boolean;
  /** the address that reaches the server's page from this Mac */
  urlOf(server: PreviewServer): Promise<string>;
}

export function serverSource(machineId: string | null, chatId: string): ServerSource {
  if (!machineId)
    return {
      list: () => native.previews.list(chatId),
      stop: (id) => native.previews.stop(chatId, id),
      watch: (changed) => native.previews.onChanged((e) => e?.chatId === chatId && changed()),
      canOpen: true,
      urlOf: async (s) => s.url ?? '',
    };
  // the one call on its way: a slow link's answer is not asked for again, and the next poll takes it
  let asking: Promise<PreviewServer[]> | null = null;
  return {
    // an older Host, or one out of reach, has no rows to show
    list: () => {
      if (asking) return asking;
      const call: Promise<PreviewServer[]> = native.host
        .chatServers(machineId, chatId)
        .catch((error) => {
          noteIgnored("read a machine chat's servers", error);
          return [];
        })
        .finally(() => {
          if (asking === call) asking = null;
        });
      asking = call;
      return call;
    },
    stop: (id) =>
      native.host.stopChatServer(machineId, chatId, id).finally(() => {
        // an answer asked for before the stop says nothing of it
        asking = null;
      }),
    watch: (changed) => visiblePoll(`servers:${machineId}:${chatId}`, MACHINE_SERVERS_MS, changed),
    // a page is reached through the ssh forward; a machine this Mac has no ssh to offers none
    canOpen: !!sshTargetOf(machineId),
    urlOf: async (s) => `http://localhost:${(await native.host.forwardPort(machineId, s.port as number)).localPort}`,
  };
}
