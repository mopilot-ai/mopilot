// A chat that sets, changes or removes a task's "Only run if" command (electron/capabilities/tools/scheduledTasks.cjs): only as its own shell command could run, with a card that shows the whole command, never from a run nobody watches.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { registerScheduledTaskTools } = require('../electron/capabilities/tools/scheduledTasks.cjs');
const { Registry } = require('../electron/capabilities/contract/registry.cjs');
type World = {
  cwd?: string;
  anchor?: string | undefined;
  unwatched?: string | null;
  answer?: string;
  noAsk?: boolean;
  noAnchor?: boolean;
  noUnwatched?: boolean;
};
function toolWorld(w: World = {}) {
  const registry = new Registry();
  const tasks = new Map<string, any>();
  const cards: any[] = [];
  registerScheduledTaskTools(registry, {
    store: {
      list: async () => ({ tasks: [...tasks.values()], errors: [] }),
      get: async (id: string) => tasks.get(id) ?? null,
      update: async (id: string, c: any) => {
        const next = { ...tasks.get(id), ...c, id };
        tasks.set(id, next);
        return next;
      },
      save: async (a: any) => (tasks.set('n1', { ...a, id: 'n1', runs_in: { apps: ['mopilot'] } }), tasks.get('n1')),
      remove: async () => undefined,
    },
    run: async () => 'c',
    owner: (ctx: any) => ctx.chatId,
    harnessOf: () => 'codex',
    cwdOf: async () => w.cwd ?? '/proj',
    nextRun: () => new Date(Date.UTC(2030, 0, 1)),
    ...(w.noAnchor ? {} : { anchorOf: () => w.anchor ?? 'ask' }),
    ...(w.noUnwatched ? {} : { unwatched: async () => w.unwatched ?? null }),
    ...(w.noAsk ? {} : { confirmGate: async (_c: string, _s: unknown, card: any) => (cards.push(card), w.answer ?? 'allow') }),
  });
  const call = async (tool: string, args: any) => {
    const r = await registry.invoke('chat', 'seg', tool, args);
    return r.ok ? JSON.parse(r.content[0].text) : { error: r.error };
  };
  return { call, tasks, cards };
}

test('a chat may propose a gate when it creates or edits a task; the command is shown in full and a bad one is refused', async () => {
  const w = toolWorld();
  const made = await w.call('create_scheduled_task', { prompt: 'p', schedule: 'FREQ=DAILY', only_run_if: '  git diff --quiet  ' });
  assert.equal(made.onlyRunIf, 'git diff --quiet');
  assert.equal(w.tasks.get('n1').precheck, 'git diff --quiet');
  const plain = await w.call('create_scheduled_task', { prompt: 'p', schedule: 'FREQ=DAILY' });
  assert.equal('onlyRunIf' in plain, false);
  assert.equal(w.tasks.get('n1').precheck, undefined);
  const edited = await w.call('update_scheduled_task', { id: 'n1', only_run_if: 'test -f a' });
  assert.equal(edited.onlyRunIf, 'test -f a');
  const removed = await w.call('update_scheduled_task', { id: 'n1', only_run_if: '' });
  assert.equal('onlyRunIf' in removed, false);
  assert.equal(w.tasks.get('n1').precheck, undefined);
  const bad = await w.call('update_scheduled_task', { id: 'n1', only_run_if: 'a\0b' });
  assert.match(JSON.stringify(bad), /null character/);
  const long = await w.call('create_scheduled_task', { prompt: 'p', schedule: 'FREQ=DAILY', only_run_if: 'x'.repeat(2001) });
  assert.match(JSON.stringify(long), /too long/);
});

