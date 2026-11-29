// A task with a trigger in the store: checked on save, kept in MoPilot's folder (out of the Codex app's and Claude Desktop's stores), and given a new watch when its trigger changes or it resumes.
import { test, assert, setup, fs, path, writeTask } from './support/automation-store/fixture.ts';

const trigger = { kind: 'github.issue-labeled', repo: 'acme/app', label: ' bug ' };

test('a trigger is saved checked and in its own order; one MoPilot cannot watch is refused; clearing it clears its watch', async (t) => {
  const m = setup(t);
  const saved = await m.store.save({ id: 'labeled', name: 'Labeled', prompt: 'p', status: 'ACTIVE', harness: 'acp:opencode', trigger });
  assert.deepEqual({ ...saved.trigger }, { kind: 'github.issue-labeled', repo: 'acme/app', label: 'bug' });
  assert.equal(saved.trigger_from, 1000);
  assert.equal(saved.rrule, undefined, 'a task only an event starts needs no schedule');
  assert.deepEqual({ ...m.read('mopilot', 'labeled').trigger }, { kind: 'github.issue-labeled', repo: 'acme/app', label: 'bug' });
  await assert.rejects(m.store.update('labeled', { trigger: { kind: 'github.issue-labeled', repo: 'acme/app' } }), /needs a label/);
  m.tick();
  const same = await m.store.update('labeled', { prompt: 'q' });
  assert.equal(same.trigger_from, 1000, 'an edit that keeps the trigger keeps its watch');
  m.tick();
  const paused = await m.store.update('labeled', { status: 'PAUSED' });
  assert.equal(paused.trigger_from, 1000);
  m.tick();
  const resumed = await m.store.update('labeled', { status: 'ACTIVE' });
  assert.equal(resumed.trigger_from, 1003, 'a resume is a new watch');
  m.tick();
  const changed = await m.store.update('labeled', { trigger: { ...trigger, label: 'p1' } });
  assert.equal(changed.trigger_from, 1004);
  const cleared = await m.store.update('labeled', { trigger: null, rrule: 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0' });
  assert.equal(cleared.trigger, undefined);
  assert.equal(cleared.trigger_from, undefined);
  assert.equal(m.read('mopilot', 'labeled').trigger_from, undefined);
});

test('a Codex task that gets a trigger leaves the Codex app’s folder; a Claude Code one stays out of Claude Desktop', async (t) => {
  const m = setup(t);
  const codex = await m.store.save({ id: 'codex-task', name: 'C', prompt: 'p', status: 'ACTIVE', rrule: 'FREQ=HOURLY;INTERVAL=1' });
  assert.equal(codex.home, 'codex');
  const moved = await m.store.update('codex-task', { trigger: { kind: 'github.check-failed' } });
  assert.equal(moved.home, 'mopilot');
  assert.equal(moved.native_app, null);
  assert.equal(moved.status, 'ACTIVE');
  assert.equal(m.has('codex', 'codex-task'), false, 'the Codex app would run it as a plain schedule');
  const claude = await m.store.save({
    id: 'claude-task',
    name: 'D',
    prompt: 'p',
    status: 'ACTIVE',
    harness: 'claude',
    trigger: { kind: 'github.check-failed' },
  });
  assert.equal(claude.native_app, null);
  assert.equal(claude.claude_desktop, undefined);
  assert.ok(!m.desktop.tasks.some((d: any) => d.id === 'claude-task'), 'never registered in Claude Desktop');
  // a Claude Code task Desktop runs already is taken out of Desktop when it gets a trigger
  await m.store.save({ id: 'in-desktop', name: 'E', prompt: 'p', status: 'ACTIVE', harness: 'claude', rrule: 'FREQ=HOURLY;INTERVAL=1' });
  assert.ok(m.desktop.tasks.some((d: any) => d.id === 'in-desktop'));
  const out = await m.store.update('in-desktop', { trigger: { kind: 'github.check-failed' } });
  assert.deepEqual(m.desktop.calls.at(-1), ['remove', 'in-desktop']);
  assert.equal(out.native_app, null);
  assert.equal(out.status, 'ACTIVE');
});

test('a task an older MoPilot left in the Codex app’s folder with a trigger moves out', async (t) => {
  const m = setup(t);
  await writeTask(path.join(m.root, 'codex'), {
    id: 'old',
    name: 'O',
    prompt: 'p',
    status: 'ACTIVE',
    rrule: 'FREQ=HOURLY',
    trigger: { kind: 'github.check-failed' },
  });
  assert.deepEqual(await m.store.migrate(), ['old']);
  assert.ok(fs.existsSync(path.join(m.root, 'mopilot', 'old', 'automation.toml')));
});

test('a trigger this MoPilot can’t read is kept as written by an edit that leaves it alone, and refused when it is changed', async (t) => {
  const m = setup(t);
  await writeTask(path.join(m.root, 'mopilot'), {
    id: 'newer',
    name: 'N',
    prompt: 'p',
    status: 'ACTIVE',
    harness: 'claude',
    trigger: { kind: 'github.pr-merged' },
  });
  const paused = await m.store.update('newer', { status: 'PAUSED' });
  assert.equal(paused.status, 'PAUSED');
  assert.equal(m.read('mopilot', 'newer').trigger.kind, 'github.pr-merged');
  // an editor that sends the same trigger back with its keys in another order keeps it too
  await writeTask(path.join(m.root, 'mopilot'), {
    id: 'two',
    name: 'T',
    prompt: 'p',
    status: 'ACTIVE',
    trigger: { kind: 'later.kind', repo: 'a/b' },
  });
  const resaved = await m.store.save({ ...(await m.store.get('two')), trigger: { repo: 'a/b', kind: 'later.kind' }, status: 'PAUSED' });
  assert.equal(resaved.status, 'PAUSED');
  await assert.rejects(m.store.update('newer', { trigger: { kind: 'github.pr-closed' } }), /doesn’t know the trigger/);
});
