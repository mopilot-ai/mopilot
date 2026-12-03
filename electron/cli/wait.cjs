// `mopilot chat send --wait`: sends as `chat send` does, then waits for the controller's own end of the turn that message started (any harness on this Mac) and answers with the agent's reply. Anything but a turn that completed is an error, never a partial reply.
const crypto = require('node:crypto');
const timers = require('node:timers/promises');
const { CliError } = require('./policy.cjs');
const { addHook } = require('../session/hookChain.cjs');
const { cliMessageId } = require('../remote/messageIdentity.cjs');
const { acpStop } = require('../../shared/acpStop.mjs');

/** How often the chat's turn is looked at; a turn's end is also heard at once. */
const POLL_MS = 500;
/** How long a message may sit with the chat idle (held, taken back, or the queue stopped) before this gives up. */
const START_MS = 60_000;

/**
 * @typedef {{ chatId: string, inputToken: string | null, text?: string | null, completed: boolean, short?: string, steered?: string[] }} Completion
 * `short`: why a turn the controller counts as completed did not give its whole reply; `steered`: the messages
 * steered into it, so its reply is not one message's
 */

/** One hook per controller, however many commands wait. @type {WeakMap<object, ReturnType<typeof makeWatch>>} */
const watches = new WeakMap();

/** @param {any} controller the ChatController */
function makeWatch(controller) {
  /** @type {Set<(c: Completion) => void>} */
  const listeners = new Set();
  /** What cut a chat's running turn short, kept with that turn's token until its end is told. @type {Map<string, { token: string | null, why: string }>} */
  const short = new Map();
  const mark = (/** @type {string} */ chatId, /** @type {string} */ why) =>
    void short.set(chatId, { token: controller.rt(chatId).inputToken, why });
  // both are told before the turn's end: a usage limit on any harness, and a basic harness's cut-off reply (shared/acpStop.mjs)
  addHook(controller, 'onLimit', (/** @type {string} */ chatId) => mark(chatId, 'it ended on a usage limit'));
  addHook(controller, 'onLiveEvent', (/** @type {string} */ family, /** @type {any} */ e) => {
    if (family !== 'acp' || e?.kind !== 'turnEnd') return;
    const note = acpStop(e.stopReason, null).note;
    if (note?.kind !== 'cutOff') return;
    const chatId = controller.chatOf(e.key);
    // the controller has not judged the event yet: one of a segment or a turn that is gone ends nothing
    const current =
      controller.isCurrentSource(chatId, { kind: 'acp', key: e.key }) && (!e.turnId || controller.rt(chatId).token === e.turnId);
    if (current) mark(chatId, note.text);
  });
  /** The messages steered into a chat's running turn, and not refused, with that turn's token. @type {Map<string, { token: string | null, ids: Set<string> }>} */
  const steered = new Map();
  // every steer on any harness (a window's, a phone's, another session's) is one dispatch of the controller
  addHook(controller, 'beforeDispatch', (/** @type {{ chatId: string, kind?: string, item: { id: string } }} */ d) => {
    if (d.kind !== 'steer') return;
    const token = controller.rt(d.chatId).inputToken;
    const into = steered.get(d.chatId);
    if (into && into.token === token) into.ids.add(d.item.id);
    else steered.set(d.chatId, { token, ids: new Set([d.item.id]) });
  });
  addHook(
    controller,
    'onDispatchResult',
    (/** @type {{ chatId: string, kind?: string, item: { id: string }, result?: { started?: boolean } }} */ d) => {
      if (d.kind === 'steer' && !d.result?.started) steered.get(d.chatId)?.ids.delete(d.item.id);
    },
  );
  addHook(controller, 'onFinished', (/** @type {Completion} */ completion) => {
    // one left by a turn that never told its end (a crash) is not this turn's
    const marked = short.get(completion.chatId);
    short.delete(completion.chatId);
    const into = steered.get(completion.chatId);
    steered.delete(completion.chatId);
    const told = {
      ...completion,
      ...(marked && marked.token === completion.inputToken ? { short: marked.why } : {}),
      ...(into && into.token === completion.inputToken && into.ids.size ? { steered: [...into.ids] } : {}),
    };
    for (const hear of listeners) hear(told);
  });
  return {
    /** Hears every turn that ends in `chatId` until the returned call. @param {string} chatId @param {(c: Completion) => void} fn */
    listen(chatId, fn) {
      const hear = (/** @type {Completion} */ c) => void (c.chatId === chatId && fn(c));
      listeners.add(hear);
      return () => void listeners.delete(hear);
    },
    /** Where the chat and the message `itemId` stand now. @param {string} chatId @param {string} itemId */
    view(chatId, itemId) {
      const state = controller.state.get(chatId);
      return {
        token: /** @type {string | null} */ (controller.rt(chatId).inputToken),
        turn: /** @type {string} */ (state.turn),
        crashed: /** @type {string | null} */ (state.crashed ?? null),
        // an approval or a question still waits for the user's answer
        asking:
          (state.approvals?.length ?? 0) > 0 ||
          (state.questions ?? []).some((/** @type {{ status?: string }} */ q) => q.status === 'pending'),
        queued: state.queue.some((/** @type {{ id: string }} */ q) => q.id === itemId),
      };
    },
    /** A chat that runs on another machine: its turns end there, not in this controller. @param {string} chatId */
    elsewhere: (chatId) => controller.remote?.owns?.(chatId) === true,
  };
}

