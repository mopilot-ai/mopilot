// The Chats home as sections (design-v2 6.1): Needs input first, projects by latest activity, windows, quiet and Other folds, By state, the computer filter, and one entry per chat.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const planPath = '../mobile/src/presentation/homePlan';
const { planHome, quietKey, OTHER_KEY, factProject, sharedStarts } = await import(planPath);

const NOW = Date.UTC(2026, 11, 23, 12, 0, 0);
const DAY = 86_400_000;
type C = {
  id: string;
  title?: string;
  state?: string;
  project?: string;
  projectId?: string;
  at?: number;
  parentId?: string;
  hostId?: string;
  unread?: boolean;
};
const chat = (id: string, project: string, o: Partial<C> = {}): C => ({
  id,
  title: id,
  project,
  projectId: `p-${project}`,
  at: NOW - 1000,
  ...o,
});
const base = { layout: 'project' as const, computer: null, search: '', now: NOW, offline: false, revealed: {} as Record<string, number> };
const ids = (rows: { id: string }[]) => rows.map((r) => r.id);

test('Needs input comes first with Review at two or more, then projects by latest activity', () => {
  const chats = [
    chat('a', 'App', { at: NOW - 5000 }),
    chat('w1', 'Web', { state: 'waiting' }),
    chat('w2', 'Web', { state: 'waiting' }),
    chat('w3', 'Web', { at: NOW }),
  ];
  const plan = planHome({ ...base, chats });
  assert.deepEqual(
    plan.sections.map((s: { title: string }) => s.title),
    ['Needs input', 'Web', 'App'],
  );
  assert.equal(plan.sections[0].review, true);
  assert.deepEqual(ids(plan.sections[0].rows), ['w1', 'w2']);
  // a chat shows once
  assert.deepEqual(ids(plan.listed).sort(), ['a', 'w1', 'w2', 'w3']);
});

test('one waiting chat has no Review', () => {
  const plan = planHome({ ...base, chats: [chat('a', 'App', { state: 'waiting' })] });
  assert.equal(plan.sections[0].review, false);
});

test('Needs input shows five, then the rest behind Show N more', () => {
  const chats = Array.from({ length: 8 }, (_, i) => chat(`n${i}`, 'App', { state: 'waiting' }));
  const plan = planHome({ ...base, chats });
  assert.equal(plan.sections[0].rows.length, 5);
  assert.deepEqual(plan.sections[0].foot, { kind: 'more', count: 3 });
  const open = planHome({ ...base, chats, revealed: { needs: plan.sections[0].more } });
  assert.equal(open.sections[0].rows.length, 8);
});

test('a project shows ten, then Show more; a search shows every match', () => {
  const chats = Array.from({ length: 25 }, (_, i) => chat(`c${i}`, 'App'));
  const plan = planHome({ ...base, chats });
  assert.equal(plan.sections[0].rows.length, 10);
  assert.deepEqual(plan.sections[0].foot, { kind: 'more', count: 10 });
  const found = planHome({ ...base, chats, search: 'c' });
  assert.equal(found.sections[0].rows.length, 25);
  assert.equal(found.sections[0].foot, null);
});

test('the quiet chats of a project fold behind Quiet (N) until opened', () => {
  const chats = [chat('a', 'App'), chat('q1', 'App', { at: NOW - 5 * DAY }), chat('q2', 'App', { at: NOW - 6 * DAY })];
  const plan = planHome({ ...base, chats });
  assert.deepEqual(ids(plan.sections[0].rows), ['a']);
  assert.equal(plan.sections[0].quiet?.count, 2);
  assert.deepEqual(ids(plan.listed), ['a']);
  const open = planHome({ ...base, chats, revealed: { [quietKey('id:p-App')]: 1 } });
  assert.deepEqual(ids(open.listed), ['a', 'q1', 'q2']);
  // searching never folds
  assert.equal(planHome({ ...base, chats, search: 'q' }).sections[0].quiet, null);
});

