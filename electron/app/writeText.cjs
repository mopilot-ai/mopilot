// Text written for a chat by its own provider on a small fast model, no tools: the same call for Claude Code, Codex and ACP agents; null when the provider cannot, is kept apart (MoMo) or does not answer in time.
const os = require('node:os');
const { parseKind } = require('../../shared/harnessKind.mjs');
const { noteIgnored } = require('../ignored.cjs');
const { within } = require('../harness/autoTitle.cjs');
const { isIsolated } = require('../harness/acp/clientMethods.cjs');
const { codexWrite } = require('../harness/codexWrite.cjs');

/** A commit message or a pull request text is not worth a long wait: the subject fallback is used after this. */
const WRITE_MS = 25_000;

/** One writer per family of provider, picked by table so no shared branch names a harness. */
const WRITERS = {
  async claude(controller, _ref, chatId, prompt, { cwd, claudeBin, ms, instructions }) {
    const claude = controller.claudeTurns;
    const reply = await within(claude.api.write(prompt, cwd, claudeBin ?? undefined, claude.accountOf?.(chatId), chatId, instructions), ms);
    return typeof reply === 'string' ? reply : null;
  },
  codex: (controller, ref, _chatId, prompt, { ms, instructions, small }) =>
    codexWrite(controller.codex, ref.id, prompt, ms, instructions, !!small),
  async acp(controller, ref, _chatId, prompt, { cwd, ms, small, start }) {
    const host = controller.acp;
    if (!host || isIsolated(host, ref.key)) return null;
    // a chat not started since the app was opened has no live agent: only a caller that says `start` has its agent's
    // shared process write then, so that a commit message or a pull request's text starts no process
    const chat = host.chats.get(ref.key);
    if (!start && !(chat?.agent && chat.cwd)) return null;
    // an ACP chat's kind is "acp:<harness>": this writer is only reached for one
    const harness = chat?.harness ?? ref.kind.split(':')[1];
    const q = host.quirksOf(harness);
    if (q?.titleSessions === false) return null;
    const reply = await within(
      (async () => {
        const agent = chat?.agent ?? (await host.agent(harness));
        const only = small === 'only';
        return host.titleSessions.write(agent, chat?.cwd || cwd || os.tmpdir(), prompt, ms, q?.anchors ?? {}, (p) => p, only);
      })(),
      ms,
    );
    return typeof reply === 'string' ? reply : null;
  },
};

/**
 * @param {any} controller the ChatController
 * @param {string} chatId
 * @param {string} prompt
 * @param {{ cwd?: string, claudeBin?: string | null, ms?: number, instructions?: string, small?: boolean | 'only', start?: boolean }} o
 *   small: Codex picks its cheapest model instead of the user's default (Claude's is small already; ACP has the agent's).
 *   'only': an ACP agent too writes on a small model, and nothing where its session offers none
 *   instructions: what the hidden model is told it writes (commit and pull request text by default); an ACP agent takes
 *   the prompt alone
 *   start: an ACP chat with no live agent or folder starts its agent's shared process (the dictation cleanup only)
 * @returns {Promise<string | null>}
 */
async function writeText(controller, chatId, prompt, { cwd, claudeBin, ms = WRITE_MS, instructions, small, start }) {
  try {
    const ref = controller.ref(chatId);
    const write = WRITERS[parseKind(ref.kind)?.family ?? ''];
    if (write) return await write(controller, ref, chatId, prompt, { cwd, claudeBin, ms, instructions, small, start });
  } catch (error) {
    noteIgnored('write text with the chat’s own provider', error);
  }
  return null;
}

module.exports = { writeText, WRITE_MS };
