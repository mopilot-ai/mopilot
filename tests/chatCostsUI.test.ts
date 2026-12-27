// Estimated cost's "By chat" and "By project" tables (src/components/pages/settings/ChatCosts.tsx, src/lib/chatCosts.ts): eight chats by tokens, a click opens one, a deleted one says so, worktrees count for their project, only the newest answer lands.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  setup,
  calls,
  responses,
  resetCtl,
  defaultState,
  useStore,
  render,
  click,
  text,
  flush,
  act,
  setValue,
} from './support/settings-harness.ts';

await setup();
const { createElement: h } = await import('react');
const { EstimatedCost } = await import('../src/components/pages/settings/EstimatedCost.tsx');

const NOW = new Date(2026, 10, 22, 15, 0, 0).getTime();
const use = (chat: string, tokens: number, o: any = {}) => ({
  chat,
  day: '',
  harness: 'codex',
  model: 'gpt-5.5',
  pay: 'key',
  requests: 1,
  in: tokens,
  out: 0,
  cacheRead: 0,
  cacheWrite: 0,
  ...o,
});
const asks = () => calls.filter((c) => c[0] === 'ledger.chats');
const thread = (id: string, cwd: string, name = id) => ({ id, name, title: name, cwd, preview: '', createdAt: 1, updatedAt: 1 });

beforeEach(() => {
  resetCtl();
  useStore.setState(
    {
      ...defaultState(),
      home: '/Users/me',
      savedProjects: [{ id: 'p1', name: 'App', roots: [{ path: '/src/app' }] }] as any,
      worktreeOf: { tree: '/src/app' },
      chatProject: {},
      momoChats: { momo: 'main' },
      threads: {
        big: thread('big', '/src/app', 'Fix sync'),
        tree: thread('tree', '/Users/me/.mopilot/worktrees/1/app', 'In a worktree'),
        other: thread('other', '/src/lib/.claude/worktrees/w1', 'Elsewhere'),
        home: thread('home', '/Users/me', 'At home'),
        momo: thread('momo', '/x', 'MoMo'),
      } as any,
    },
    true,
  );
  const row = {
    day: '2026-11-22',
    harness: 'codex',
    model: 'gpt-5.5',
    pay: 'key',
    requests: 1,
    in: 10,
    out: 0,
    cacheRead: 0,
    cacheWrite: 0,
    usd: 1,
  };
  responses['ledger.summary'] = { rows: [row], rollup: 'ok', unread: [] };
  responses['ledger.chats'] = {
    rows: [
      use('big', 3_000_000),
      use('big', 1_000_000, { harness: 'claude', model: 'nobody-1' }),
      use('tree', 2_000_000),
      use('gone', 500_000),
      use('other', 400_000),
      use('home', 300_000),
      use('far', 200_000),
      use('codexTree', 100_000),
      use('lost', 50_000, { model: 'nobody-1' }),
      use('momo', 9_000_000),
    ],
    chats: {
      gone: { deleted: true },
      far: { title: 'Far away', folder: '/src/far' },
      codexTree: { preview: 'Tidy the tool', folder: '/Users/me/.codex/worktrees/a/tool' },
      lost: { deleted: true },
    },
  };
});

const table = (host: Element, caption: string) =>
  [...host.querySelectorAll('table')]
    .filter((t) => text(t.querySelector('caption')) === caption)
    .flatMap((t) => [...t.querySelectorAll('tbody tr')].map((r) => [...r.querySelectorAll('td')].map((td) => text(td))));

