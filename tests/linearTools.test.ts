// The Linear tools a chat uses (electron/capabilities/tools/linearTools.cjs): reading is free, a comment or a state change waits for the user's card, and every refusal reaches the agent in words.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { registerLinearTools } = require('../electron/capabilities/tools/linearTools.cjs');

function world(over: Record<string, any> = {}, answer: any = { decision: 'allow' }) {
  const tools: Record<string, any> = {};
  const registry = {
    register(tool: any) {
      tools[tool.name] = tool;
      return () => delete tools[tool.name];
    },
  };
  const cards: any[] = [];
  const calls: any[] = [];
  const conn: any = {
    find: async (issue: string, o: any) => (
      calls.push(['find', issue, o]),
      { ok: true, key: 'ENG-12', title: 'T', url: 'u', state: 'Todo', done: false, branch: 'b', context: 'quoted' }
    ),
    states: async (issue: string) => (
      calls.push(['states', issue]),
      {
        ok: true,
        id: 'uuid',
        key: 'ENG-12',
        url: 'u',
        state: 'Todo',
        states: ['Todo', 'In Progress'],
        stateIds: [
          { id: 's1', name: 'Todo' },
          { id: 's2', name: 'In Progress' },
        ],
      }
    ),
    comment: async (issue: any, body: string) => (calls.push(['comment', issue.id ?? issue, body]), { ok: true, key: 'ENG-12', url: 'c' }),
    setState: async (issue: any, st: any) => (calls.push(['setState', issue.id ?? issue, st]), { ok: true, key: 'ENG-12', state: st.name }),
    ...over,
  };
  let linear: any = conn;
  const remove = registerLinearTools(registry, {
    owner: (ctx: any) => ctx.chat ?? null,
    linear: () => linear,
    ask: async (chatId: string, _signal: any, card: any) => (cards.push([chatId, card]), answer),
  });
  const call = (name: string, args: any, ctx: any = { chat: 'chat' }) => tools[name].handler(args, ctx);
  return { tools, cards, calls, call, remove, unset: () => (linear = null) };
}

test('reading an issue asks nothing, and its title and text come only inside the quoted issue', async () => {
  const w = world();
  assert.deepEqual(await w.call('linear_get_issue', { issue: 'ENG-12' }), {
    key: 'ENG-12',
    url: 'u',
    state: 'Todo',
    done: false,
    branch: 'b',
    issue: 'quoted',
  });
  assert.deepEqual(w.calls, [['find', 'ENG-12', { withText: true, forTool: true }]]);
  assert.equal(w.cards.length, 0);
  await assert.rejects(w.call('linear_get_issue', { issue: 'ENG-12' }, {}), /does not own/);
});

test('a comment waits for the card, which shows every word of it, then posts it to the issue the card named', async () => {
  const w = world();
  assert.deepEqual(await w.call('linear_comment', { issue: 'ENG-12', body: 'PR: #5' }), { key: 'ENG-12', url: 'c' });
  assert.equal(w.cards[0][1].title, 'Comment on ENG-12 in Linear?');
  assert.equal(w.cards[0][1].message, 'PR: #5');
  assert.deepEqual(w.calls.at(-1), ['comment', 'uuid', 'PR: #5'], 'by the id the card was drawn for');
  const long = 'x'.repeat(8_000);
  await w.call('linear_comment', { issue: 'ENG-12', body: long });
  assert.equal(w.cards[1][1].message, long, 'nothing is hidden from the card');
});

test('an empty or too long comment is refused before any card', async () => {
  const w = world();
  await assert.rejects(w.call('linear_comment', { issue: 'ENG-12', body: '  ' }), /needs some text/);
  await assert.rejects(w.call('linear_comment', { issue: 'ENG-12', body: undefined }), /needs some text/);
  await assert.rejects(w.call('linear_comment', { issue: 'ENG-12', body: 'x'.repeat(8_001) }), /at most 8000 characters/);
  assert.equal(w.cards.length, 0);
});

test('a declined card posts or moves nothing', async () => {
  const w = world({}, { decision: 'deny' });
  await assert.rejects(w.call('linear_comment', { issue: 'ENG-12', body: 'x' }), /didn’t allow the comment/);
  await assert.rejects(
    w.call('linear_set_state', { issue: 'ENG-12', state: 'In Progress' }),
    /didn’t allow moving ENG-12\. It is still Todo/,
  );
  assert.ok(!w.calls.some((c) => c[0] === 'comment' || c[0] === 'setState'));
});

test('a state change names the state the team calls it, skips one already there, and refuses an unknown one', async () => {
  const w = world();
  assert.deepEqual(await w.call('linear_set_state', { issue: 'ENG-12', state: 'in progress' }), { key: 'ENG-12', state: 'In Progress' });
  assert.deepEqual(w.calls.at(-1), ['setState', 'uuid', { id: 's2', name: 'In Progress' }], 'the issue and state the card named');
  assert.equal(w.cards[0][1].title, 'Move ENG-12 to In Progress?');
  assert.equal(w.cards[0][1].message, 'It is Todo now.');
  assert.deepEqual(await w.call('linear_set_state', { issue: 'ENG-12', state: 'todo' }), { key: 'ENG-12', state: 'Todo', unchanged: true });
  assert.equal(w.cards.length, 1, 'no card for a state it already has');
  await assert.rejects(
    w.call('linear_set_state', { issue: 'ENG-12', state: 'Shipped' }),
    /no state “Shipped”\. Its states: Todo, In Progress/,
  );
  await assert.rejects(w.call('linear_set_state', { issue: 'ENG-12', state: undefined }), /no state “”/);
  const none = world({
    states: async () => ({ ok: true, id: 'i', key: 'ENG-1', url: 'u', state: '', states: ['Todo'], stateIds: [{ id: 's', name: 'Todo' }] }),
  });
  await none.call('linear_set_state', { issue: 'ENG-1', state: 'Todo' });
  assert.equal(none.cards[0][1].message, 'It is in no state now.');
});

test("the connection's refusals and its absence reach the agent in words; removing takes the tools away", async () => {
  const refused = world({
    find: async () => ({ ok: false, error: 'Connect Linear in Settings → Connectors first.' }),
    states: async () => ({ ok: false, error: 'Linear has no issue ENG-9 you can see.' }),
  });
  await assert.rejects(refused.call('linear_get_issue', { issue: 'ENG-9' }), /Connect Linear/);
  await assert.rejects(refused.call('linear_comment', { issue: 'ENG-9', body: 'x' }), /no issue ENG-9/);
  await assert.rejects(refused.call('linear_set_state', { issue: 'ENG-9', state: 'Todo' }), /no issue ENG-9/);
  const late = world({ comment: async () => ({ ok: false, error: 'Linear is limiting requests right now.' }) });
  await assert.rejects(late.call('linear_comment', { issue: 'ENG-12', body: 'x' }), /limiting/);
  const w = world();
  w.unset();
  await assert.rejects(w.call('linear_get_issue', { issue: 'ENG-12' }), /isn’t available yet/);
  w.remove();
  assert.deepEqual(Object.keys(w.tools), []);
});

test('the tools read the connection main registers, once it does', () => {
  const { setLinear, currentLinear } = require('../electron/platform/startSource.cjs');
  const conn = { find: async () => null };
  setLinear(conn);
  assert.equal(currentLinear(), conn);
  setLinear(null);
  assert.equal(currentLinear(), null);
});
