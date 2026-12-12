// The rebuilt model pill and sheet (plan R6): models, effort and permissions as one sheet, "Switch to…" with only the agents the Mac reports, the usage line, accounts, one pick at a time, and what an older Mac or a failing read leaves out.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot, flush, click } from './support/phone/component-kit';
import { deferred } from './support/async-scenarios';
import { mockPhoneUi } from './support/phone/phoneUiMock';
import { mac, mount, text, labels, sets, switches } from './support/phone/composerSheetKit';

const v2Path = '../mobile/src/ui/composer/ChatModelSheetsV2';
const viewPath = '../mobile/src/ui/composer/ModelSheet';
const phone = mockPhoneUi();
const { ChatModelPillV2, effortAfterPick, targetsOf, usageLine } = await import(v2Path);
const { ModelSheet, ModelPill } = await import(viewPath);

phone.set('v2');
after(() => phone.set('classic'));

test('the pill names the model and its effort and opens one sheet with models, effort, permissions and the agents to switch to', async () => {
  const m = mac();
  const v = await mount(m.runtime);
  assert.ok(v.host.querySelector('button[aria-label="Model, M1 Low"]'));
  assert.equal(text(v.host).includes('Select model'), false, 'closed until the pill is tapped');
  await click('Model, M1 Low');
  assert.match(text(v.host), /Select model/);
  const shown = labels(v.host);
  assert.deepEqual(
    shown.slice(shown.indexOf('M1')),
    ['M1', 'M2', 'M3', 'More models', 'Effort, Recommended, Low', 'Effort, High', 'Ask', 'Auto', 'Codex', 'Gemini'],
    'never full access; Claude Code is where the chat is',
  );
  assert.match(text(v.host), /The newest/);
  assert.match(text(v.host), /Switch to…/);
  await click('Dismiss');
  assert.equal(text(v.host).includes('Select model'), false);
  assert.deepEqual(v.closes, [null]);
});

test('picks go to the Mac one at a time: a model keeps its effort or takes its default, effort and permission change only themselves', async () => {
  const m = mac();
  const v = await mount(m.runtime);
  await click('Model, M1 Low');
  await click('M3');
  assert.deepEqual(sets(m).at(-1), ['options.set', { chatId: 'c', model: 'm3', effort: 'low' }]);
  assert.match(text(v.host), /Select model/, 'the sheet stays open for the next choice');
  assert.equal(m.calls.filter(([c]) => c === 'options.get').length, 2, 'the Mac’s answer is read back');
  await click('Model, M3 Low');
  await click('M2');
  assert.deepEqual(sets(m).at(-1), ['options.set', { chatId: 'c', model: 'm2', effort: 'medium' }]);
  await click('Model, M2 Medium');
  await click('M1');
  await click('Effort, High');
  assert.deepEqual(sets(m).at(-1), ['options.set', { chatId: 'c', model: 'm1', effort: 'high' }]);
  await click('Auto');
  assert.deepEqual(sets(m).at(-1), ['options.set', { chatId: 'c', value: 'auto-review' }]);
  assert.equal(sets(m).length, 5);
});

test('More models opens the older versions and a pick from there is made the same way', async () => {
  const m = mac();
  const v = await mount(m.runtime);
  await click('Model, M1 Low');
  assert.equal(v.host.querySelector('button[aria-label="Old M"]'), null);
  await click('More models');
  await click('Old M');
  assert.deepEqual(sets(m).at(-1), ['options.set', { chatId: 'c', model: 'm0', effort: 'low' }]);
  await click('More models');
  assert.equal(v.host.querySelector('button[aria-label="Old M"]'), null, 'folds again');
});

test('a refused pick says why; a second tap while one saves changes nothing', async () => {
  const refused = mac({
    over: (method) => (method === 'options.set' ? Promise.reject(new Error('Allow this from your Mac.')) : undefined),
  });
  const v = await mount(refused.runtime);
  await click('Model, M1 Low');
  await click('M2');
  await flush();
  assert.deepEqual(v.failures, ['Allow this from your Mac.']);
  assert.ok(v.host.querySelector('button[aria-label="Model, M1 Low"]'), 'nothing changed on the Mac');

  const saving = deferred<unknown>();
  const slow = mac({ over: (method) => (method === 'options.set' ? saving.promise : undefined) });
  await mount(slow.runtime);
  await click('Model, M1 Low');
  await click('M2');
  await click('M3');
  assert.equal(sets(slow).length, 1);
  await act(async () => saving.resolve({ chosen: true }));
  await flush();
});

