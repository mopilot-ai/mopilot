// "Allow MoMo to use <machine>" on the Mac's MoMo screens (src/components/momo/home/AllowMachine.tsx, RowCards.tsx, TasksView.tsx, #5474): with `momo.hostLink` on the fix asks first, in words that say what MoMo may do there, and Allow allows the machine and starts the task again; Cancel and a refusal leave the task as it was; with the flag off the button does what it did before. And the Move sheet says how many tasks on other machines end when MoMo moves (WhereRuns.tsx).
import './support/tz-la.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  act,
  createElement,
  createFixtureSeam,
  createRoot,
  fixtureView,
  flush,
  MomoHomePage,
  NOW,
  resetMomoHomeStore,
  setMomoHomeSeam,
  window,
} from './support/momoHomeRig.ts';
import { useFakeNative as installFlags } from './support/ports/native.ts';

const { ResultCard } = await import('../src/components/momo/home/RowCards.tsx');
const { allowTarget, allowWords } = await import('../src/components/momo/home/AllowMachine.tsx');
const { tasksEndLine } = await import('../src/components/momo/home/WhereRuns.tsx');
const { toIntent } = await import('../src/components/momo/home/homeIntents.ts');

const ALLOW = 'allow|mac-mini|claude';
const MINI = { machineId: 'mac-mini', name: 'Mac mini' };

/** The flag as the app's bridge says it; `undefined` leaves the rig's bridge, which has no flags at all (an older preload). */
function flag(t: any, on: boolean | undefined) {
  if (on !== undefined) installFlags(t, { flags: { isEnabled: (key: string) => on && key === 'momo.hostLink' } });
}

/** A fixture seam that records every move, and refuses `machine.allow` with `refuse` when given. */
function seamOf(view = fixtureView(), refuse?: string) {
  const seam = createFixtureSeam(view, () => NOW);
  const sent: any[] = [];
  const answer = seam.act.bind(seam);
  seam.act = async (a: any) => {
    sent.push(a);
    return refuse && a.type === 'machine.allow' ? { ok: false as const, cause: refuse } : answer(a);
  };
  setMomoHomeSeam(seam);
  resetMomoHomeStore();
  return sent;
}