test('after the sixth project, one-chat idle projects fold into Other projects', () => {
  const chats = Array.from({ length: 9 }, (_, i) => chat(`c${i}`, `P${i}`, { at: NOW - 1000 * (i + 1) }));
  const plan = planHome({ ...base, chats });
  assert.equal(plan.sections.length, 6);
  assert.equal(plan.other?.count, 3);
  assert.equal(plan.other?.open, false);
  assert.equal(plan.listed.length, 6);
  const open = planHome({ ...base, chats, revealed: { [OTHER_KEY]: 1 } });
  assert.equal(open.listed.length, 9);
  assert.equal(planHome({ ...base, chats, search: 'c' }).other, null);
});

test('a project names its computer only when the caller says so', () => {
  const plan = planHome({ ...base, chats: [chat('a', 'App')], computerName: () => 'Studio Mac' });
  assert.equal(plan.sections[0].hint, 'Studio Mac');
  assert.equal(planHome({ ...base, chats: [chat('a', 'App')] }).sections[0].hint, undefined);
});

test('By state: Needs input, Working, Done; a stopped chat is not Needs input', () => {
  const chats = [
    chat('n', 'App', { state: 'waiting' }),
    chat('r', 'App', { state: 'running', at: NOW - 1000 }),
    chat('d', 'App', { unread: true }),
    chat('f', 'App', { ended: 'failed' } as never),
  ];
  const plan = planHome({ ...base, layout: 'state', chats });
  assert.deepEqual(
    plan.sections.map((s: { title: string }) => s.title),
    ['Needs input', 'Working', 'Done'],
  );
  assert.deepEqual(ids(plan.sections[2].rows).sort(), ['d', 'f']);
});

test('By state away from the computer is one list; By project keeps its grouping', () => {
  const chats = [chat('a', 'App', { state: 'waiting' }), chat('b', 'Web')];
  const state = planHome({ ...base, layout: 'state', chats, offline: true });
  assert.equal(state.sections.length, 1);
  assert.equal(state.sections[0].title, null);
  const project = planHome({ ...base, chats, offline: true });
  assert.deepEqual(
    project.sections.map((s: { title: string }) => s.title),
    ['App', 'Web'],
  );
  assert.equal(planHome({ ...base, layout: 'state', chats: [], offline: true }).sections.length, 0);
});

test('the computer filter narrows the list', () => {
  const chats = [chat('a', 'App'), chat('b', 'App', { hostId: 'h1' })];
  assert.deepEqual(ids(planHome({ ...base, chats, computer: 'h1' }).listed), ['b']);
});

test('sub-chats sit under their parent and are not listed as rows', () => {
  const chats = [chat('p', 'App'), chat('k', 'App', { parentId: 'p' })];
  const plan = planHome({ ...base, chats });
  assert.deepEqual(ids(plan.listed), ['p']);
  assert.deepEqual(ids(plan.nested.get('p') ?? []), ['k']);
  assert.equal(plan.labelOf(chats[0]), 'App');
});

test('the project is named in a fact only in By state and never under a parent', () => {
  const at = (layout: 'state' | 'project', needs = false, asks = false) => factProject({ layout, needs, asks }, 'App');
  assert.equal(at('state'), 'App');
  assert.equal(at('project'), undefined, 'its header has said it');
  for (const layout of ['state', 'project'] as const) {
    assert.equal(at(layout, true, true), undefined, 'a question stands alone');
    assert.equal(at(layout, true), 'App', 'a chat that sends no question says at least where it is');
  }
  assert.equal(factProject({ layout: 'state', needs: false, asks: false }, 'No project'), undefined);
});

test('two titles that share their first 28 characters take two lines', () => {
  const same = 'Fix the discount rounding in checkout';
  const set = sharedStarts([{ id: 'a', title: `${same} A` }, { id: 'b', title: `${same} B` }, { id: 'c', title: 'Other' }, { id: 'd' }]);
  assert.deepEqual([...set].sort(), ['a', 'b']);
});