const joinedTurn = () =>
  new CliError('joined_turn', 'The message joined a turn that was already running, so its reply is not known. See the chat.');

/** @param {any} controller */
function turnWatch(controller) {
  let watch = watches.get(controller);
  if (!watch) watches.set(controller, (watch = makeWatch(controller)));
  return watch;
}

/**
 * Sends and waits for the turn the message starts. Rejects with `turn_not_finished` (it failed, was stopped or was cut
 * off), `turn_cut_off` (its reply stops at a limit), `turn_shared` (another message was steered into it), `still_queued`
 * (the turn did not start and the message waits to be sent), `turn_failed` (the chat stopped on an error), `joined_turn` (steered into a turn already running, whose
 * reply is not this message's), `awaiting_approval` (it ended with a card still open), `not_started`, `wait_unsupported` (a chat on another machine; nothing is sent), or what the send
 * refused. The signal (the command line went away) ends the wait and nothing else.
 * @param {{ turns: ReturnType<typeof makeWatch>, send: (params: Record<string, unknown>) => Promise<any>,
 *   params: Record<string, unknown>, signal?: AbortSignal, now?: () => number,
 *   sleep?: (ms: number, signal?: AbortSignal) => Promise<unknown>, uuid?: () => string }} o
 */
async function sendAndWait({
  turns,
  send,
  params,
  signal,
  now = Date.now,
  sleep = (ms, s) => timers.setTimeout(ms, undefined, { signal: s, ref: false }),
  uuid = crypto.randomUUID,
}) {
  const chatId = String(params.chatId);
  if (turns.elsewhere(chatId))
    throw new CliError('wait_unsupported', '--wait works for chats on this Mac. Send without it and follow the chat in MoPilot.');
  const sendId = uuid();
  const itemId = cliMessageId(chatId, sendId);
  const mine = `pending-${itemId}`;
  /** @type {Completion[]} */
  const ends = [];
  const off = turns.listen(chatId, (c) => ends.push(c));
  try {
    const sent = await send({ ...params, sendId });
    /** whether the message's own turn was seen running */
    let started = false;
    let elsewhere = 0;
    let idleSince = /** @type {number | null} */ (null);
    for (;;) {
      signal?.throwIfAborted();
      const end = ends.find((c) => c.inputToken === mine);
      // told by the end of the turn it joined, however short that turn was
      const joined = end ? null : ends.find((c) => c.steered?.includes(itemId));
      if (joined) {
        // a steer the harness refused just after that end goes on its own: it waits first, or its turn has begun
        await sleep(POLL_MS, signal);
        const after = turns.view(chatId, itemId);
        if (!after.queued && after.token !== mine && !ends.some((c) => c.inputToken === mine)) throw joinedTurn();
        // that end is behind this message: it is not looked at again
        ends.splice(0, ends.length, ...ends.filter((c) => c !== joined));
        continue;
      }
      if (end) {
        if (end.steered)
          throw new CliError('turn_shared', 'Another message joined this turn, so its reply may not be to yours. See the chat in MoPilot.');
        if (end.completed && turns.view(chatId, itemId).asking)
          throw new CliError('awaiting_approval', 'The turn ended with a card still waiting for your answer in MoPilot.');
        if (end.completed && !end.short) return { ...sent, reply: end.text ?? '' };
        if (end.completed) throw new CliError('turn_cut_off', `The reply is not complete: ${end.short}. See the chat in MoPilot.`);
        // a start that failed puts the message back in the queue just after its end is told; one a window holds to send
        // later (Codex's writer lock) is said by the send's own warning
        await sleep(POLL_MS, signal);
        const kept = !!sent?.warning && !String(sent.warning).includes('was discarded');
        if (kept || turns.view(chatId, itemId).queued)
          throw new CliError(
            'still_queued',
            `The turn did not start, and the message is still queued to be sent: don't send it again.${sent?.warning ? ` ${sent.warning}` : ''}`,
          );
        throw new CliError('turn_not_finished', 'The turn did not finish: it failed, was stopped or was cut off. See the chat in MoPilot.');
      }
      const view = turns.view(chatId, itemId);
      // one still waiting in the queue goes later: said as that, whatever stops the wait, so no script sends it twice
      const waits = () => new CliError('still_queued', "The message has not started and is still queued to be sent: don't send it again.");
      if (view.turn === 'crashed' && view.queued) throw waits();
      if (view.turn === 'crashed')
        throw new CliError('turn_failed', `The chat stopped on an error${view.crashed ? `: ${view.crashed}` : '.'}`);
      const running = view.turn !== 'idle';
      started ||= view.token === mine;
      // another turn runs while the message neither waits nor ever ran its own: it went into that one (twice, so a hand-over is not read as that)
      elsewhere = !started && !view.queued && running && view.token !== mine ? elsewhere + 1 : 0;
      if (elsewhere > 1) throw joinedTurn();
      idleSince = running ? null : (idleSince ?? now());
      if (idleSince !== null && now() - idleSince >= START_MS) {
        if (view.queued) throw waits();
        throw new CliError(
          started ? 'turn_not_finished' : 'not_started',
          started
            ? 'The turn ended without saying how. See the chat in MoPilot.'
            : 'The message has not started. It may still be sent: check the chat in MoPilot before sending it again.',
        );
      }
      await sleep(POLL_MS, signal);
    }
  } finally {
    off();
  }
}

module.exports = { sendAndWait, turnWatch, POLL_MS, START_MS };
