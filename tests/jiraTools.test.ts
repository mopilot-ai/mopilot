// The Jira tools a chat uses (electron/capabilities/tools/jiraTools.cjs): reading is free, a comment or a transition waits for the user's card, and every refusal reaches the agent in words.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { registerJiraTools } = require('../electron/capabilities/tools/jiraTools.cjs');
const { setJira, currentJira } = require('../electron/platform/startSource.cjs');

const TRANSITIONS = [
  { id: '11', name: 'Start work', to: 'In Progress' },
  { id: '31', name: 'Done', to: 'Done' },
];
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
      calls.push(['find', issue, o]), { ok: true, key: 'ENG-12', title: 'T', url: 'u', state: 'To Do', done: false, context: 'quoted' }
    ),
    transitions: async (issue: string) => (
      calls.push(['transitions', issue]),
      { ok: true, key: 'ENG-12', url: 'u', site: 'https://acme.atlassian.net', state: 'To Do', transitions: TRANSITIONS }
    ),
    comment: async (at: any, body: string) => (calls.push(['comment', at, body]), { ok: true, key: at.key, url: 'u' }),
    transition: async (at: any, t: any) => (calls.push(['transition', at, t]), { ok: true, key: at.key, state: t.to }),
    ...over,
  };
  let jira: any = conn;
  const remove = registerJiraTools(registry, {
    owner: (ctx: any) => ctx.chat ?? null,
    jira: () => jira,
    ask: async (chatId: string, _signal: any, card: any) => (cards.push([chatId, card]), answer),
  });
  const call = (name: string, args: any, ctx: any = { chat: 'chat' }) => tools[name].handler(args, ctx);
  return { tools, cards, calls, call, remove, unset: () => (jira = null) };
}

test('reading an issue asks nothing, takes a bare key, and its text comes only quoted', async () => {
  const w = world();
  assert.deepEqual(await w.call('jira_get_issue', { issue: 'ENG-12' }), {
    key: 'ENG-12',
    url: 'u',
    status: 'To Do',
    done: false,
    issue: 'quoted',
  });
  assert.deepEqual(w.calls, [['find', 'ENG-12', { withText: true, forTool: true, bare: true }]]);
  assert.equal(w.cards.length, 0);
  await assert.rejects(w.call('jira_get_issue', { issue: 'ENG-12' }, {}), /does not own/);
});

test('a comment waits for a card showing every word, then posts to the issue the card named', async () => {
  const w = world();
  assert.deepEqual(await w.call('jira_comment', { issue: 'https://x/browse/ENG-12', body: 'PR: #5' }), { key: 'ENG-12', url: 'u' });
  assert.equal(w.cards[0][1].title, 'Comment on ENG-12 in Jira?');
  assert.equal(w.cards[0][1].message, 'PR: #5');
  assert.deepEqual(
    w.calls.at(-1),
    ['comment', { key: 'ENG-12', site: 'https://acme.atlassian.net' }, 'PR: #5'],
    'the issue on the site the card named',
  );
  await assert.rejects(w.call('jira_comment', { issue: 'ENG-12', body: ' ' }), /needs some text/);
  await assert.rejects(w.call('jira_comment', { issue: 'ENG-12', body: 3 }), /needs some text/);
  await assert.rejects(w.call('jira_comment', { issue: 'ENG-12', body: 'x'.repeat(8_001) }), /at most 8000/);
  assert.equal(w.cards.length, 1);
});

test('a transition is found by its name or its status, needs a card, and uses the id the card named', async () => {
  const w = world();
  assert.deepEqual(await w.call('jira_transition', { issue: 'ENG-12', to: 'in progress' }), { key: 'ENG-12', status: 'In Progress' });
  assert.equal(w.cards[0][1].title, 'Move ENG-12 to In Progress?');
  assert.equal(w.cards[0][1].message, 'It is To Do now; the transition is “Start work”.');
  assert.deepEqual(w.calls.at(-1), ['transition', { key: 'ENG-12', site: 'https://acme.atlassian.net' }, TRANSITIONS[0]]);
  await w.call('jira_transition', { issue: 'ENG-12', to: 'Done' });
  assert.equal(w.cards[1][1].message, 'It is To Do now.');
  await assert.rejects(
    w.call('jira_transition', { issue: 'ENG-12', to: 'Shipped' }),
    /can't go to “Shipped” now\. It is To Do; its transitions: Start work \(to In Progress\), Done\./,
  );
  await assert.rejects(w.call('jira_transition', { issue: 'ENG-12', to: 5 }), /can't go to “”/);
  const there = world({ transitions: async () => ({ ok: true, key: 'ENG-1', url: 'u', state: 'Done', transitions: [TRANSITIONS[1]] }) });
  assert.deepEqual(await there.call('jira_transition', { issue: 'ENG-1', to: 'done' }), { key: 'ENG-1', status: 'Done', unchanged: true });
  assert.equal(there.cards.length, 0);
  const none = world({ transitions: async () => ({ ok: true, key: 'ENG-2', url: 'u', state: '', transitions: [] }) });
  await assert.rejects(none.call('jira_transition', { issue: 'ENG-2', to: 'Done' }), /It is in no status; its transitions: none/);
  const blank = world({ transitions: async () => ({ ok: true, key: 'ENG-3', url: 'u', state: '', transitions: [TRANSITIONS[1]] }) });
  await blank.call('jira_transition', { issue: 'ENG-3', to: 'Done' });
  assert.equal(blank.cards[0][1].message, 'It is in no status now.');
});

test('a declined card posts or moves nothing', async () => {
  const w = world({}, { decision: 'deny' });
  await assert.rejects(w.call('jira_comment', { issue: 'ENG-12', body: 'x' }), /didn’t allow the comment/);
  await assert.rejects(w.call('jira_transition', { issue: 'ENG-12', to: 'Done' }), /didn’t allow moving ENG-12\. It is still To Do/);
  assert.ok(!w.calls.some((c) => c[0] === 'comment' || c[0] === 'transition'));
});

test("the connection's refusals and its absence reach the agent; main's holder serves the tools; removing takes them away", async () => {
  const refused = world({
    find: async () => ({ ok: false, error: 'Connect Jira in Settings → Connectors first.' }),
    transitions: async () => ({ ok: false, error: 'Jira has no issue ENG-9 you can see.' }),
  });
  await assert.rejects(refused.call('jira_get_issue', { issue: 'ENG-9' }), /Connect Jira/);
  await assert.rejects(refused.call('jira_comment', { issue: 'ENG-9', body: 'x' }), /no issue ENG-9/);
  await assert.rejects(refused.call('jira_transition', { issue: 'ENG-9', to: 'Done' }), /no issue ENG-9/);
  const w = world();
  w.unset();
  await assert.rejects(w.call('jira_get_issue', { issue: 'ENG-12' }), /isn’t available yet/);
  w.remove();
  assert.deepEqual(Object.keys(w.tools), []);
  const conn = {};
  setJira(conn);
  assert.equal(currentJira(), conn);
  setJira(null);
});
