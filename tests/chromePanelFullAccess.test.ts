// Full access in Chrome's side panel: one entry and one question (electron/chrome-extension/src/panelMenus.mjs), and a pick that shows at once and stays, whatever the chat runs in (electron/app/chromePanelPermission.cjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { el } from './support/side-panel-page.ts';

const require = createRequire(import.meta.url);
const { PanelMenus } = await import('../electron/chrome-extension/src/panelMenus.mjs');
const { createPanelOptions } = require('../electron/app/chromePanelOptions.cjs');
const card = require('../electron/remote/methods/card.cjs');

/** The app's menus for one chat on `family`, whose session is `state` and whose saved pick is Approve for me. */
function app(family: string, state: any = null, o: { onMachine?: boolean } = {}) {
  const record: any = { meta: { config: { permission: 'auto-review' } } };
  let prefs: any = { permission: 'auto-review' };
  const menus = createPanelOptions({
    live: {
      chats: {
        records: new Map([['chat', record]]),
        get: () => record,
        patchMeta: (_id: string, patch: any) => !!Object.assign(record.meta, patch),
      },
      controller: {
        state: { get: () => state, patch: (_id: string, patch: any) => Object.assign(state, patch) },
        ref: () => ({ key: 'native' }),
      },
      codex: { modelList: async () => ({ data: [] }) },
      patchPrefs: (patch: any) => (prefs = { ...prefs, ...patch }),
    },
    claude: { probeInfo: () => ({ models: [] }) },
    prefs: () => prefs,
    kindOf: () => family,
    labelOf: (k: string) => k,
    usable: async () => true,
    onMachine: () => o.onMachine === true,
  });
  return { menus, record };
}

/** The panel on `menus`, its requests as the extension sends them; `older` answers as a MoPilot from before this fix. */
function panel(menus: any, older = false, onError: (text: string) => void = (text) => assert.fail(text)) {
  const els: Record<string, any> = {};
  const picked: any[] = [];
  const asked: string[] = [];
  const m = new PanelMenus({
    document: { getElementById: (id: string) => (els[id] ??= el()), createElement: (tag: string) => el(tag) },
    request: async (method: string, params: any) => {
      asked.push(method);
      if (method === 'permit') {
        picked.push(params);
        const answer = await card['card.permit']({ ops: menus, policy: {} }, { kind: 'panel' }, params);
        return older ? { permitted: true } : answer;
      }
      if (method === 'choose') return menus.choose(params);
      const now = await menus.options(params);
      if (older) {
        delete now.menuOwner;
        for (const row of now.permission.rows) delete row.full;
      }
      return now;
    },
    onError,
    onHarness: () => assert.fail('no harness row is picked here'),
  });
  const menu = () => els['perm-menu'];
  const press = async (label: string, detail = 1) => {
    const all = (e: any): any[] => [e, ...e.children.flatMap(all)];
    const button = all(menu()).find((e) => e.tagName === 'BUTTON' && (e.children[0]?.textContent ?? e.textContent) === label);
    assert.ok(button, `no ${label} in the menu`);
    button.listeners.click({ detail });
    await new Promise((r) => setImmediate(r));
    return button;
  };
  /** The rows by name, with ✓ on the pick and the second line of the one that waits. */
  const rows = () =>
    menu()
      .children.filter((c: any) => c.tagName === 'BUTTON')
      .map((c: any) => {
        const line = c.children[1]?.textContent;
        return `${c.children[0].textContent}${c.attrs['aria-checked'] === 'true' ? ' ✓' : ''}${line === 'From the next turn' ? ` (${line})` : ''}`;
      });
  return {
    m,
    menu,
    press,
    rows,
    picked,
    asked,
    button: () => els.perm.textContent,
    tooltip: () => els.perm.title,
    focused: () => els.perm.focused,
  };
}

const QUESTION = 'Turn on Full access?Edits files, runs commands and acts on websites without asking.CancelTurn on';

