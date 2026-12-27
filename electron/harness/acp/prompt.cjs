// ACP prompt dispatch owns start cancellation, inherited permissions and the current native prompt's recorded lifetime.
const { RpcError } = require('./rpc.cjs');
const crypto = require('node:crypto');
const { assertInputCurrent, assertInputReady, hasInputReadiness } = require('../../session/contract/inputGuard.cjs');
const { applyLinkedPermission } = require('./linkedSettings.cjs');
const { applyInitialConfig } = require('./initialConfig.cjs');
const { applyPlanMode } = require('./planMode.cjs');
const { takeAfterPlan } = require('./afterPlan.cjs');
const { momoLiteralText } = require('../../../shared/momoCommands.mjs');
const hooks = require('./quirkHooks.cjs');
const { endLate } = require('./sessionUpdates.cjs');

/**
 * session/prompt for the run, and how it ends. A harness whose session is gone (its quirks' sessionLost: it restarted, or could
 * not rebuild its agent) has the chat reopened once, in a new session when it can't load the old one (acp.cjs open says so in
 * one note), and the same prompt sent again; a second loss fails the turn.
 */
function dispatch(host, chat, run, blocks, reopened) {
  const { receipt } = run;
  chat.agent.request('session/prompt', { sessionId: chat.sessionId, prompt: blocks }, { receipt }).then(
    (res) => {
      run.audioResponse = true;
      if (host.admission?.acceptsBin?.(chat.harness, chat.agent.command, chat.agent.binaryStamp) !== false) host.signedInFn(chat.harness);
      host.finish(chat, res?.stopReason ?? 'end_turn', null, run, { usage: res?.usage });
    },
    (cause) => {
      run.audioResponse = cause instanceof RpcError;
      const quirks = host.quirksOf(chat.harness);
      if (!reopened && !run.cancelled && chat.prompting === run && quirks?.sessionLost?.(String(cause?.message ?? cause))) {
        void reopen(host, chat, run, blocks).catch((error) => host.finish(chat, null, String(error?.message ?? error), run));
        return;
      }
      const e = host.authFailed(chat.harness, cause, 'session/prompt', chat.agent);
      const words = String(e?.message ?? e);
      // the quota is read from the harness's own words, before they are put in better ones
      hooks.noteFailure(quirks, run, words, host.now());
      host.finish(chat, null, hooks.failureWords(quirks, words), run);
    },
  );
}

/** Drop the chat's lost session and open it again (a new session when the old one can't be loaded), then send the run's prompt on it. */
async function reopen(host, chat, run, blocks) {
  // a Stop while it reopens is remembered like one while a send starts
  const start = { cancelled: false };
  host.starting.set(chat.key, start);
  // this session is let go with no turn ended (the process too, when the chat holds it alone), so the chat opens again
  host.chats.delete(chat.key);
  host.cancelPermissions(chat.key);
  if (chat.sessionId) host.unbindSession(chat, chat.sessionId);
  host.endTools(chat.key, chat);
  let again;
  try {
    again = await host.ensure(chat.key, { cwd: chat.cwd, chatId: chat.chatId });
  } finally {
    if (host.starting.get(chat.key) === start) host.starting.delete(chat.key);
  }
  if (chat.prompting !== run) return;
  if (start.cancelled) {
    run.cancelled = true;
    return host.finish(chat, null, null, run);
  }
  // the run goes on with the new session's chat object
  again.prompting = run;
  chat.prompting = null;
  dispatch(host, again, run, blocks, true);
}

async function sendPrompt(host, key, p, meta = {}) {
  // starting the agent, its privacy check and loading the session can take a while: Stop meanwhile is remembered
  const start = { cancelled: false };
  host.starting.set(key, start);
  let chat;
  const current = () => {
    if (start.cancelled) throw new Error('Stopped before the message was sent');
    assertInputCurrent(meta);
  };
  try {
    chat = await host.ensure(key, { cwd: p.cwd, chatId: meta.chatId, note: p.note });
    current();
    await applyLinkedPermission(host, chat, p.initialPermission, current);
    current();
    // p.config: the message's model and effort (a scheduled task's run), set on the session before it goes
    await applyInitialConfig(host, chat, p.config, current);
    current();
    await applyPlanMode(host, chat, p.plan, current);
    if (hasInputReadiness(meta)) await assertInputReady(meta);
    current();
  } finally {
    if (host.starting.get(key) === start) host.starting.delete(key);
  }
  if (chat.prompting) throw new Error(`${host.label(chat.harness)} is still working on the last message`);
  // Ordinary MoMo text stays literal; a structured compaction action is native maintenance.
  const given = Array.isArray(p.blocks) ? p.blocks : [];
  // instructions a new session was already started with (quirks.newSessionMeta) are not sent again ahead of the message
  const unsent = chat.appended && p.note ? given.filter((b) => !(b?.annotations && b.text === p.note)) : given;
  const blocks =
    chat.isolated && !meta.compact ? unsent.map((b) => (b?.type === 'text' ? { ...b, text: momoLiteralText(b.text) } : b)) : unsent;
  hooks.assertSendable(host.quirksOf(chat.harness), blocks);
  if (!chat.agent.caps.image && blocks.some((b) => b?.type === 'image')) throw new Error(`${host.label(chat.harness)} can't take images`);
  const left = takeAfterPlan(host, chat);
  if (left) blocks.unshift(left);
  const audio = blocks.some((b) => b?.type === 'audio');
  if (audio && chat.agent.caps.audio !== true) throw new Error(`${host.label(chat.harness)} has not declared support for audio messages`);
  const clientId = typeof meta.uuid === 'string' && meta.uuid ? meta.uuid : crypto.randomUUID();
  const turnId = `at-${clientId}`;
  const audioIntent = audio ? host.audioDispatch.begin(key, clientId, p.display, host.now()) : null;
  const receipt = { received: false };
  const run = { turnId, cancelled: false, audio, audioIntent, audioResponse: false, receipt, ...(meta.compact ? { compact: true } : {}) };
  // the harness's own work since its last prompt ends where this one begins
  endLate(host, chat);
  chat.prompting = run;
  const user = { id: `u-${clientId}`, clientId, content: Array.isArray(p.display) ? p.display : [] };
  host.items.append(key, { t: 'user', turnId, user, at: host.now() });
  host.emitEvent({ key, kind: 'turnStart', turnId, user, human: !!meta.human, cwd: chat.cwd });
  dispatch(host, chat, run, blocks, false);
  return { turnId, ...(audio ? { delivery: 'dispatched' } : {}) };
}

module.exports = { sendPrompt };
