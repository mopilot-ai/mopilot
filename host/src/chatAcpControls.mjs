// What sets an ACP chat's mode or setting on this Host: a permission anchor (`chat.permit`) as the mode the agent's quirks map it onto, and (feature `acpModes`) the agent's own mode or setting, checked against what it advertised, set through the agent and refused with a stated reason when it cannot be. The owner's permission ceiling keeps an agent's own modes fixed, as the Host cannot clamp them.
import { acpModeControl, permissionOf, selectValues } from '../../shared/acpMode.mjs';
import { agentOfKind } from '../../shared/host/chatIds.mjs';
import { isHostPermission, nativeModeOf, permissionAnchorsOf } from '../../shared/host/permissions.mjs';
import { withinCeiling } from '../../shared/host/policy.mjs';
import { setAutomatic } from '../../electron/harness/acp/settings.cjs';
import { HostRefusal } from './hostFs.mjs';
import { UnsupportedError } from './errors.mjs';

/**
 * @param {{ acpHost: any, isAcp: (chatId: string) => boolean, refOf: (chatId: string) => { kind: string, key: string }, publish: (chatId: string, patch: { permission: string | null }) => void, noteMode: (chatId: string, mode: string) => void, dataDir: string, ceiling?: () => string | undefined }} o
 * `isAcp`: whether the chat runs on an ACP agent (Claude Code and Codex take `chat.permit`); `refOf`: the agent the chat runs on now and the key of its
 * session (not the chat's id once it switched); `publish`: tells the chat's lane; `noteMode`: tells the
 * owner's rules the mode the chat is in (./policy.mjs); `dataDir`: where a chat with no folder opens; `ceiling`: the owner's most trusting mode now
 */
