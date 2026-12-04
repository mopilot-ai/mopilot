// One prompt on `opencode serve`, from sending it to how it ended: it ends with the execution that took the message in
// (the server answers the send before any of that), reporting the tokens it used and what it changed in the chat's folder.
const { noteIgnored } = require('../../../ignored.cjs');
const { RpcError } = require('../../acp/rpc.cjs');
const catalogs = require('./catalog.cjs');
const { abandoned, totalOf } = require('./translate.cjs');

/**
 * @typedef {{ inputID: string | null, sent: boolean, queued: boolean, diffs: boolean, any: boolean, delivered: Set<string>, ended: { type: string, error: any, delivered: Set<string> } | null,
 *   settling: boolean, cancelled: boolean, usage: any, finish: string | null, stepError: any,
 *   resolve: (answer: object) => void, reject: (error: Error) => void }} Run
 * `any`: the send named no message (a command), so the first one delivered is its own.
 */

const EXECUTION = /^session\.execution\.(succeeded|failed|interrupted)$/;
/** A command may expand a shell template first; and one that only changes state queues nothing, which is waited this long. */
const COMMAND_TIMEOUT_MS = 10 * 60_000;
const COMMAND_QUIET_MS = 1500;

/** @returns {{ run: Run, done: Promise<any> }} */
function newRun() {
  /** @type {any} */
  let resolve;
  /** @type {any} */
  let reject;
  const done = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  // a server that ends while the send is under way fails both: the send's own failure is the one reported
  done.catch((error) => noteIgnored('end an opencode turn', error));
  const run = {
    inputID: null,
    sent: false,
    queued: false,
    diffs: false,
    any: false,
    delivered: new Set(),
    ended: null,
    settling: false,
    cancelled: false,
  };
  return { run: { ...run, usage: null, finish: null, stepError: null, resolve, reject }, done };
}

/** Sends a message and waits for its turn to end. @param {any} agent @param {any} s @param {any[]} blocks @param {any} [receipt] */
async function promptTurn(agent, s, blocks, receipt) {
  if (s.run) throw new RpcError(-32603, 'opencode is still working on the last message');
  const prompt = catalogs.promptOf(s.catalog, blocks);
  const { run, done } = newRun();
  // only a message of the user's starts a turn whose changes the server can name
  run.diffs = prompt.operation === 'session.prompt';
  s.run = run;
  const path = { sessionID: s.id };
  try {
    if (prompt.hidden)
      await agent.api().call('session.synthetic', {
        path,
        body: { text: prompt.hidden, description: 'Context from MoPilot', delivery: 'steer', resume: false },
      });
    if (run.cancelled) return { stopReason: 'cancelled' };
    if (s.mcpLost) {
      await agent.attachMcp(s.cwd, s.mcp);
      s.mcpLost = false;
    }
    const command = prompt.operation === 'session.command';
    const sent = await agent
      .api()
      .call(prompt.operation, { path, body: prompt.body, ...(command ? { timeoutMs: COMMAND_TIMEOUT_MS } : {}) });
    run.sent = true;
    if (receipt) receipt.received = true;
    if (sent?.data?.id) run.inputID = sent.data.id;
    else run.any = true;
    // the message this turn started with, which a later rewind or branch cuts at
    if (run.inputID && run.diffs) agent.update(s.id, { sessionUpdate: 'turn_input', messageId: run.inputID });
    check(agent, s, run);
    // a stop asked while the message was on its way found nothing to interrupt
    if (run.cancelled && s.run === run && !run.settling) await agent.interrupt(s);
    if (command) await endIfQuiet(agent, s, run);
    return await done;
  } finally {
    if (s.run === run) s.run = null;
  }
}

/** A command that queued no message and left the session idle did its work in the call: the turn is over. */
async function endIfQuiet(/** @type {any} */ agent, /** @type {any} */ s, /** @type {Run} */ run) {
  await agent.sleep(COMMAND_QUIET_MS);
  if (s.run !== run || run.queued || run.delivered.size || run.settling) return;
  const active = await agent.api().call('session.active');
  if (s.run !== run || run.queued || active?.data?.[s.id]) return;
  run.resolve({ stopReason: 'end_turn' });
}

/** Whether the execution that ended took this run's message in; if so the run is over. */
function check(/** @type {any} */ agent, /** @type {any} */ s, /** @type {Run} */ run) {
  if (s.run !== run || run.settling || !run.ended) return;
  const took = run.inputID ? run.ended.delivered.has(run.inputID) : run.any && run.ended.delivered.size > 0;
  if (!took) return;
  run.settling = true;
  void finish(agent, s, run, run.ended).then(run.resolve, run.reject);
}