test('Full access is asked about in the menu’s place: one question, and never a second Full access beside the first', async () => {
  const p = panel(app('codex').menus);
  await p.m.load({ chatId: 'chat' });
  p.m.toggle('perm-menu');
  assert.deepEqual(p.rows(), ['Read-only', 'Ask for approval', 'Approve for me ✓', 'Full access']);
  await p.press('Full access');
  assert.equal(p.menu().textContent, QUESTION);
  assert.equal(p.menu().hidden, false);
  assert.deepEqual(p.picked, []);
  assert.equal(p.button(), 'Approve for me');
  // a held Enter lands on the answer that changes nothing, and the second press of a double click on neither
  assert.equal(p.m.cancel.focused, 1);
  await p.press('Turn on', 2);
  await p.press('Cancel', 2);
  assert.equal(p.menu().textContent, QUESTION);
  await p.press('Cancel');
  assert.equal(p.menu().hidden, true);
  assert.equal(p.focused(), 1);
  assert.deepEqual(p.picked, []);
  p.m.toggle('perm-menu');
  assert.deepEqual(p.rows(), ['Read-only', 'Ask for approval', 'Approve for me ✓', 'Full access']);
  await p.press('Full access');
  await p.press('Turn on');
  assert.deepEqual(p.picked, [{ chatId: 'chat', value: 'full-access' }]);
  assert.equal(p.menu().hidden, true);
  assert.equal(p.button(), 'Full access');
  // it is on: the same row again asks nothing
  p.m.toggle('perm-menu');
  await p.press('Full access');
  assert.equal(p.picked.length, 2);
});

test('the question is over with the menu it was asked in', async () => {
  const p = panel(app('codex').menus);
  // before the menus are read there is nothing to pick
  await p.m.permit('full-access');
  await p.m.load({ chatId: 'chat' });
  await p.m.permit('not a row');
  for (const leave of [() => p.m.close(), () => p.m.load({ harness: 'codex' })]) {
    p.m.toggle('perm-menu');
    await p.press('Full access');
    const on = p.menu().children[0].children[2].children[1];
    await leave();
    on.listeners.click({ detail: 1 });
  }
  assert.deepEqual(p.picked, []);
});

const RUNNING = { turn: 'running' };
for (const [family, state, at] of [
  ['codex', { permission: 'auto-review', turn: 'idle' }, 'Full access'],
  ['codex', null, 'Full access'],
  ['codex', { permission: 'auto-review', ...RUNNING }, 'Full access · next'],
  ['codex', { permission: 'auto-review', turn: 'awaitingUser' }, 'Full access · next'],
  // the message is on its way to a turn, which reads the pick
  ['codex', { permission: 'auto-review', ...RUNNING, activeTurn: { id: 'pending-m1' } }, 'Full access'],
  ['codex', { permission: 'auto-review', turn: 'idle', runningElsewhere: true }, 'Full access · next'],
  ['claude', { permission: 'auto', turn: 'idle' }, 'Full access · next'],
  ['claude', { permission: null }, 'Full access'],
] as const)
  test(`${family}, ${JSON.stringify(state)}: a pick shows as "${at}" at once, and still after the menus are read again`, async () => {
    const { menus } = app(family, state);
    const p = panel(menus);
    await p.m.load({ chatId: 'chat' });
    const before = menus.owner('chat');
    p.m.toggle('perm-menu');
    await p.press('Full access');
    await p.press('Turn on');
    assert.equal(p.button(), at);
    assert.notEqual(menus.owner('chat'), before, 'an open panel hears that its menus changed');
    await p.m.load({ chatId: 'chat' });
    assert.equal(p.button(), at);
    p.m.toggle('perm-menu');
    const waits = at.endsWith('next');
    assert.equal(p.tooltip(), waits ? 'Full access from the next turn' : '');
    assert.deepEqual(p.rows(), ['Read-only', 'Ask for approval', 'Approve for me', `Full access ✓${waits ? ' (From the next turn)' : ''}`]);
    // a client that knows no `next` (a phone, an older extension) goes on showing the mode that runs
    assert.equal((await menus.options({ chatId: 'chat' })).permission.value, waits ? 'auto-review' : 'full-access');
  });

test('a pick that waited is shown as it is once the harness takes it, and another pick takes its place', async () => {
  const state: any = { permission: 'auto-review', ...RUNNING };
  const { menus } = app('codex', state);
  const p = panel(menus);
  await p.m.load({ chatId: 'chat' });
  await p.m.permit('read-only');
  assert.equal(p.button(), 'Read-only · next');
  await p.m.permit('auto-review');
  assert.equal(p.button(), 'Approve for me', 'back on what runs, nothing waits');
  await p.m.permit('read-only');
  const waiting = menus.owner('chat');
  state.turn = 'idle';
  assert.notEqual(menus.owner('chat'), waiting);
  await p.m.load({ chatId: 'chat' });
  assert.equal(p.button(), 'Read-only');
});

