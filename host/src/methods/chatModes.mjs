// The Host's handlers for `chat.setMode` and `chat.setConfigOption` (feature `acpModes`): an ACP agent's own mode or setting on a chat, set through the agent and told to every client on the chat's lane (./chatAcpState.mjs). A runtime that cannot says so; Claude Code and Codex take permission changes through `chat.permit`.
import { UnsupportedError } from '../errors.mjs';

/** @param {{ runtime: { setAcpMode?: (p: any) => Promise<void>, setAcpConfig?: (p: any) => Promise<void> } }} deps */
export default ({ runtime }) => ({
  effects: {
    /** @param {{ chatId: string, modeId: string }} p */
    async 'chat.setMode'(p) {
      if (!runtime.setAcpMode) throw new UnsupportedError("This host cannot change an agent's mode yet. Update it.");
      await runtime.setAcpMode(p);
      return { modeId: p.modeId };
    },
    /** @param {{ chatId: string, configId: string, value: unknown }} p */
    async 'chat.setConfigOption'(p) {
      if (!runtime.setAcpConfig) throw new UnsupportedError("This host cannot change an agent's settings yet. Update it.");
      await runtime.setAcpConfig(p);
      return { configId: p.configId, value: p.value };
    },
  },
});
