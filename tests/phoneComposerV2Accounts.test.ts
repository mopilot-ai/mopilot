// The rebuilt model sheet's logins and a machine's chat: logins are offered only where the Mac can set them, a refusal is said in its words, and a machine's chat takes its own agent from the machine.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot, click } from './support/phone/component-kit';
import { mockPhoneUi } from './support/phone/phoneUiMock';
import { ALL, MODELS, ROWS, mac, mount, switches, text } from './support/phone/composerSheetKit';

const v2Path = '../mobile/src/ui/composer/ChatModelSheetsV2';
const phone = mockPhoneUi('v2');
const { ChatModelSheetsV2, usageLine } = await import(v2Path);

after(() => phone.set('classic'));

const LOGINS = [
  { id: 'work', label: 'Work', loggedIn: true },
  { id: 'old', label: 'Old', loggedIn: false },
];

/** A Mac that lets the phone set a chat's login; `refuse` makes it say no. */
function withLogins(refuse?: string) {
  const st = { account: { id: 'work' as string | null, pinned: true, serving: 'Work' } };
  return mac({
    methods: [...ALL, 'chat.account'],
    over: (method, p) => {
      if (method === 'options.get')
        return {
          models: MODELS,
          model: 'm1',
          effort: 'low',
          harness: 'Claude Code',
          harnessId: 'claude',
          permission: { value: 'default', rows: ROWS },
          perChat: true,
          accounts: LOGINS,
          account: st.account,
        };
      if (method === 'chat.account') {
        if (refuse) throw new Error(refuse);
        st.account = { id: p.account, pinned: p.account !== null, serving: 'Home' };
        return { chatId: p.chatId, account: p.account };
      }
      return undefined;
    },
  });
}

test('an open chat’s logins are in the sheet where the Mac can set them: a pick goes to the Mac, Automatic names the login serving it', async () => {
  const m = withLogins();
  const v = await mount(m.runtime);
  await click('Model, M1 Low');
  assert.match(text(v.host), /Automatic.*Work.*Old.*Sign in on your Mac/);
  await click('Automatic');
  assert.deepEqual(
    m.calls.filter(([c]) => c === 'chat.account').map(([, p]) => (p as any).account),
    [null],
  );
  assert.match(text(v.host), /Automatic.*Home/);
});

test('a login the Mac refuses is said in its words, and no login rows where the Mac cannot set one', async () => {
  const v = await mount(withLogins('That login is busy.').runtime);
  await click('Model, M1 Low');
  await click('Automatic');
  assert.deepEqual(v.failures, ['That login is busy.']);
  const without = await mount(mac().runtime);
  await click('Model, M1 Low');
  assert.equal(without.host.querySelector('button[aria-label="Automatic"]'), null);
});

test('a machine chat: its own agent comes from the machine, a login with nothing serving is just Automatic, and the tightest usage window speaks', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const cleared: string[] = [];
  const controls = (current: string | null, serving: boolean) => ({
    harness: { id: 'codex', label: 'Codex' },
    harnesses: [
      { id: 'claude', label: 'Claude Code' },
      { id: 'codex', label: 'Codex' },
    ],
    switching: true,
    machine: { name: 'box', current },
    asRead: { agent: 'codex', held: true },
    methods: { agent: true, account: true, pick: null, permit: null },
    options: {
      models: [],
      permissions: [],
      model: null,
      effort: null,
      permission: null,
      accounts: [{ id: 'w', label: 'Work' }],
      perChat: true,
      ...(serving ? { account: { id: null, pinned: false, serving: 'Work' } } : {}),
    },
  });
  const show = (current: string | null, serving: boolean) =>
    act(async () =>
      root.render(
        createElement(ChatModelSheetsV2, {
          request: (async () => ({})) as any,
          chatId: 'c',
          controls: controls(current, serving) as any,
          reload: () => {},
          failed: () => {},
          clear: (m: string) => cleared.push(m),
          sheet: 'model',
          setSheet: () => {},
        }),
      ),
    );
  await show('claude', false);
  assert.ok(host.querySelector('button[aria-label="Stay on Claude Code"]'));
  assert.ok(host.querySelector('button[aria-label="Automatic"]'));
  await show(null, true);
  assert.equal(host.querySelector('button[aria-label^="Stay on"]'), null);
  assert.deepEqual(cleared, []);
  const window = (label: string, usedPercent: number) => ({ label, usedPercent, resetsAt: null });
  const account = (windows: unknown[]) => [{ harness: 'codex', label: 'Work', active: true, state: 'ok', windows }] as any;
  assert.match(usageLine(account([window('5 h', 10), window('Weekly', 80)]), 'codex'), /Weekly/);
  assert.match(usageLine(account([window('5 h', 90), window('Weekly', 20)]), 'codex'), /5 h/);
  await act(async () => root.unmount());
  host.remove();
});

test('an open chat on a machine, as the Mac sends it: a not-ready agent says the machine’s reason and moves nothing, a ready one moves the chat', async () => {
  const m = mac({
    over: (method) =>
      method === 'options.get'
        ? {
            models: [],
            harness: 'Claude Code',
            harnessId: 'claude',
            current: 'claude',
            switching: false,
            machine: {
              name: 'Build box',
              agents: [
                { id: 'claude', label: 'Claude Code', state: 'ready' },
                { id: 'codex', label: 'Codex', state: 'signin', reason: 'Sign in to Codex on Build box.' },
                { id: 'opencode', label: 'opencode', state: 'missing' },
                { id: 'agy', label: 'Antigravity', state: 'ready' },
              ],
            },
          }
        : undefined,
  });
  const v = await mount(m.runtime);
  await click('Model, Claude Code');
  await click('Codex, Sign in to Codex on Build box.');
  await click('opencode, Not ready on this machine');
  assert.deepEqual(v.failures, ['Sign in to Codex on Build box.', 'Not ready on this machine']);
  assert.deepEqual(switches(m), []);
  assert.deepEqual(
    v.closes.filter((x) => x === null),
    [],
    'the sheet stays open',
  );
  assert.equal(
    m.calls.some(([c]) => c === 'harnesses.list'),
    false,
    'the machine names its own agents',
  );
  await click('Antigravity');
  assert.deepEqual(switches(m), [['chat.switch', { chatId: 'c', harness: 'agy' }]]);
  assert.equal(v.closes.at(-1), null);
});