test('a refused pick’s line is taken back by the next pick that works, and by the sheet closing', async () => {
  const refused = mac({
    over: (method, p) => (method === 'options.set' && p.model === 'm2' ? Promise.reject(new Error('Not on this Mac.')) : undefined),
  });
  const cleared: string[] = [];
  const v = await mount(refused.runtime, { extra: { clear: (m: string) => cleared.push(m) } });
  await click('Model, M1 Low');
  await click('M2');
  await flush();
  assert.deepEqual(cleared, [], 'the line stays while the sheet is as it was');
  await click('High');
  await flush();
  assert.deepEqual(cleared, ['Not on this Mac.']);
  await click('M2');
  await flush();
  await click('Codex');
  await flush();
  assert.deepEqual(v.closes.at(-1), null);
  assert.deepEqual(cleared, ['Not on this Mac.', 'Not on this Mac.']);
});

test('Switch to… moves the chat with its next message, says so, and Stay on calls it off', async () => {
  const m = mac();
  const v = await mount(m.runtime);
  await click('Model, M1 Low');
  const codex = v.host.querySelector('button[aria-label="Codex"]') as HTMLButtonElement;
  assert.ok(codex);
  act(() => {
    codex.click();
    codex.click();
  });
  await flush();
  assert.deepEqual(switches(m), [['chat.switch', { chatId: 'c', harness: 'codex' }]]);
  assert.equal(text(v.host).includes('Select model'), false, 'the sheet closes after a switch');
  await click('Model, Codex Next message');
  assert.match(text(v.host), /This chat moves to Codex with your next message\./);
  assert.equal(v.host.querySelector('button[aria-label="Codex"]') !== null, false, 'the agent it is moving to is not offered again');
  await click('Stay on Claude Code');
  assert.deepEqual(switches(m).at(-1), ['chat.switch', { chatId: 'c', harness: 'claude' }]);
});

test('Stay on names an agent the list lacks by its id, and is not offered when the chat’s own agent is unknown', async () => {
  const named = mac({ state: { harnessId: 'codex', switching: true } });
  const v = await mount(named.runtime, { ownHarness: 'acp:gemini-cli' });
  await click('Model, Codex Next message');
  assert.ok(v.host.querySelector('button[aria-label^="Stay on "]'));
  const known = await mount(mac({ state: { harnessId: 'codex', switching: true } }).runtime, { ownHarness: 'acp:x' });
  await click('Model, Codex Next message');
  assert.ok(known.host.querySelector('button[aria-label="Stay on Gemini"]'));
  const bare = await mount(mac({ state: { harnessId: 'codex', switching: true } }).runtime, { ownHarness: 'acp:' });
  await click('Model, Codex Next message');
  assert.ok(bare.host.querySelector('button[aria-label="Stay on acp:"]'), 'an id with no name reads as it is');
  const unknown = await mount(mac({ state: { harnessId: 'acp:x', switching: true } }).runtime, { ownHarness: '' });
  await click('Model, Codex Next message');
  assert.match(text(unknown.host), /moves to Codex/);
  assert.equal(unknown.host.querySelector('button[aria-label^="Stay on"]'), null);
});

test('only the agents the Mac reports can be switched to: its states decide, an older Mac’s plain list is the fallback', async () => {
  const m = mac();
  const states = [
    { id: 'claude', label: 'Claude Code', kind: 'builtin', state: 'ready', reason: null, canSwitch: true, switchReason: null },
    { id: 'codex', label: 'Codex', kind: 'builtin', state: 'signin', reason: 'Sign in', canSwitch: false, switchReason: 'Not signed in' },
    { id: 'acp:x', label: 'Gemini CLI', kind: 'acp', state: 'ready', reason: null, canSwitch: true, switchReason: null },
  ];
  const v = await mount(m.runtime, { extra: { harnessStates: states } });
  await click('Model, M1 Low');
  const shown = labels(v.host);
  assert.deepEqual(shown.slice(shown.indexOf('Gemini CLI')), ['Gemini CLI'], 'the Mac’s own name, and nothing it will not take');
  assert.equal(shown.includes('Codex'), false);
  const empty = await mount(mac().runtime, { extra: { harnessStates: [{ ...states[1] }] } });
  await click('Model, M1 Low');
  assert.equal(text(empty.host).includes('Switch to…'), false, 'no section when no agent can be switched to');
  const older = await mount(mac().runtime, { extra: { harnessStates: null } });
  await click('Model, M1 Low');
  assert.ok(older.host.querySelector('button[aria-label="Codex"]'));
  // targetsOf on its own
  assert.deepEqual(
    targetsOf(
      [
        { id: 'a', label: 'A' },
        { id: 'c', label: 'C' },
      ],
      undefined,
      'c',
    ),
    [{ id: 'a', label: 'A' }],
  );
});