test('a Plan and a chat on a machine keep what their session says', async () => {
  // Plan is on, or saved for later by a linked session: the menu has no row for a Plan to come
  const plan = panel(app('codex', { permission: 'auto-review', plan: true, turn: 'idle' }).menus);
  await plan.m.load({ chatId: 'chat' });
  assert.equal(plan.button(), 'Plan mode');
  const linked = app('codex', { permission: 'default', turn: 'idle' });
  linked.record.meta.config.permission = 'plan';
  const { permission } = await linked.menus.options({ chatId: 'chat' });
  assert.equal(permission.value, 'default');
  assert.equal('next' in permission, false);
  // a machine's chat keeps its pick beside the machine, and its Host says what it runs in: this Mac's default is not it
  const machine = panel(app('codex', { permission: 'read-only', turn: 'idle' }, { onMachine: true }).menus);
  await machine.m.load({ chatId: 'chat' });
  assert.equal(machine.button(), 'Read-only');
});

test('with an older MoPilot the pick shows at once as before, and Full access asks', async () => {
  const p = panel(app('claude', { permission: 'auto', turn: 'idle' }).menus, true);
  await p.m.load({ chatId: 'chat' });
  p.m.toggle('perm-menu');
  await p.press('Full access');
  await p.press('Turn on');
  assert.equal(p.button(), 'Full access');
  // its menus would answer with the old mode and nothing of the pick
  assert.deepEqual(p.asked, ['options', 'permit']);
});

test('a basic agent’s Full access asks the same question, and is picked by its own mode id', async () => {
  const options = [
    { value: 'ask', name: 'Ask' },
    { value: 'wild', name: 'Wild' },
    { value: 'yolo', name: 'YOLO' },
  ];
  const catalog = { configOptions: [{ id: 'mode', category: 'mode', type: 'select', currentValue: 'ask', options }] };
  let prefs: any = {};
  const menus = createPanelOptions({
    live: {
      // one mode stands for the app's Full access; the other keeps its own name, and its agent says that it asks nothing
      acpAdmission: {
        list: () => [
          { id: 'agent', catalog, permissionModes: { ask: 'default', wild: 'full-access' }, anchors: { ask: 'ask', yolo: 'full' } },
        ],
      },
      patchPrefs: (patch: any) => (prefs = { ...prefs, ...patch }),
    },
    prefs: () => prefs,
    kindOf: () => 'acp:agent',
    labelOf: () => 'Agent',
  });
  const p = panel(menus);
  await p.m.load({ harness: 'acp:agent' });
  p.m.toggle('perm-menu');
  await p.press('Full access');
  assert.equal(p.menu().textContent, QUESTION);
  await p.press('Turn on');
  assert.deepEqual(p.picked, [{ harness: 'acp:agent', value: 'wild' }]);
  assert.equal(p.button(), 'Full access');
  p.m.toggle('perm-menu');
  await p.press('YOLO');
  assert.match(p.menu().textContent, /^Turn on YOLO\?Edits files/);
  await p.press('Turn on');
  assert.equal(p.button(), 'YOLO');
  p.m.toggle('perm-menu');
  await p.press('Ask for approval');
  assert.deepEqual(
    p.picked.map((x) => x.value),
    ['wild', 'yolo', 'ask'],
  );
});

test('a pick never closes the menu opened after it: the panel knows its menus’ new owner, and reads them again only for another change', async () => {
  const state: any = { permission: 'auto-review', ...RUNNING };
  const { menus } = app('codex', state);
  const p = panel(menus);
  const read = () => p.m.observe('chat', { harness: 'Codex', menuOwner: menus.owner('chat') });
  await p.m.load({ chatId: 'chat' });
  await read();
  p.asked.length = 0;
  await p.m.permit('read-only');
  assert.deepEqual(p.asked, ['permit', 'options'], 'the menus are read again with the pick, not with the chat’s next read');
  p.m.toggle('perm-menu');
  await p.press('Full access');
  // the running turn's next step makes the panel read the chat again
  assert.equal(read(), undefined);
  assert.equal(p.menu().textContent, QUESTION);
  assert.equal(p.menu().hidden, false);
  // the turn has ended: what the menu says is no longer so
  state.turn = 'idle';
  await read();
  assert.equal(p.menu().hidden, true);
  assert.equal(p.button(), 'Read-only');
});

