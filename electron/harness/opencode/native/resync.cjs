// Catching one chat's session up after its server's event stream dropped: the stream replays nothing, so what the turn
// said, the calls that ended, what is waiting for an answer and whether the turn is over are read from the server.
const { missed } = require('./translate.cjs');
const { settleTurn } = require('./turn.cjs');

const PAGE = 100;
/** How far back a turn's first message is looked for. */
const PAGES = 20;

/** The messages from the one with `id` on, oldest first; [] when the session no longer has it. */
async function since(/** @type {any} */ agent, /** @type {string} */ session, /** @type {string} */ id) {
  /** @type {any[]} */
  const newest = [];
  /** @type {string | null} */
  let cursor = null;
  for (let page = 0; page < PAGES; page++) {
    const found = await agent
      .api()
      .call('session.messages', { path: { sessionID: session }, query: { limit: PAGE, ...(cursor ? { cursor } : { order: 'desc' }) } });
    newest.push(...(found?.data ?? []));
    const at = newest.findIndex((m) => m.id === id);
    if (at >= 0) return newest.slice(0, at + 1).reverse();
    cursor = found?.cursor?.next ?? null;
    if (!cursor) break;
  }
  return [];
}

/** What waits for an answer in the session or a sub-agent under it, the ones whose start was missed included. */
async function waiting(/** @type {any} */ agent, /** @type {any} */ s) {
  for (const [operation, type] of /** @type {const} */ ([
    ['permission.pending', 'permission.asked'],
    ['form.pending', 'form.created'],
  ])) {
    const found = await agent.api().call(operation, { directory: s.cwd });
    for (const item of found?.data ?? []) {
      if ((await agent.adopt(item.sessionID)) !== s) continue;
      if (type === 'permission.asked') void agent.ask(s, item);
      else agent.question(s, item);
    }
  }
}

/** @param {any} agent the OpencodeAgent @param {any} s its session */
async function catchUp(agent, s) {
  const run = s.run;
  if (run?.sent) {
    // whether it still runs, read before its messages: a turn that ends in between is caught by the next events
    const active = !!(await agent.api().call('session.active'))?.data?.[s.id];
    const messages = run.inputID ? await since(agent, s.id, run.inputID) : [];
    agent.send(s, missed(s, messages));
    // its message is in the session: it was delivered, whether or not that was heard
    if (messages.length) run.delivered.add(run.inputID);
    const idle = messages.find((m) => m.type === 'idle');
    if (s.run === run && !active && idle) {
      const last = messages.findLast((m) => m.type === 'assistant');
      run.stepError = last?.error ?? null;
      settleTurn(agent, s, { type: `session.execution.${idle.outcome}`, data: { sessionID: s.id } });
    } else if (s.run === run && !active && !run.inputID) {
      // a command's turn names no message to look for: the session being idle is its end
      run.resolve({ stopReason: 'end_turn' });
    }
  }
  await waiting(agent, s);
}

module.exports = { catchUp, since, PAGE, PAGES };