export function createAcpControls({ acpHost, isAcp, refOf, publish, noteMode, dataDir, ceiling = () => undefined }) {
  /** The agent's own mode ids and the permission anchor each means. @param {string} chatId */
  const modeMap = (chatId) => quirksOf(/** @type {string} */ (agentOfKind(refOf(chatId).kind)))?.permissionModes;
  /** @param {string} agent */
  const quirksOf = (agent) => acpHost.quirksOf(agent);
  /** @param {string} chatId */
  const sessionOf = (chatId) => refOf(chatId).key;
  /**
   * The agent changed how much it may do by its own mode or setting: the permission menu and the owner's rules follow. What the menu has no
   * word for cannot be ranked, so the menu shows none and the rules hold it as the most trusting. @param {string} chatId @param {unknown} id
   */
  const moved = (chatId, id) => {
    const named = typeof id === 'string' ? permissionOf(modeMap(chatId), id) : null;
    const anchor = isHostPermission(named) ? named : null;
    publish(chatId, { permission: anchor });
    noteMode(chatId, anchor ?? 'full-access');
  };
  /** @param {string} chatId */
  const need = (chatId) => {
    if (!isAcp(chatId))
      throw new UnsupportedError(
        'This agent has no modes of its own here. Claude Code and Codex change permissions with the permission menu.',
      );
  };
  /** An agent's own mode cannot be held to the ceiling, so a ceiling below Full access keeps it fixed. */
  const fixed = () => {
    const max = ceiling();
    if (max && !withinCeiling('full-access', max))
      throw new HostRefusal('policy_refused', "This machine's rules keep the agent's own modes fixed. Use the permission menu instead.", {
        key: 'permissionMax',
        max,
      });
  };
  /** @param {unknown} error */
  const refused = (error) => {
    if (error instanceof HostRefusal || error instanceof UnsupportedError) return error;
    // no session to change yet: said as that, with what to do
    if (error instanceof Error && /^Send a message first/.test(error.message))
      return new HostRefusal('no_session', 'This chat has no open session with the agent yet. Send a message first.');
    return new HostRefusal('mode_unavailable', error instanceof Error ? error.message : 'This agent could not change that.');
  };
  const api = {
    /**
     * A permission anchor as `chat.permit` sends it: the wire speaks anchors, and the agent's quirks say which mode of its own one means.
     * @param {{ chatId: string, value: string, cwd?: string, open?: boolean }} p `cwd`/`open`: a chat with no session yet opens (its first message carries the pick)
     */
    async setPermission({ chatId, value, cwd, open = false }) {
      const mode = nativeModeOf(modeMap(chatId), value);
      const key = sessionOf(chatId);
      try {
        // a mode picked before the chat's first message must hold from that turn: open the session now, not after the prompt went
        const chat = open || cwd ? await acpHost.ensure(key, { cwd: cwd ?? dataDir, chatId }) : await acpHost.live(key);
        // an agent that declares its modes only as a setting (opencode, Kimi) is set through that setting, as This Mac sets it
        const control = acpModeControl(chat?.state);
        if (control?.via === 'config') await acpHost.setConfigOption(key, control.configId, mode);
        else await acpHost.setMode(key, mode);
      } catch (error) {
        throw new HostRefusal('mode_unavailable', error instanceof Error ? error.message : 'This agent could not change its mode.');
      }
      // the lane carries the anchor every client and the policy rank, never the agent's private mode id
      if (isHostPermission(value)) publish(chatId, { permission: value });
    },
    /** @param {{ chatId: string, modeId: string }} p */
    async setMode({ chatId, modeId }) {
      need(chatId);
      const key = sessionOf(chatId);
      try {
        const control = acpModeControl((await acpHost.live(key)).state);
        // read after the session is open: reopening one takes a while, and the owner may lower the ceiling meanwhile
        fixed();
        if (control && !control.options.some((m) => m.id === modeId))
          throw new HostRefusal('mode_unavailable', 'This agent does not offer that mode.');
        // as `setPermission`: a mode that is a value of a setting is set through the setting
        if (control?.via === 'config') await acpHost.setConfigOption(key, control.configId, modeId);
        else await acpHost.setMode(key, modeId);
        moved(chatId, modeId);
      } catch (error) {
        throw refused(error);
      }
    },
    /** @param {{ chatId: string, configId: string, value: unknown }} p */
    async setConfig({ chatId, configId, value }) {
      need(chatId);
      try {
        const key = sessionOf(chatId);
        const chat = await acpHost.live(key);
        const option = (chat.state?.configOptions ?? []).find((/** @type {any} */ o) => o.id === configId);
        if (!option) throw new HostRefusal('mode_unavailable', 'This agent has no such setting.');
        // the agent's own approval or permission behavior can sit under any category: only a model or effort setting is safe under a ceiling
        const harmless = option.category === 'model' || option.category === 'thought_level';
        if (!harmless) fixed();
        if (value !== null && option.type === 'select' && !selectValues(option).some((/** @type {any} */ v) => v.value === value))
          throw new HostRefusal('mode_unavailable', `This agent does not offer ${String(value)} for ${option.name ?? configId}.`);
        // null is Automatic: the agent keeps the value it starts with
        if (value === null) await setAutomatic(acpHost, key, configId);
        else await acpHost.setConfigOption(key, configId, value);
        // only a `mode` setting's value is a mode the menu may name; any other unranked setting may be the agent's approval behaviour
        if (!harmless) moved(chatId, option.category === 'mode' ? value : null);
      } catch (error) {
        throw refused(error);
      }
    },
  };
  return {
    ...api,
    /** The permission anchors this Host can set on an ACP agent: the modes its quirks map onto them, in the canonical order. @param {string} agent */
    anchorsOf: (agent) => permissionAnchorsOf(quirksOf(agent)?.permissionModes),
    /** What the chat runtime offers for feature `acpModes`: the agent's own mode or setting, refused with a reason when it cannot be set. */
    chat: { setAcpMode: api.setMode, setAcpConfig: api.setConfig },
  };
}
