// Sets an ACP chat's own mode or setting on its machine (`chat.setMode`, `chat.setConfigOption`, feature `acpModes`): it reaches the Host now or fails, and a refusal comes back as the one line to show.
const crypto = require('node:crypto');
const { refusalWords } = require('../../shared/host/refusalWords.mjs');
const { isHostPermission } = require('../../shared/host/permissions.mjs');
const { agentOfKind } = require('../../shared/host/chatIds.mjs');
const { LOCAL_HOST_ID } = require('./ownership.cjs');

const AWAY = (/** @type {string} */ machine) => `Can't reach ${machine}, so the mode is unchanged.`;

/**
 * @param {any} live main's `live` @param {(hostId: string) => any} rowOf the machine's row @param {string} chatId
 * @param {{ modeId?: unknown, configId?: unknown, value?: unknown } | undefined} what a mode of the agent's, or one of its settings
 * @param {() => string} [mintKey]
 * @returns {Promise<{ ok: true } | { ok: false, line: string, mode?: string }>} `mode`: the most the machine allows, when its rules refused
 */
async function setChatMode(live, rowOf, chatId, what, mintKey = () => crypto.randomUUID()) {
  const owner = live?.hostOwnership?.get(chatId);
  if (!owner || owner.hostId === LOCAL_HOST_ID)
    throw Object.assign(new Error('This chat runs on this Mac.'), {
      code: 'invalid',
    });
  const machine = rowOf(owner.hostId)?.name || 'The machine';
  const host = live.connectedHostFor?.(owner.hostId);
  if (!host) return { ok: false, line: AWAY(machine) };
  const setting = typeof what?.modeId !== 'string';
  try {
    await host.call(setting ? 'chat.setConfigOption' : 'chat.setMode', {
      chatId,
      epoch: owner.epoch,
      key: mintKey(),
      ...(setting ? { configId: what?.configId, value: what?.value } : { modeId: what?.modeId }),
    });
    return { ok: true };
  } catch (error) {
    const e = /** @type {any} */ (error);
    if (e?.code === 'host_unreachable') return { ok: false, line: AWAY(machine) };
    // the agent the chat runs on there: the one the lane last said, else the one its id names
    const agent = agentOfKind(live.chats?.get(chatId)?.meta?.config?.hostAgent) ?? /^acp:([^:]+):/.exec(chatId)?.[1];
    const words = refusalWords(e?.code, {
      machine,
      agent,
      message: e?.message,
      details: e?.details,
    });
    const max = e?.details?.key === 'permissionMax' ? e.details.max : null;
    return {
      ok: false,
      line: words?.line ?? String(e?.message ?? `${machine} could not change that.`),
      ...(isHostPermission(max) ? { mode: max } : {}),
    };
  }
}

module.exports = { setChatMode };
