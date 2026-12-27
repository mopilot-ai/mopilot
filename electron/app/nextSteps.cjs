// The suggested next message: which suggestions the person wants, and one written by the chat's own provider for an
// ACP agent that offers none (Claude Code and Codex bring their own).
const { setSuggestionPolicy, awaitsSuggestion, receivePromptSuggestion } = require('../session/promptSuggestions.cjs');
const { addHook } = require('../session/hookChain.cjs');
const { writeText } = require('./writeText.cjs');
const { byFamily } = require('../session/contract/route.cjs');
const { remainingCapacity } = require('../../shared/remainingCapacity.mjs');
const { isMomoMeta } = require('../../shared/momoChat.mjs');
const { noteIgnored } = require('../ignored.cjs');

/** Whose suggestion MoPilot writes: the others bring their own. */
const WRITTEN = { claude: false, codex: false, acp: true, terminal: false };
const MAX_WORDS = 12;
const MAX_CHARS = 120;
const TAIL_CHARS = 2_000;

const ASK = `Below is the end of an agent's last reply to a person. Write the next message that person is most likely to send, in their language: at most ${MAX_WORDS} words, no quotes, no tools. Reply with nothing if there is no clear follow-up.`;

/** The reply as a suggestion, or null when it is empty or too long. A Chinese or Japanese character counts as a word. */
function suggestionFrom(reply) {
  const text = (reply ?? '').trim().replace(/^["'\u201c\u300c]+|["'\u201d\u300d]+$/g, '');
  const words = text.match(/[\u3040-\u30ff\u3400-\u9fff]|[^\s\u3040-\u30ff\u3400-\u9fff]+/g)?.length ?? 0;
  return words && words <= MAX_WORDS && text.length <= MAX_CHARS && !text.includes('\n') ? text : null;
}

/**
 * @param {object} o
 * @param {any} o.live main's late-bound services: the controller, chats and identity registry
 * @param {() => { nextStepSuggestions?: 'all' | 'off', claudeBin?: string | null } | null | undefined} o.prefs
 * @param {{ chatInView: (chatId: string) => boolean } | null | undefined} o.windows the app's windows: whether the focused one shows the chat
 * @param {typeof writeText} [o.write]
 */
function attachNextSteps({ live, prefs, windows, write = writeText }) {
  const controller = live.controller;
  setSuggestionPolicy(controller, () => prefs?.()?.nextStepSuggestions !== 'off');

  const suggest = async (chatId, turnId, reply) => {
    const ref = controller.ref(chatId);
    if (!byFamily(WRITTEN, ref.kind) || !awaitsSuggestion(controller, chatId, turnId)) return;
    if (!windows?.chatInView(chatId) || isMomoMeta(live.chats?.records?.get(chatId)?.meta)) return;
    const left = remainingCapacity(live.identity?.instances('acp'), ref.kind);
    if (left?.limited || (left?.fraction ?? 1) < 0.1) return;
    const cwd = controller.acp?.chats.get(ref.key)?.cwd;
    const text = suggestionFrom(await write(controller, chatId, `${ASK}\n\n${reply.slice(-TAIL_CHARS)}`, { cwd, small: 'only' }));
    // what the agent itself offered meanwhile stays
    if (text && awaitsSuggestion(controller, chatId, turnId) && !controller.state.get(chatId).promptSuggestion)
      receivePromptSuggestion(controller, chatId, { kind: 'acp', key: ref.key }, text, turnId);
  };

  addHook(controller, 'onFinished', (/** @type {{ chatId: string, turnId?: string, completed?: boolean, text?: string }} */ e) => {
    if (prefs?.()?.nextStepSuggestions !== 'all' || !e.completed || !e.turnId || !e.text) return;
    void suggest(e.chatId, e.turnId, e.text).catch((error) => noteIgnored('write a suggested next message', error));
  });
}

module.exports = { attachNextSteps, suggestionFrom };