test('what an older Mac cannot set is left out; a Mac without the agent switch has no Switch to…; a failing read shows nothing', async () => {
  const old = mac({ methods: ['options.get'] });
  const v = await mount(old.runtime);
  await click('Model, M1 Low');
  assert.equal(text(v.host).includes('Switch to…'), false);
  assert.deepEqual(labels(v.host).slice(1), ['Dismiss', 'Close'], 'no models, efforts or permissions to offer');
  const unnamed = mac({ state: { harnessId: undefined } });
  const w = await mount(unnamed.runtime);
  await click('Model, M1 Low');
  assert.match(text(w.host), /Select model/);
  assert.equal(text(w.host).includes('Switch to…'), false);
  const noModel = await mount(mac({ state: { model: null } }).runtime);
  assert.equal(noModel.host.querySelector('button[aria-label^="Model"]'), null, 'a Mac that names no model shows no pill');
  const failing = await mount(
    mac({ over: (method) => (method === 'options.get' ? Promise.reject(new Error('Not now')) : undefined) }).runtime,
  );
  assert.equal(failing.host.querySelector('button'), null, 'no pill, no sheet');
  const empty = await mount(mac({ methods: ['chats.pin'] }).runtime);
  assert.equal(empty.host.querySelector('button'), null, 'a Mac with no way to list the controls shows nothing');
});

test('the usage line shows what the Mac reported for the chat’s agent, honestly', async () => {
  const win = (over: object = {}) => ({
    label: '5-hour',
    usedPercent: 20,
    resetsAt: null,
    resetsText: null,
    at: 1_000,
    stale: false,
    ...over,
  });
  const account = (over: object = {}) => ({
    harness: 'claude',
    account: 'a',
    label: 'Claude Code',
    active: true,
    state: 'available',
    windows: [win()],
    ...over,
  });
  const now = 1_000;
  assert.equal(usageLine(null, 'claude', now), null);
  assert.equal(usageLine(undefined, 'claude', now), null);
  assert.equal(usageLine([account({ harness: 'codex' })], 'claude', now), null, 'another agent’s usage is not this chat’s');
  assert.equal(usageLine([account()], 'claude', now), 'Claude Code: 5-hour, 80% left');
  assert.equal(
    usageLine(
      [account({ windows: [win(), win({ label: 'Weekly', usedPercent: 90 }), win({ label: 'Other', usedPercent: 50 })] })],
      'claude',
      now,
    ),
    'Claude Code: Weekly, 10% left',
    'the window nearest its limit',
  );
  assert.equal(
    usageLine([account({ active: false, label: 'Other' }), account({ label: 'Work' })], 'claude', now),
    'Work: 5-hour, 80% left',
    'the active login',
  );
  assert.equal(usageLine([account({ active: false, label: 'Idle' })], 'claude', now), 'Idle: 5-hour, 80% left');
  assert.equal(usageLine([account({ windows: [win({ stale: true })] })], 'claude', now), 'Claude Code: 5-hour, 80% left · Last known');
  assert.equal(usageLine([account({ state: 'signin', windows: [] })], 'claude', now), 'Sign in on your Mac to see usage.');
  assert.equal(usageLine([account({ state: 'unsupported', windows: [] })], 'claude', now), 'This agent does not report usage.');
  assert.equal(usageLine([account({ state: 'unavailable', windows: [] })], 'claude', now), 'Usage is not available right now.');
  assert.equal(usageLine([account({ windows: [] })], 'claude', now), 'Usage is not available right now.');
  const m = mac();
  const v = await mount(m.runtime, { extra: { usage: [account()] } });
  await click('Model, M1 Low');
  assert.match(text(v.host), /Claude Code: 5-hour, \d+% left/);
  const quiet = await mount(mac().runtime);
  await click('Model, M1 Low');
  assert.doesNotMatch(text(quiet.host), /% left/);
});