test('a pick out of Plan takes the Plan row with it, and shows what else has changed meanwhile', async () => {
  const state: any = { plan: true, permission: 'plan', turn: 'idle' };
  const { menus, record } = app('codex', state);
  const p = panel(menus);
  await p.m.load({ chatId: 'chat' });
  p.m.toggle('perm-menu');
  assert.deepEqual(p.rows(), ['Plan mode ✓', 'Read-only', 'Ask for approval', 'Approve for me', 'Full access']);
  assert.equal(p.m.now!.effort, null);
  record.meta.config.effort = 'high'; // in the Mac app, since the panel read its menus
  await p.press('Read-only');
  p.m.toggle('perm-menu');
  assert.deepEqual(p.rows(), ['Read-only ✓', 'Ask for approval', 'Approve for me', 'Full access']);
  assert.equal(p.button(), 'Read-only');
  assert.equal(p.m.now!.effort, 'high');
});

/** The panel's requests, each answered only when the test lets the oldest one go; `fail` refuses the ones it names. */
function held(p: ReturnType<typeof panel>, fail: (method: string, params: any) => boolean = () => false) {
  const { request } = p.m.o;
  const waiting: (() => void)[] = [];
  p.m.o.request = async (method: string, params: any) => {
    const answer = fail(method, params) ? null : await request(method, params);
    await new Promise<void>((go) => waiting.push(go));
    if (!answer) throw new Error('disk full');
    return answer;
  };
  const settle = () => new Promise((r) => setImmediate(r));
  return {
    settle,
    next: async () => {
      waiting.shift()!();
      await settle();
    },
  };
}

test('of two picks in a row the last is shown, also when the menus read for the first come while the second is saved', async () => {
  const said: string[] = [];
  const p = panel(app('codex', { permission: 'auto-review', turn: 'idle' }).menus, false, (text) => said.push(text));
  await p.m.load({ chatId: 'chat' });
  const h = held(p, (method, params) => params.value === 'read-only' && p.picked.length === 2);
  const picks = [p.m.permit('read-only')];
  await h.settle();
  await h.next(); // saved: its menus are asked for
  picks.push(p.m.permit('default'));
  await h.settle();
  await h.next(); // the first pick's menus
  assert.equal(p.button(), 'Read-only');
  await h.next(); // the second is saved
  // and a third, refused while the second's menus are read
  picks.push(p.m.permit('read-only'));
  await h.settle();
  await h.next(); // the second pick's menus
  await h.next();
  await Promise.all(picks);
  assert.deepEqual(said, ['disk full']);
  assert.equal(p.button(), 'Ask for approval');
});

test('a question that is up is not drawn again when the menus of the pick before it come', async () => {
  const p = panel(app('codex', { permission: 'auto-review', turn: 'idle' }).menus);
  await p.m.load({ chatId: 'chat' });
  const h = held(p);
  const pick = p.m.permit('read-only');
  await h.settle();
  await h.next();
  p.m.toggle('perm-menu');
  await p.press('Full access');
  const { cancel } = p.m;
  assert.equal(cancel.focused, 1);
  await h.next();
  await pick;
  assert.equal(p.m.cancel, cancel);
  assert.equal(p.menu().textContent, QUESTION);
  await p.press('Cancel');
  p.m.toggle('perm-menu');
  assert.deepEqual(p.rows(), ['Read-only ✓', 'Ask for approval', 'Approve for me', 'Full access']);
});

test('a model picked for an open chat: its menus are read again with it, and an older MoPilot’s are not', async () => {
  for (const older of [false, true]) {
    const { menus } = app('claude', { permission: 'auto-review', turn: 'idle' });
    const models = [{ id: 'opus', label: 'Opus', efforts: [], defaultEffort: null, more: false }];
    const options = async (params: any) => ({ ...(await menus.options(params)), models });
    const p = panel({ ...menus, options, choose: async () => {} }, older);
    await p.m.load({ chatId: 'chat' });
    p.asked.length = 0;
    await p.m.choose('opus');
    assert.deepEqual(p.asked, older ? ['choose'] : ['choose', 'options']);
  }
});

test('menus whose owner cannot be read are read all the same', async () => {
  const { menus } = app('codex', { permission: 'auto-review', turn: 'idle' });
  menus.owner = () => {
    throw new Error('no session');
  };
  const now = await menus.options({ chatId: 'chat' });
  assert.equal(now.permission.value, 'auto-review');
  assert.equal('menuOwner' in now, false);
});
