// The permission menu of an ACP agent's chat on a machine: the rows the agent's own modes map onto, the pick kept with the chat (or with the draft's machine), never this Mac's defaults.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { $, $$, click, mount, setRect } from './support/composer-kit.ts';
import { mockSource } from './support/stubs.ts';
let state: any = {};
let told: any = null;
const changes: any[] = [];
mockSource('src/store/core.ts', {
  useStore: (f: any) => f(state),
  set: (p: any) => Object.assign(state, typeof p === 'function' ? p(state) : p),
});
mockSource('src/store/projects.ts', {
  setChatConfig: (id: string, p: any) => {
    changes.push([id, p]);
    state.chatConfig[id] = { ...state.chatConfig[id], ...p };
  },
});
mockSource('src/session/harness/acp.ts', { basicLabel: (id: string) => id });
mockSource('src/store/session/useSession.ts', { useSessionField: (_: any, f: any) => f({ permission: told }) });
const { createElement: h, act } = await import('react');
const { HostAcpPermissionPicker } = await import('../src/components/composer/HostAcpPermissionPicker.tsx');
const { hostAcpPermission, hostAcpPermissionRows } = await import('../src/lib/hostAcpPermission.ts');

const OPENCODE = { plan: 'read-only', 'mopilot-ask': 'default', 'mopilot-full': 'full-access' };
const rows = hostAcpPermissionRows(OPENCODE);
const picker = (threadId: string | null, over: object = {}) =>
  h(HostAcpPermissionPicker, { threadId, basic: 'opencode', hostId: 'box', rows, ...over });
const open = () => click($('[aria-label="Change permissions"]'));
function reset() {
  state = { newChatHost: { id: 'box', name: 'Box', path: '/there' }, chatConfig: {}, prefs: { permission: 'full-access' } };
  told = null;
  changes.length = 0;
}

test("the rows are the agent's own: one per permission row a mode of its maps onto, in the menu's order, named with the mode", () => {
  assert.deepEqual(
    rows.map((r: any) => [r.id, r.native, r.label]),
    [
      ['read-only', 'plan', 'Read-only'],
      ['default', 'mopilot-ask', 'Ask for approval'],
      ['full-access', 'mopilot-full', 'Full access'],
    ],
  );
  assert.match(rows[2].detail, /^mopilot-full · /);
  // an agent that maps nothing has no rows: it keeps the locked chip
  assert.deepEqual(hostAcpPermissionRows(undefined), []);
  assert.deepEqual(hostAcpPermissionRows({}), []);
});

test('the row shown is the pick for this machine and agent, else what the Host said, else Ask for approval', () => {
  const pick = (value: string, hostId = 'box', harness = 'opencode') => ({ hostId, harness, value });
  assert.equal(hostAcpPermission(pick('full-access'), 'read-only', 'box', 'opencode', rows), 'full-access');
  // a pick for another machine or another agent, and one that is no row of this agent's, are not this chat's
  assert.equal(hostAcpPermission(pick('full-access', 'other'), 'read-only', 'box', 'opencode', rows), 'read-only');
  assert.equal(hostAcpPermission(pick('full-access', 'box', 'claude'), null, 'box', 'opencode', rows), 'default');
  assert.equal(hostAcpPermission(pick('auto-review'), 'full-access', 'box', 'opencode', rows), 'full-access');
  // what the Host said counts only when it is one of the rows
  assert.equal(hostAcpPermission(null, 'auto-review', 'box', 'opencode', rows), 'default');
  assert.equal(hostAcpPermission(undefined, 'plan', 'box', 'opencode', rows), 'default');
});

test('a chat starts on Ask for approval, and a pick changes only that chat', async () => {
  reset();
  const m = await mount(picker('c'));
  try {
    assert.match(m.host.textContent!, /Ask for approval/, "not this Mac's default: the mode MoPilot starts these agents in");
    await open();
    assert.equal($$('[role=menuitemradio]').length, 3);
    assert.match($('.perm-menu-head')!.textContent!, /What opencode can do/);
    assert.match($('.perm-mode-note')!.textContent!, /Applies from the next message/);
    assert.ok($('.perm-item.default[aria-checked="true"]'));
    await click($$('[role=menuitemradio]')[2]);
    assert.deepEqual(changes, [['c', { hostPermission: { hostId: 'box', harness: 'opencode', value: 'full-access' } }]]);
    assert.equal(state.prefs.permission, 'full-access');
    assert.equal(state.newChatHost.permission, undefined, 'the draft is another chat');
    await m.render(picker('c'));
    assert.ok(m.host.querySelector('.perm-btn.full-access'));
    // the row the Host says the chat is in shows where this window holds no pick
    state.chatConfig = {};
    told = 'read-only';
    await m.render(picker('c'));
    assert.match(m.host.textContent!, /Read-only/);
  } finally {
    await m.unmount();
  }
});

test('a new chat keeps its pick with the machine picked for it, and says it starts in that mode', async () => {
  reset();
  const m = await mount(picker(null));
  try {
    assert.match(m.host.textContent!, /Ask for approval/);
    await open();
    assert.match($('.perm-mode-note')!.textContent!, /The chat starts in this mode/);
    await click($$('[role=menuitemradio]')[0]);
    assert.deepEqual(state.newChatHost.permission, { hostId: 'box', harness: 'opencode', value: 'read-only' });
    assert.deepEqual(changes, []);
    await m.render(picker(null));
    assert.match(m.host.textContent!, /Read-only/);
    // the draft moved to another machine while the menu was open: that machine gets no pick, and this one shows none
    await open();
    state.newChatHost = { id: 'other' };
    await click($$('[role=menuitemradio]')[2]);
    assert.equal(state.newChatHost.permission, undefined);
    await m.render(picker(null));
    assert.match(m.host.textContent!, /Ask for approval/);
    state.newChatHost = null;
    await m.render(picker(null));
    assert.match(m.host.textContent!, /Ask for approval/);
  } finally {
    await m.unmount();
  }
});

test('an agent with no mode for Ask for approval shows the first row it has', async () => {
  reset();
  const some = hostAcpPermissionRows({ plan: 'read-only', yolo: 'full-access' });
  const m = await mount(picker('c', { rows: some }));
  try {
    assert.ok(m.host.querySelector('.perm-btn.read-only'));
    await open();
    assert.equal($$('[role=menuitemradio]').length, 2);
  } finally {
    await m.unmount();
  }
});

test('the permission shortcut opens only its own composer, and the menu narrows inside a narrow chat column', async () => {
  reset();
  const m = await mount(picker('c'));
  try {
    m.host.setAttribute('data-composer-chat', 'c');
    m.host.setAttribute('data-composer-main', 'true');
    const other = document.createElement('div');
    document.body.append(other);
    await act(async () => other.dispatchEvent(new Event('open-permission-picker', { bubbles: true })));
    await m.render(picker('c'));
    assert.equal($$('[role=menuitemradio]').length, 0, 'a command from another composer is ignored');
    other.remove();
    m.host.className = 'thread-composer-area';
    setRect(m.host, { left: 0, width: 486, height: 400 });
    setRect($('[aria-label="Change permissions"]'), { left: 56, top: 300, width: 90, height: 28 });
    await act(async () => window.dispatchEvent(new Event('open-permission-picker')));
    await m.render(picker('c'));
    assert.equal($$('[role=menuitemradio]').length, 3);
    assert.equal($('.perm-menu').getAttribute('data-narrow'), 'true');
  } finally {
    await m.unmount();
  }
});
