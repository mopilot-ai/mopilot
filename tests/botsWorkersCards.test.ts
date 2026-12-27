// What an independent review found around a bot's workers: the card and step line a start shows, a suggestion card per item and folder, the owner's yes taking a card's place, a restart after a usage limit, and the bot's permission.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { dir, setup } from './support/botsWorkers.ts';

const require = createRequire(import.meta.url);
const { offerRestart } = require('../electron/session/orchestration/autoHarness.cjs');
const { sessionToolCall, sessionCallLine } = await import('../src/lib/sessionToolCall.ts');

const person = (t: any, on: boolean) =>
  t.h.states.set(
    t.home,
    on ? { turn: 'running', activeTurn: { id: 'pending-turn1', human: true } } : { turn: 'running', activeTurn: null },
  );
/** The item a harness records for a bot_worker_start call that answered. */
const toolItem = (args: any, result: any) => ({
  type: 'mcpToolCall',
  server: 'sage_x',
  tool: 'bot_worker_start',
  status: 'completed',
  arguments: args,
  result: { content: [{ type: 'text', text: JSON.stringify(result) }] },
});

test('the session card and step line read the real result: its worktree, its project, or a card that waits', async () => {
  const t = await setup();
  person(t, true);
  const args = { item: 1, task: 'x', project: 'Shop' };
  const own = (await t.call(t.home, 'bot_worker_start', args)).json;
  assert.equal((sessionToolCall(toolItem(args, own)) as any).worktree, true);
  const shared = (await t.call(t.home, 'bot_worker_start', { ...args, use_worktree: false })).json;
  const call = sessionToolCall(toolItem(args, shared)) as any;
  assert.deepEqual([call.worktree, call.project], [false, 'Shop']);
  assert.equal(sessionCallLine(toolItem(args, shared))?.text, 'Started session');
  person(t, false);
  const carded = (await t.call(t.home, 'bot_worker_start', args)).json;
  assert.equal(carded.status, 'proposed');
  assert.equal(sessionCallLine(toolItem(args, carded))?.text, 'Suggested task');
  assert.equal(
    sessionCallLine({ ...toolItem(args, carded), result: { content: [{ type: 'text', text: 'oops' }] } })?.text,
    'Started session',
  );
});

test('a card for another project or item is its own card; the same work moved to another folder replaces it', async () => {
  const blog = dir('blog2');
  const t = await setup({
    projects: [
      { name: 'Shop', path: dir('shop3') },
      { name: 'Blog', path: blog },
    ],
  });
  t.w.service.addItem(t.bot.id, { title: 'Fix the cart', status: 'planned' });
  person(t, false);
  const ask = async (item: number, project: string) =>
    (await t.call(t.home, 'bot_worker_start', { item, task: 'x', project })).json.task_id;
  const shop = await ask(1, 'Shop');
  assert.equal(await ask(1, 'Shop'), shop);
  const second = await ask(2, 'Shop');
  assert.notEqual(second, shop);
  const moved = await ask(1, 'Blog');
  assert.notEqual(moved, shop);
  assert.equal(t.h.journal.proposal(shop).status, 'dismissed');
  assert.equal(t.h.journal.proposal(moved).args.inFolder, blog);
  assert.equal(t.h.journal.proposal(second).status, 'open');
});

test('the owner’s yes in chat takes the open card’s place; a start that fails gives the card back', async () => {
  const t = await setup();
  person(t, false);
  const card = (await t.call(t.home, 'bot_worker_start', { item: 1, task: 'x', project: 'Shop' })).json.task_id;
  person(t, true);
  const start = t.h.orch.start;
  t.h.orch.start = async () => {
    throw new Error('no room');
  };
  assert.equal((await t.call(t.home, 'bot_worker_start', { item: 1, task: 'x', project: 'Shop' })).ok, false);
  assert.equal(t.h.journal.proposal(card).status, 'open');
  t.h.orch.start = start;
  assert.equal((await t.call(t.home, 'bot_worker_start', { item: 1, task: 'x', project: 'Shop' })).json.status, 'started');
  assert.equal(t.h.journal.proposal(card).status, 'dismissed');
  await assert.rejects(async () => t.h.orch.act(card, 'start'));
  assert.equal(t.made.length, 1);
});

test('a worker out of usage is offered again in its project, for its item, and the bot starts that card with its own tool', async () => {
  for (const shared of [false, true]) {
    const t = await setup();
    person(t, true);
    const first = (await t.call(t.home, 'bot_worker_start', { item: 1, task: 'x', project: shared ? undefined : 'Shop' })).json;
    t.h.orch.o.quota = (harness: string) => (harness === t.h.journal.child(first.chat_id).harness ? { limited: true } : { limited: false });
    t.h.orch.o.kinds = () => ['codex', 'claude'];
    t.h.orch.o.usable = async () => true;
    const id = await offerRestart(t.h.orch, first.chat_id);
    const proposal = t.h.journal.proposal(id);
    assert.ok(proposal, 'another harness is offered');
    assert.equal(proposal.args.inFolder, shared ? t.folders.get(first.chat_id).cwd : t.shop);
    assert.equal(proposal.args.botItem, 1);
    assert.equal(proposal.args.shareFolder, shared ? true : undefined);
    assert.match(JSON.stringify(t.h.journal.data), /start it with bot_worker_start/);
    const next = (await t.call(t.home, 'bot_worker_start', { proposal_id: id })).json;
    assert.equal(next.status, 'started', JSON.stringify(next));
    assert.equal(next.item, 1);
    assert.equal(t.w.records.get(next.chat_id).meta.botItem, 1);
    assert.equal(t.made[1].worktreeOf, shared ? null : t.shop);
    assert.equal((await t.call(t.home, 'bot_worker_start', { proposal_id: 'task_none' })).code, 'not_found');
    assert.equal((await t.call(t.home, 'bot_worker_start', { task: 'x' })).code, 'invalid_task');
  }
});

test('a worker never runs above what its bot is set to now, nor in a mode the order of permissions does not know', async () => {
  for (const mode of ['full-access', 'a-mode-added-later']) {
    const t = await setup();
    t.w.records.get(t.home).meta.config = { permission: mode, basePermission: mode };
    t.w.service.updateBot(t.bot.id, { permission: 'default' });
    person(t, true);
    const out = await t.call(t.home, 'bot_worker_start', { item: 1, task: 'x', project: 'Shop' });
    assert.equal(out.ok, true, out.text);
    assert.equal(t.made[0].options.permission, 'default', mode);
    const above = await t.call(t.home, 'bot_worker_start', { item: 1, task: 'x', project: 'Shop', permission_mode: 'full-access' });
    assert.equal(above.ok, false);
    assert.equal(t.made.length, 1);
  }
});