test('by chat and by project, with agents, tokens and cost, and a click opens the chat', async () => {
  const { host, unmount } = await render(h(EstimatedCost, { now: () => NOW }));
  await flush();
  assert.deepEqual(table(host, 'By chat'), [
    ['Fix sync', 'Codex, Claude Code', '4M', '$15.00 + 1 unpriced'],
    ['In a worktree', 'Codex', '2M', '$10.00'],
    ['Deleted chat', 'Codex', '500k', '$2.50'],
    ['Elsewhere', 'Codex', '400k', '$2.00'],
    ['At home', 'Codex', '300k', '$1.50'],
    ['Far away', 'Codex', '200k', '$1.00'],
    ['Tidy the tool', 'Codex', '100k', '$0.50'],
    ['Deleted chat', 'Codex', '50k', 'No list price'],
  ]);
  assert.deepEqual(
    table(host, 'By project').map((r) => [r[0], r[2]]),
    [
      ['App', '6M'],
      ['No project', '850k'],
      ['lib', '400k'],
      ['far', '200k'],
      ['tool', '100k'],
    ],
  );
  assert.match(text(host), /Sessions run outside MoPilot are not in these two tables\./);
  assert.deepEqual(asks()[0][1], { from: '2026-10-24', to: '2026-11-22' });
  assert.ok((asks()[0][2] as string[]).includes('big'));
  await click(host.querySelector('.estimated-cost-chat') as HTMLElement);
  assert.deepEqual(calls.find((c) => c[0] === 'navigate')?.[1], { name: 'thread', id: 'big' });
  await unmount();
});

test('asked for 7 and 30 days only, an older answer never replaces a newer one, and a failed read says so', async () => {
  let first!: (v: unknown) => void;
  const answer = responses['ledger.chats'];
  responses['ledger.chats'] = new Promise((r) => (first = r));
  const { host, unmount } = await render(h(EstimatedCost, { now: () => NOW }));
  await flush();
  assert.equal(table(host, 'By chat').length, 0, 'nothing before the answer');
  const pick = async (v: string) => {
    await setValue(host.querySelector('select') as HTMLSelectElement, v, 'change');
    await flush();
  };
  responses['ledger.chats'] = { rows: [], chats: {} };
  await pick('7');
  await act(async () => first(answer));
  assert.equal(table(host, 'By chat').length, 0);
  await pick('all');
  assert.equal(asks().length, 2);
  responses['ledger.chats'] = Promise.reject(new Error('disk gone'));
  await pick('30');
  assert.match(text(host), /Couldn't read usage by chat: Disk gone\./);
  await unmount();
});

test('a deleted chat stays in its project, and a chat that leaves the window while the page is open is asked about again', async () => {
  responses['ledger.chats'] = {
    rows: [use('gone', 500_000), use('assigned', 400_000), use('big', 300_000)],
    chats: { gone: { deleted: true, folder: '/src/app' }, assigned: { title: 'Assigned', projectId: 'p1', folder: '/elsewhere' } },
  };
  const { host, unmount } = await render(h(EstimatedCost, { now: () => NOW }));
  await flush();
  assert.deepEqual(
    table(host, 'By project').map((r) => [r[0], r[2]]),
    [['App', '1.2M']],
  );
  assert.equal(asks().length, 1);
  // archived: the window drops it, main names it
  const before = responses['ledger.chats'] as { rows: unknown[]; chats: object };
  responses['ledger.chats'] = { ...before, chats: { ...before.chats, big: { title: 'Fix sync' } } };
  await act(async () => {
    const { big: _big, ...threads } = useStore.getState().threads;
    useStore.setState({ threads });
  });
  await flush();
  assert.equal(asks().length, 2);
  assert.ok(!(asks()[1][2] as string[]).includes('big'));
  assert.equal(table(host, 'By chat').find((r) => r[2] === '300k')?.[0], 'Fix sync');
  await unmount();
});

test('chats that used the same keep a steady order', async () => {
  // the bridge's types are a module of their own: loading it here keeps it counted
  await import('../src/lib/native/ledger.ts');
  const { sumBy } = await import('../src/lib/chatCosts.ts');
  assert.deepEqual(
    sumBy([use('b', 1), use('a', 1)] as any, (id) => id).map((s) => s.key),
    ['a', 'b'],
  );
});