/** What the turn changed in the chat's folder, as one unified diff ('' for nothing, or a folder opencode can't snapshot). */
async function turnDiff(/** @type {any} */ agent, /** @type {any} */ s, /** @type {string} */ from) {
  try {
    const found = await agent.api().call('session.diff', { path: { sessionID: s.id }, query: { from } });
    return (found?.data ?? [])
      .map((/** @type {any} */ f) => String(f.patch ?? ''))
      .filter(Boolean)
      .map((/** @type {string} */ p) => (p.endsWith('\n') ? p : `${p}\n`))
      .join('');
  } catch (error) {
    noteIgnored("read an opencode turn's changes", error);
    return '';
  }
}

function usageOf(/** @type {any} */ t) {
  if (!t) return {};
  return {
    usage: {
      inputTokens: t.input,
      outputTokens: t.output,
      totalTokens: totalOf(t),
      ...(t.reasoning > 0 ? { thoughtTokens: t.reasoning } : {}),
      ...(t.cache.read > 0 ? { cachedReadTokens: t.cache.read } : {}),
      ...(t.cache.write > 0 ? { cachedWriteTokens: t.cache.write } : {}),
    },
  };
}

/** The run's answer, as `session/prompt` gives it; a failed turn is an error in the provider's words. */
async function finish(/** @type {any} */ agent, /** @type {any} */ s, /** @type {Run} */ run, /** @type {any} */ ended) {
  const stopped = ended.type === 'interrupted' || run.cancelled;
  if (stopped) agent.send(s, abandoned(s));
  if (run.inputID && run.diffs) {
    const diff = await turnDiff(agent, s, run.inputID);
    if (diff) agent.update(s.id, { sessionUpdate: 'turn_diff', diff });
  }
  s.tools.clear();
  if (stopped) return { stopReason: 'cancelled', ...usageOf(run.usage) };
  const error = run.stepError ?? ended.error;
  if (error?.type === 'provider.content-filter') return { stopReason: 'refusal', ...usageOf(run.usage) };
  if (error && error.type !== 'aborted') {
    const auth = error.type === 'provider.auth';
    throw new RpcError(auth ? -32000 : -32603, auth ? `Authentication required: ${error.message}` : error.message || 'opencode failed');
  }
  const reason = run.finish === 'length' ? 'max_tokens' : run.finish === 'content-filter' ? 'refusal' : 'end_turn';
  return { stopReason: reason, ...usageOf(run.usage) };
}

/** Counts a step's tokens, and says how full the model's window is. */
function stepEnded(/** @type {any} */ agent, /** @type {any} */ s, /** @type {any} */ data) {
  const t = data.tokens;
  if (!t) return;
  s.cost += Number(data.cost ?? 0);
  const run = s.run;
  if (run) {
    run.finish = data.finish ?? run.finish;
    const sum = run.usage;
    run.usage = sum
      ? {
          input: sum.input + t.input,
          output: sum.output + t.output,
          reasoning: sum.reasoning + t.reasoning,
          cache: { read: sum.cache.read + t.cache.read, write: sum.cache.write + t.cache.write },
        }
      : t;
  }
  const size = catalogs.findModel(s.catalog, catalogs.modelOf(s.catalog, s.selection))?.limit?.context;
  const used = totalOf(t);
  if (size && used) agent.update(s.id, { sessionUpdate: 'usage_update', used, size, cost: { amount: s.cost, currency: 'USD' } });
}

/** The chat's own session's events that move its run along. */
function settleTurn(/** @type {any} */ agent, /** @type {any} */ s, /** @type {any} */ event) {
  const data = event.data;
  const run = s.run;
  if (event.type === 'session.step.ended') return stepEnded(agent, s, data);
  if (event.type === 'session.step.failed') {
    if (run) run.stepError = data.error;
    return stepEnded(agent, s, data);
  }
  if (!run) return;
  if (event.type === 'session.step.started') run.stepError = null;
  else if (event.type === 'session.inbox.enqueued') run.queued ||= data.item?.type !== 'synthetic';
  else if (event.type === 'session.inbox.delivered') run.delivered.add(data.inboxID);
  const ended = EXECUTION.exec(event.type);
  if (ended) {
    run.ended = { type: ended[1], error: data.error ?? null, delivered: new Set(run.delivered) };
    check(agent, s, run);
  }
}

module.exports = { promptTurn, settleTurn, turnDiff, newRun, check, COMMAND_QUIET_MS };