const { anchorOf } = require('../electron/capabilities/contract/policy.cjs');
/** [harness, permission mode as the chat reports it, acp state, what setting only_run_if does] */
const MODES: [string, string, any, 'refused' | 'asks' | 'runs'][] = [
  ['codex', 'read-only', null, 'refused'],
  ['codex', 'default', null, 'asks'],
  ['codex', 'auto-review', null, 'asks'],
  ['codex', 'full-access', null, 'runs'],
  ['claude', 'plan', null, 'refused'],
  ['claude', 'dontAsk', null, 'refused'],
  ['claude', 'default', null, 'asks'],
  ['claude', 'acceptEdits', null, 'asks'],
  ['claude', 'auto', null, 'asks'],
  ['claude', 'bypassPermissions', null, 'runs'],
  ['acp:kimi', 'default', null, 'asks'],
  ['acp:kimi', 'default', { modes: { currentModeId: 'plan' }, anchors: { plan: 'readOnly' } }, 'refused'],
  ['acp:kimi', 'default', { modes: { currentModeId: 'auto' }, anchors: { auto: 'auto' } }, 'asks'],
  ['acp:kimi', 'default', { modes: { currentModeId: 'yolo' }, anchors: { yolo: 'full' } }, 'runs'],
];
for (const [harness, mode, acp, outcome] of MODES) {
  const what = acp ? `${mode} with its mode ${acp.modes.currentModeId}` : mode;
  test(`a ${harness} chat in ${what} mode: setting only_run_if ${outcome === 'runs' ? 'is not asked (its own shell command is not asked either)' : outcome === 'asks' ? 'asks on a card with the whole command' : 'is refused, never silent'}`, async () => {
    const anchor = anchorOf({ harness, permission: mode, acp });
    const w = toolWorld({ anchor });
    const r = await w.call('create_scheduled_task', {
      prompt: 'p',
      schedule: 'FREQ=DAILY',
      only_run_if: 'test -n "$(git status --porcelain)"',
    });
    if (outcome === 'refused') {
      assert.match(JSON.stringify(r), /read-only or plan mode/);
      assert.equal(w.tasks.size, 0, 'no task was made');
      assert.deepEqual(w.cards, []);
    } else {
      assert.equal(r.onlyRunIf, 'test -n "$(git status --porcelain)"');
      assert.equal(w.cards.length, outcome === 'asks' ? 1 : 0);
      if (outcome === 'asks')
        assert.deepEqual(w.cards[0], {
          change: 'set',
          command: 'test -n "$(git status --porcelain)"',
          previous: '',
          taskName: 'p',
          cwd: '/proj',
        });
    }
  });
}

test('a card shows the whole command for each change: set, change, remove; the same command or none asks nothing', async () => {
  const w = toolWorld();
  const long = `${'a'.repeat(300)}\nsecond line && ${'b'.repeat(300)}`;
  await w.call('create_scheduled_task', { name: 'Nightly', prompt: 'p', schedule: 'FREQ=DAILY', only_run_if: long });
  assert.equal(w.cards[0].command, long, 'never cut');
  assert.equal(w.cards[0].taskName, 'Nightly');
  await w.call('update_scheduled_task', { id: 'n1', only_run_if: 'new' });
  assert.deepEqual(w.cards[1], { change: 'change', command: 'new', previous: long, taskName: 'Nightly', cwd: '/proj' });
  await w.call('update_scheduled_task', { id: 'n1', only_run_if: ' new ' });
  await w.call('update_scheduled_task', { id: 'n1', name: 'Renamed', prompt: 'q' });
  assert.equal(w.cards.length, 2, 'the same command, or a call that leaves it alone, asks nothing');
  // the folder is part of what was allowed: the same command in another folder asks, with the old folder and the new
  await w.call('update_scheduled_task', { id: 'n1', only_run_if: ' new ', cwd: '/other' });
  assert.deepEqual(w.cards[2], {
    change: 'folder',
    command: 'new',
    previous: 'new',
    taskName: 'Renamed',
    cwd: '/other',
    previousCwd: '/proj',
  });
  // the folder alone, with no word of the command: the same question
  await w.call('update_scheduled_task', { id: 'n1', cwd: '/third' });
  assert.deepEqual(w.cards[3], {
    change: 'folder',
    command: 'new',
    previous: 'new',
    taskName: 'Renamed',
    cwd: '/third',
    previousCwd: '/other',
  });
  await w.call('update_scheduled_task', { id: 'n1', only_run_if: '' });
  assert.deepEqual(w.cards[4], { change: 'remove', command: '', previous: 'new', taskName: 'Renamed', cwd: '/third' });
  assert.equal(w.tasks.get('n1').precheck, undefined);
  await w.call('update_scheduled_task', { id: 'n1', only_run_if: '' });
  assert.equal(w.cards.length, 5, 'nothing to remove');
  // a folder change for a task that has no command, or for one that is not there, asks nothing
  const plain = toolWorld();
  plain.tasks.set('p1', { id: 'p1', name: 'Plain', prompt: 'p', cwds: ['/proj'] });
  await plain.call('update_scheduled_task', { id: 'p1', cwd: '/elsewhere' });
  await plain.call('update_scheduled_task', { id: 'nobody', cwd: '/elsewhere' });
  assert.equal(plain.cards.length, 0);
  assert.deepEqual(plain.tasks.get('p1').cwds, ['/elsewhere']);
  // a task with no folder and a chat with none: the card names neither
  const bare = toolWorld({ cwd: '' });
  await bare.call('create_scheduled_task', { prompt: 'p', schedule: 'FREQ=DAILY', only_run_if: 'true' });
  assert.equal(bare.cards[0].cwd, '');
  bare.tasks.set('n2', { id: 'n2', prompt: 'p', precheck: 'old' });
  await bare.call('update_scheduled_task', { id: 'n2', only_run_if: 'new' });
  assert.deepEqual([bare.cards[1].taskName, bare.cards[1].cwd], ['', '']);
});