test('an effort the new model does not list is replaced by that model’s own default', () => {
  const model = { id: 'a', label: 'A', efforts: [{ id: 'x', label: 'X' }], defaultEffort: 'x' };
  assert.equal(effortAfterPick(model, 'x'), 'x');
  assert.equal(effortAfterPick(model, 'high'), 'x');
  assert.equal(effortAfterPick({ ...model, defaultEffort: null }, 'high'), null);
  assert.equal(effortAfterPick(undefined, 'high'), null);
});

test('the sheet draws accounts for a chat that can change them: Default first, signed-out logins named but not pickable', async () => {
  const picks: unknown[] = [];
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const props = (over: object = {}) => ({
    open: true,
    onClose: () => {},
    models: [],
    model: null,
    effort: null,
    permissions: [],
    permission: null,
    targets: [],
    onPickModel: () => {},
    onPickEffort: () => {},
    onPickPermission: () => {},
    onSwitch: () => {},
    ...over,
  });
  await act(async () =>
    root.render(
      createElement(
        ModelSheet,
        props({
          accounts: {
            list: [
              { id: 'a1', label: 'Work' },
              { id: 'a2', label: 'Old', signedOut: true },
            ],
            value: 'a1',
            pick: (id: string | null) => picks.push(id),
          },
        }),
      ),
    ),
  );
  await flush();
  assert.deepEqual(labels(host).slice(2), ['Automatic', 'Work', 'Old, Sign in on your Mac']);
  assert.match(host.textContent!, /Sign in on your Mac/);
  const row = (label: string) => host.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement;
  assert.equal(row('Work').getAttribute('aria-selected'), 'true');
  assert.equal(row('Old, Sign in on your Mac').disabled, true);
  await act(async () => row('Automatic').click());
  await act(async () => row('Work').click());
  assert.deepEqual(picks, [null, 'a1']);
  await act(async () => root.render(createElement(ModelSheet, props({ accounts: { list: [], value: null, pick: () => {} } }))));
  assert.equal(row('Automatic').getAttribute('aria-selected'), 'true', 'the default login when none is named');
  await act(async () => root.unmount());
  host.remove();
});

test('a permission the phone may not pick is shown with its reason and cannot be tapped', async () => {
  const picks: string[] = [];
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () =>
    root.render(
      createElement(ModelSheet, {
        open: true,
        onClose: () => {},
        models: [],
        model: null,
        effort: null,
        permissions: [
          { id: 'default', label: 'Ask', detail: 'Ask first' },
          { id: 'full-access', label: 'Full access', detail: 'No prompts', disabled: 'Only your Mac can turn this on.' },
        ],
        permission: 'default',
        targets: [],
        onPickModel: () => {},
        onPickEffort: () => {},
        onPickPermission: (id: string) => picks.push(id),
        onSwitch: () => {},
      }),
    ),
  );
  await flush();
  assert.match(host.textContent!, /Only your Mac can turn this on\./);
  const full = host.querySelector('button[aria-label="Full access, Only your Mac can turn this on."]') as HTMLButtonElement;
  assert.equal(full.disabled, true);
  await act(async () => (host.querySelector('button[aria-label="Ask"]') as HTMLElement).click());
  assert.deepEqual(picks, ['default']);
  await act(async () => root.unmount());
  host.remove();
});

test('the pill alone: a model, with or without an effort', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(createElement(ModelPill, { model: 'Opus', onPress: () => {} })));
  assert.ok(host.querySelector('button[aria-label="Model, Opus"]'));
  // no pill until the Mac names a model
  await act(async () => root.render(createElement(ChatModelPillV2, { words: null, open: () => {} })));
  assert.equal(host.querySelector('button'), null);
  await act(async () => root.unmount());
  host.remove();
});

test('classic mode keeps today’s pill and its Select model sheet with the Agent row', async () => {
  phone.set('classic');
  try {
    const v = await mount(mac().runtime);
    await click('Model, M1 Low');
    assert.ok(v.host.querySelector('button[aria-label="Agent, Claude Code"]'));
    assert.equal(text(v.host).includes('Switch to…'), false);
  } finally {
    phone.set('v2');
  }
});
