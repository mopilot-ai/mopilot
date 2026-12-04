// An ACP chat on a machine offers only the permission anchors its Host advertises, and keeps the choice on that chat/draft.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { $, $$, click, mount } from './support/composer-kit.ts';
import { mockSource } from './support/stubs.ts';
import { installNativeStub } from './support/ports/native.ts';
let state: any = {};
let told: any = null;
const changes: any[] = [];
mockSource('src/store/core.ts', {
  useStore: (f: any) => f(state),
  get: () => state,
  toast: () => {},
  set: (p: any) => Object.assign(state, typeof p === 'function' ? p(state) : p),
});
mockSource('src/store/projects.ts', {
  setChatConfig: (id: string, p: any) => {
    changes.push([id, p]);
    state.chatConfig[id] = { ...state.chatConfig[id], ...p };
  },
});
installNativeStub({ host: {} });
mockSource('src/lib/hostMachines.ts', { useHostMachines: () => ({ machines: [] }) });
mockSource('src/session/open.ts', { openFile: () => {}, openMessagePath: () => {}, openLink: () => {} });
mockSource('src/store/session/useSession.ts', { useSessionField: (_: any, f: any) => f({ permission: told }) });
const { createElement: h, act } = await import('react');
const { HostAcpPermissionPicker } = await import('../src/components/composer/HostAcpPermissionPicker.tsx');
const PERMISSIONS = ['default', 'read-only', 'full-access'] as const;
const props = { hostId: 'box', agent: 'opencode', label: 'opencode', permissions: [...PERMISSIONS] };
const open = () => click($('[aria-label="Change permissions"]'));
function reset() {
  state = { newChatHost: { id: 'box', name: 'Box', path: '/there' }, chatConfig: {}, prefs: { permission: 'default' }, basicHarnesses: [] };
  told = null;
  changes.length = 0;
}

test('only the anchors the Host advertises are offered; nothing on this Mac changes', async () => {
  reset();
  const m = await mount(h(HostAcpPermissionPicker, { ...props, threadId: null }));
  try {
    assert.match(m.host.textContent!, /Ask for approval/);
    await open();
    assert.equal($$('[role=menuitemradio]').length, 3);
    assert.equal(m.host.textContent!.includes('Approve for me'), false, 'a mode the agent has no own mode for is not offered');
    await click($('[role=menuitemradio].read-only'));
    assert.equal(state.newChatHost.permission?.value, 'read-only');
    assert.deepEqual(state.newChatHost.permission, { hostId: 'box', harness: 'opencode', value: 'read-only' });
    assert.equal(state.prefs.permission, 'default');
    assert.deepEqual(changes, []);
    await m.render(h(HostAcpPermissionPicker, { ...props, threadId: null }));
    assert.match(m.host.textContent!, /Read-only/);
    await m.render(h(HostAcpPermissionPicker, { ...props, threadId: null, agent: 'kilo' }));
    assert.match(m.host.textContent!, /Ask for approval/, 'another agent does not inherit the draft mode');
    // a pick made after the draft moved to another machine writes nothing into this one
    state.newChatHost = { id: 'other' };
    await open();
    await click($('[role=menuitemradio].read-only'));
    assert.equal(state.newChatHost.permission, undefined);
  } finally {
    await m.unmount();
  }
});

test('a started chat reads its saved pick or the Host snapshot and changes only that chat', async () => {
  reset();
  told = 'full-access';
  const m = await mount(h(HostAcpPermissionPicker, { ...props, threadId: 'c' }));
  try {
    assert.match(m.host.textContent!, /Full access/);
    await open();
    await click($('[role=menuitemradio].default'));
    assert.deepEqual(changes, [['c', { hostPermission: { hostId: 'box', harness: 'opencode', value: 'default' } }]]);
    assert.equal(state.prefs.permission, 'default');
    await m.render(h(HostAcpPermissionPicker, { ...props, threadId: 'c' }));
    assert.match(m.host.textContent!, /Ask for approval/);
    // a saved pick the Host no longer offers reads as the default it would run with, and is not sent as a chosen mode
    state.chatConfig.c.hostPermission = { hostId: 'box', harness: 'opencode', value: 'auto-review' };
    await m.render(h(HostAcpPermissionPicker, { ...props, threadId: 'c' }));
    assert.match(m.host.textContent!, /Ask for approval/);
  } finally {
    await m.unmount();
  }
});

test('no anchors leaves no control; without default the first anchor it offers is shown', async () => {
  reset();
  const none = await mount(h(HostAcpPermissionPicker, { ...props, threadId: 'c', permissions: [] }));
  try {
    assert.equal(none.host.querySelector('[aria-label="Change permissions"]'), null);
  } finally {
    await none.unmount();
  }
  const only = await mount(h(HostAcpPermissionPicker, { ...props, threadId: 'c', permissions: ['read-only'] }));
  try {
    assert.match(only.host.textContent!, /Read-only/);
    await open();
    assert.equal($$('[role=menuitemradio]').length, 1);
  } finally {
    await only.unmount();
  }
});

test('the permission shortcut opens the composer that owns it', async () => {
  reset();
  const m = await mount(h(HostAcpPermissionPicker, { ...props, threadId: 'c' }));
  try {
    m.host.setAttribute('data-composer-chat', 'c');
    m.host.setAttribute('data-composer-main', 'true');
    const other = document.createElement('div');
    document.body.append(other);
    await act(async () => other.dispatchEvent(new Event('open-permission-picker', { bubbles: true })));
    await m.render(h(HostAcpPermissionPicker, { ...props, threadId: 'c' }));
    assert.equal($$('[role=menuitemradio]').length, 0, 'a command from another composer is ignored');
    other.remove();
    await act(async () => window.dispatchEvent(new Event('open-permission-picker')));
    await m.render(h(HostAcpPermissionPicker, { ...props, threadId: 'c' }));
    assert.equal($$('[role=menuitemradio]').length, 3);
  } finally {
    await m.unmount();
  }
});