async function render(t: any, node: any) {
  const host = window.document.createElement('div');
  window.document.body.appendChild(host as any);
  const root = createRoot(host as any);
  await act(async () => root.render(node));
  await flush();
  t.after(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  const body = host as any;
  const click = async (label: string) => {
    const b = [...body.querySelectorAll('button')].find((x: any) => x.textContent.trim() === label);
    assert.ok(b, `no button ${label}`);
    await act(async () => b.click());
    await flush();
  };
  const dialog = () => body.ownerDocument.querySelector('[role="alertdialog"]');
  /** A button of the open question (the page around it may have its own of the same name). */
  const answer = async (label: string) => {
    const b = [...dialog().querySelectorAll('button')].find((x: any) => x.textContent.trim() === label);
    assert.ok(b, `no button ${label} in the question`);
    await act(async () => b.click());
    await flush();
  };
  return { body, text: () => body.textContent as string, click, dialog, answer };
}

/** A result card of task `taskId`, beside the page that holds the view the card's moves read. */
const result = (actions = [{ id: ALLOW, label: 'Allow MoMo to use Mac mini' }], taskId = 't-failed') =>
  createElement(
    'div',
    null,
    createElement(MomoHomePage, { tab: 'notes', now: NOW }),
    createElement(ResultCard, {
      r: {
        taskId,
        settle: 1,
        title: 'Run the tests',
        state: 'failed',
        summary: 'MoMo isn’t allowed to use Mac mini yet.',
        files: [],
        evidence: '',
        checked: '',
        machine: MINI,
        sessionId: null,
        untrusted: true,
        actions,
      },
    }),
  );

test('Allow asks first, naming the machine and what MoMo may do there, then allows it and starts the task again', async (t) => {
  flag(t, true);
  const sent = seamOf();
  const s = await render(t, result());
  await s.click('Allow MoMo to use Mac mini');
  assert.deepEqual(sent, [], 'nothing is sent before the owner agrees');
  const d = s.dialog();
  assert.equal(d.getAttribute('aria-label'), 'Allow MoMo to use Mac mini?');
  assert.match(d.textContent, /start and follow task sessions on Mac mini, in Ask for approval or read-only/);
  assert.match(d.textContent, /Each task gets a new folder made for it\./);
  assert.doesNotMatch(
    d.textContent,
    /confined|limited to|stays in|only in (that|this|its) folder/i,
    'it never claims the session is kept to that folder',
  );
  await s.answer('Allow');
  assert.deepEqual(sent, [
    { type: 'machine.allow', machineId: 'mac-mini' },
    { type: 'task.retry', id: 't-failed' },
  ]);
  assert.equal(s.dialog(), null);
  assert.deepEqual(toIntent({ type: 'machine.allow', machineId: 'mac-mini' }), { kind: 'allow-machine', machineId: 'mac-mini' });
});

test('Cancel sends nothing, and a refused Allow keeps the question open with the real cause and does not start the task', async (t) => {
  flag(t, true);
  const cancelled = seamOf();
  const a = await render(t, result());
  await a.click('Allow MoMo to use Mac mini');
  await a.answer('Cancel');
  assert.equal(a.dialog(), null);
  assert.deepEqual(cancelled, []);

  const refused = seamOf(fixtureView(), 'Mac mini isn’t reachable through the relay yet.');
  const b = await render(t, result());
  await b.click('Allow MoMo to use Mac mini');
  await b.answer('Allow');
  assert.deepEqual(refused, [{ type: 'machine.allow', machineId: 'mac-mini' }]);
  assert.ok(b.dialog(), 'the question stays, so Allow can be tried again');
  assert.match(b.text(), /Mac mini isn’t reachable through the relay yet\./);
});

test('with the flag off, or a bridge without flags, the fix goes to the home as before; another fix never asks', async (t) => {
  for (const on of [undefined, false]) {
    flag(t, on);
    const sent = seamOf();
    const s = await render(t, result());
    await s.click('Allow MoMo to use Mac mini');
    assert.equal(s.dialog(), null);
    assert.deepEqual(sent, [{ type: 'task.act', id: 't-failed', fixId: ALLOW }]);
  }
  flag(t, true);
  const sent = seamOf();
  const s = await render(t, result([{ id: 'review', label: 'Review' }]));
  await s.click('Review');
  assert.equal(s.dialog(), null);
  assert.deepEqual(sent, [{ type: 'task.act', id: 't-failed', fixId: 'review' }]);
  assert.equal(allowTarget('allow'), null, 'an allow fix that names no machine is not one');
  assert.equal(allowTarget(ALLOW), 'mac-mini');
});

test('a failed task’s Allow in Tasks asks the same question; its other fixes run as before', async (t) => {
  flag(t, true);
  const v = fixtureView();
  const failed = v.tasks.find((x) => x.id === 't-failed')!;
  failed.failure = { ...failed.failure!, code: 'machine-unreachable', fix: { id: ALLOW, label: 'Allow MoMo to use Mac mini' } };
  const sent = seamOf(v);
  const s = await render(t, createElement(MomoHomePage, { tab: 'tasks', now: NOW }));
  const open = async (id: string) => {
    await act(async () => s.body.querySelector(`[data-task="${id}"]`).click());
    await flush();
  };
  await open('t-failed');
  await s.click('Allow MoMo to use Mac mini');
  assert.equal(s.dialog().getAttribute('aria-label'), allowWords('Mac mini').title);
  await s.answer('Allow');
  assert.deepEqual(sent, [
    { type: 'machine.allow', machineId: 'mac-mini' },
    { type: 'task.retry', id: 't-failed' },
  ]);
  sent.length = 0;
  await open('t-missing');
  await s.click('Install Codex on Mac mini');
  assert.deepEqual(sent, [{ type: 'fix.run', id: 'install-agent:mac-mini:Codex' }]);
});

test('the Move sheet says how many tasks on other machines end when MoMo moves, and nothing when none do', async (t) => {
  const task = (machineId: string, state: string) => ({ state, where: { machine: { machineId, name: machineId }, agent: 'x' } }) as any;
  assert.equal(tasksEndLine([task('studio', 'working'), task('mini', 'done'), task('mini', 'watching')], 'studio'), null);
  assert.equal(
    tasksEndLine([task('mini', 'needs_you'), task('studio', 'working')], 'studio'),
    '1 task on another machine ends when MoMo moves.',
  );
  assert.equal(
    tasksEndLine([task('mini', 'working'), task('pc', 'needs_you')], 'studio'),
    '2 tasks on other machines end when MoMo moves.',
  );

  for (const [tasks, line] of [
    [fixtureView().tasks, '1 task on another machine ends when MoMo moves.'],
    [fixtureView().tasks.filter((x) => x.where.machine.machineId === 'studio'), null],
  ] as const) {
    const v = { ...fixtureView(), tasks: [...tasks] };
    seamOf(v);
    const s = await render(t, createElement(MomoHomePage, { tab: 'chat', now: NOW }));
    await s.click('Runs on Studio');
    const sheet = s.body.ownerDocument.querySelector('[role="dialog"][aria-label="Where MoMo runs"]');
    assert.ok(sheet, 'the Move sheet is open');
    if (line) assert.ok(sheet.textContent.includes(line));
    else assert.doesNotMatch(sheet.textContent, /end when MoMo moves|ends when MoMo moves/);
    await s.click('Runs on Studio');
  }
});

test('a task the home already started when the machine was allowed is not started twice', async (t) => {
  flag(t, true);
  const sent = seamOf();
  const s = await render(t, result(undefined, 't-started'));
  await s.click('Allow MoMo to use Mac mini');
  await s.answer('Allow');
  assert.deepEqual(sent, [{ type: 'machine.allow', machineId: 'mac-mini' }]);
});

const LINKED = [
  { machineId: 'mac-mini', name: 'Mac mini', needsAllow: false },
  { machineId: 'this-mac', name: 'This Mac', needsAllow: true },
];

/** The page with the Move sheet open over a view that lists `linked`. */
async function sheet(t: any, linked: any, refuse?: string) {
  const sent = seamOf({ ...fixtureView(), linkedMachines: linked }, refuse);
  const s = await render(t, createElement(MomoHomePage, { tab: 'chat', now: NOW }));
  await s.click('Runs on Studio');
  const where = () => s.body.ownerDocument.querySelector('[role="dialog"][aria-label="Where MoMo runs"]');
  const list = () => where().querySelector('[aria-label="Machines MoMo can use"]');
  const row = (id: string) => list()?.querySelector(`[data-machine="${id}"]`) ?? null;
  const press = async (id: string, label: string) => {
    const b = [...row(id).querySelectorAll('button')].find((x: any) => x.textContent.trim() === label);
    assert.ok(b, `no ${label} on ${id}`);
    await act(async () => b.click());
    await flush();
  };
  return { ...s, sent, list, row, press };
}

test('the machines MoMo can use are listed in the Move sheet; Remove asks first and takes the machine off', async (t) => {
  flag(t, true);
  const s = await sheet(t, LINKED);
  assert.match(s.list().textContent, /Machines MoMo can use/);
  assert.ok(s.row('mac-mini') && s.row('this-mac'));
  await s.press('mac-mini', 'Remove');
  assert.equal(s.dialog().getAttribute('aria-label'), 'Remove Mac mini?');
  assert.match(s.dialog().textContent, /MoMo stops using it; its running tasks there stop\./);
  await s.answer('Cancel');
  assert.deepEqual(s.sent, []);
  await s.press('mac-mini', 'Remove');
  await s.answer('Remove');
  assert.deepEqual(s.sent, [{ type: 'machine.remove', machineId: 'mac-mini' }]);
  assert.equal(s.row('mac-mini'), null);
  assert.equal(s.dialog(), null);
  assert.deepEqual(toIntent({ type: 'machine.remove', machineId: 'mac-mini' }), { kind: 'remove-machine', machineId: 'mac-mini' });
});

test('a machine waiting after a move says so and can be allowed again; a refusal keeps the question with its cause', async (t) => {
  flag(t, true);
  const s = await sheet(t, LINKED);
  assert.match(s.row('this-mac').textContent, /Waiting for Allow again/);
  assert.doesNotMatch(s.row('mac-mini').textContent, /Waiting/);
  await s.press('this-mac', 'Allow');
  assert.equal(s.dialog().getAttribute('aria-label'), 'Allow MoMo to use This Mac?');
  await s.answer('Allow');
  assert.deepEqual(s.sent, [{ type: 'machine.allow', machineId: 'this-mac' }]);
  assert.doesNotMatch(s.row('this-mac').textContent, /Waiting/);
  await s.click('Runs on Studio');

  const r = await sheet(t, LINKED, 'This Mac isn’t reachable through the relay yet.');
  await r.press('this-mac', 'Allow');
  await r.answer('Allow');
  assert.ok(r.dialog());
  assert.match(r.row('this-mac').textContent, /isn’t reachable through the relay yet/);
});

test('the list is hidden with the flag off, with none listed, and from a home that does not say', async (t) => {
  for (const [on, linked] of [
    [false, LINKED],
    [true, []],
    [true, undefined],
  ] as const) {
    flag(t, on);
    const s = await sheet(t, linked);
    assert.equal(s.list(), null, JSON.stringify([on, linked]));
    await s.click('Runs on Studio');
  }
});

test('the view’s list is read as the home sent it: rows without an id are dropped, a name defaults to the id', async () => {
  const { parseView } = await import('../src/components/momo/home/parseView.ts');
  const v = parseView({
    home: {},
    linkedMachines: [{ machineId: 'm1', name: 'Mini', needsAllow: true }, { machineId: 'm2' }, { name: 'no id' }, 'junk'],
  })!;
  assert.deepEqual(v.linkedMachines, [
    { machineId: 'm1', name: 'Mini', needsAllow: true },
    { machineId: 'm2', name: 'm2', needsAllow: false },
  ]);
  assert.equal(parseView({ home: {} })!.linkedMachines, undefined);
});