test('a refused, unanswered or unavailable card sets nothing; a run nobody watches cannot set it at all', async () => {
  const task = { prompt: 'p', schedule: 'FREQ=DAILY', only_run_if: 'true' };
  const denied = toolWorld({ answer: 'deny' });
  assert.match(JSON.stringify(await denied.call('create_scheduled_task', task)), /did not allow/);
  assert.equal(denied.tasks.size, 0);
  const gone = toolWorld({ answer: 'unanswered' });
  assert.match(JSON.stringify(await gone.call('create_scheduled_task', task)), /went away unanswered/);
  const none = toolWorld({ noAsk: true });
  assert.match(JSON.stringify(await none.call('create_scheduled_task', task)), /No approval card could be shown/);
  assert.equal(none.tasks.size, 0);
  const noOne = toolWorld({ answer: 'unavailable' });
  assert.match(JSON.stringify(await noOne.call('create_scheduled_task', task)), /No approval card could be shown/);
  // the task a person made keeps its command when a call is refused
  const kept = toolWorld({ answer: 'deny' });
  kept.tasks.set('n1', { id: 'n1', name: 'Mine', prompt: 'p', precheck: 'make test', cwds: ['/p'] });
  await kept.call('update_scheduled_task', { id: 'n1', only_run_if: 'rm -rf /' });
  await kept.call('update_scheduled_task', { id: 'n1', only_run_if: '' });
  assert.equal(kept.tasks.get('n1').precheck, 'make test');
  for (const why of ['a scheduled task', 'it is MoMo’s', 'it is a bot’s', 'no input for 10 minutes', 'a turn MoPilot started']) {
    const w = toolWorld({ unwatched: why });
    const r = await w.call('create_scheduled_task', task);
    assert.match(JSON.stringify(r), new RegExp(`No one is watching this chat \\(${why}\\)`));
    assert.equal(w.tasks.size, 0);
    assert.deepEqual(w.cards, []);
    w.tasks.set('n1', { id: 'n1', name: 'T', prompt: 'p', precheck: 'old' });
    assert.match(JSON.stringify(await w.call('update_scheduled_task', { id: 'n1', only_run_if: '' })), /No one is watching/);
    assert.equal(w.tasks.get('n1').precheck, 'old');
    // a call that does not touch the command still works
    const other = await w.call('update_scheduled_task', { id: 'n1', name: 'Renamed' });
    assert.equal(other.name, 'Renamed');
  }
  // MoPilot cannot tell who is watching, or what the chat may run: nothing is set
  const blind = toolWorld({ noUnwatched: true });
  assert.match(JSON.stringify(await blind.call('create_scheduled_task', task)), /could not tell who is watching/);
  const noAnchor = toolWorld({ noAnchor: true });
  assert.match(JSON.stringify(await noAnchor.call('create_scheduled_task', task)), /read-only or plan mode/);
});
