// The session rail's connectors include the MCP servers this Mac runs for every agent (Settings › Connectors › MCP servers): a row per server the chat's agent is offered, Connect signs in through the gateway, Reconnect restarts it, a server that needs a token opens its settings, and a row that needs the user can Turn off this server.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { act, createElement as h } from 'react';
import './support/dom.ts';
import { tick } from './support/async-scenarios.ts';
import { fakeStore, one, render } from './support/shell-panels-kit.ts';
import { stubStore } from './support/stubs.ts';
import { installNative } from '../src/lib/native.ts';
import { fakeNative } from './support/ports/native.ts';

const store = fakeStore({});
const routes: unknown[] = [];
stubStore({ ...store.exports, navigate: (route: unknown) => routes.push(route) });
const { SummaryConnectors } = await import('../src/components/panels/SummaryConnectors.tsx');
const { gatewayConnector, loadSessionConnectors } = await import('../src/session/harness/mcpRows.ts');
const ONE = { chatId: 'chat', cwd: '/project', location: 'local' as const };
const rowsOf = (host: HTMLElement) =>
  [...host.querySelectorAll('.summary-connector')].map((row) => [
    row.querySelector('.summary-label')?.textContent,
    row.querySelector('.summary-hint')?.textContent ?? null,
  ]);
const hintOf = (host: HTMLElement, name: string) => rowsOf(host).find((r) => r[0] === name)?.[1];
const row = (host: HTMLElement, name: string) => one(host, '.summary-connector', name) as HTMLElement;
const off = (host: HTMLElement) => [...host.querySelectorAll('.summary-connector-off')] as HTMLElement[];
const toasts = () => store.calls.filter((c) => c[0] === 'toast').map((c) => c[1]);
const server = (o: any = {}) => ({
  key: 'k1',
  name: 'Team',
  transport: 'http',
  target: 'https://team.example/mcp',
  auth: 'oauth',
  enabled: true,
  off: [],
  credential: 'none',
  signingIn: false,
  status: 'ready',
  error: null,
  tools: [],
  ...o,
});

async function open(host: HTMLElement) {
  await act(() => {
    const details = one(host, 'details') as HTMLDetailsElement;
    if (!details.open) (details.querySelector('summary') as HTMLElement).click();
  });
}
beforeEach(() => {
  routes.length = 0;
  store.calls.length = 0;
  store.set({
    segments: { chat: [{ harness: 'claude', nativeId: 'cc' }] },
    accounts: {},
    claudeChats: {},
    prefs: {},
    runtime: {},
    conn: 'ready',
  });
});

test('a gateway server is a row in the words every harness uses; one switched off or withheld from this agent is not', () => {
  assert.deepEqual(gatewayConnector(server(), 'claude'), { name: 'Team', gateway: 'k1', status: 'Connected', state: 'connected' });
  assert.deepEqual(gatewayConnector(server({ status: 'starting' }), 'codex'), {
    name: 'Team',
    gateway: 'k1',
    status: 'Connecting…',
    state: 'pending',
  });
  assert.equal(gatewayConnector(server({ status: 'off', signingIn: true }), 'codex')?.state, 'pending');
  assert.equal(gatewayConnector(server({ status: 'needs_credentials' }), 'claude')?.action, 'connect');
  assert.equal(gatewayConnector(server({ status: 'needs_credentials', auth: 'bearer' }), 'claude')?.action, undefined);
  assert.equal(gatewayConnector(server({ status: 'failed' }), 'claude')?.action, 'reconnect');
  assert.equal(gatewayConnector(server({ status: 'locked' }), 'claude')?.state, 'unavailable');
  assert.equal(gatewayConnector(server({ enabled: false }), 'claude'), null);
  assert.equal(gatewayConnector(server({ off: ['claude'] }), 'claude'), null);
  assert.notEqual(gatewayConnector(server({ off: ['claude'] }), 'codex'), null);
});

test('the rail lists the chat’s own connectors and the gateway’s together; a harness server keeps its own row even when a gateway server shares its name; only its own "Managed by gateway" placeholder is replaced; a gateway that cannot be read leaves the rest', async () => {
  let view: any = { ok: true, state: 'ok', servers: [server(), server({ key: 'k2', name: 'stripe', off: ['claude'] })] };
  const port = fakeNative({
    claude: {
      control: async () => [
        { name: 'stripe', status: 'connected' },
        { name: 'Team', status: 'failed' },
      ],
    },
    gateway: { list: async () => (typeof view === 'function' ? view() : view) },
  });
  installNative(port);
  const signal = new AbortController().signal;
  const rows = async () => (await loadSessionConnectors('claude', 'chat', 'cc', signal)) as any;
  assert.deepEqual(
    (await rows()).rows.map((r: any) => [r.name, r.gateway ?? null]),
    [
      // "stripe" is withheld from claude by the gateway, so only the harness's own row for it is kept
      ['stripe', null],
      // "Team" is a different server on each side (the harness's own failed connection, and the gateway's healthy
      // one): both rows stay, so the harness's own failure is never hidden behind the gateway's row
      ['Team', null],
      ['Team', 'k1'],
    ],
  );
  view = { ok: true, state: 'locked', reason: 'x', servers: [] };
  assert.equal((await rows()).rows.length, 2);
  view = () => Promise.reject(new Error('down'));
  assert.equal((await rows()).rows.length, 2);
  view = { ok: false, error: 'no gateway' };
  assert.equal((await rows()).rows.length, 2);
  // a harness that cannot report its own servers still gets the gateway's rows (so sign-in/Turn off still show)
  const none = fakeNative({
    claude: { control: async () => null },
    gateway: { list: async () => ({ ok: true, state: 'ok', servers: [server()] }) },
  });
  installNative(none);
  assert.deepEqual(await loadSessionConnectors('claude', 'chat', 'cc', signal), {
    scope: 'session',
    rows: [{ name: 'Team', gateway: 'k1', status: 'Connected', state: 'connected' }],
  });
  // when the gateway has nothing to offer either, the harness's own "unavailable" still stands
  const none2 = fakeNative({ claude: { control: async () => null }, gateway: { list: async () => ({ ok: false, error: 'x' }) } });
  installNative(none2);
  assert.deepEqual(await loadSessionConnectors('claude', 'chat', 'cc', signal), { scope: 'unavailable' });
});

test('an ACP agent that cannot list its own MCP servers still gets the gateway’s rows; its own "Managed by gateway" placeholder is replaced by the live gateway row, a differently named own server is not', async () => {
  const signal = new AbortController().signal;
  const rows = async () => (await loadSessionConnectors('acp', 'chat', 'acp:gemini', signal)) as any;
  const port1 = fakeNative({
    acp: { ownMcp: async () => ({ supported: false }) },
    gateway: { list: async () => ({ ok: true, state: 'ok', servers: [server()] }) },
  });
  installNative(port1);
  // the harness can't report its own servers at all: the gateway's rows still show, with a usable scope
  assert.deepEqual(
    (await rows()).rows.map((r: any) => [r.name, r.gateway ?? null]),
    [['Team', 'k1']],
  );

  const port2 = fakeNative({
    acp: {
      ownMcp: async () => ({
        harness: 'gemini',
        supported: true,
        load: true,
        servers: [
          { name: 'Team', enabled: true, off: false, managed: true },
          { name: 'notes', enabled: true, off: false },
        ],
        pending: false,
      }),
    },
    gateway: { list: async () => ({ ok: true, state: 'ok', servers: [server()] }) },
  });
  installNative(port2);
  assert.deepEqual(
    (await rows()).rows.map((r: any) => [r.name, r.gateway ?? null]),
    [
      // the ACP "Managed by gateway" placeholder for Team is this exact gateway server: it is replaced, not doubled
      ['notes', null],
      ['Team', 'k1'],
    ],
  );
});

test('Connect signs in through the gateway, Reconnect restarts it, Turn off this server switches it off; a refusal is told and the row can be pressed again', async () => {
  let servers = [
    server({ key: 'a', name: 'Signin', status: 'needs_credentials' }),
    server({ key: 'b', name: 'Broken', status: 'failed' }),
    server({ key: 'c', name: 'Healthy' }),
  ];
  let signIn: (v: unknown) => void = () => {};
  const answers: Record<string, (...a: any[]) => unknown> = {
    signIn: () => new Promise((resolve) => (signIn = resolve)),
    restart: () => ({ ok: true }),
    setEnabled: () => ({ ok: true }),
  };
  const port = fakeNative({
    claude: { control: async () => [] },
    gateway: {
      list: async () => ({ ok: true, state: 'ok', servers }),
      signIn: async (key: string) => answers.signIn(key),
      restart: async (key: string) => answers.restart(key),
      setEnabled: async (key: string, on: boolean) => answers.setEnabled(key, on),
    },
  });
  installNative(port);
  const r = await render(h(SummaryConnectors, ONE));
  await open(r.host);
  assert.deepEqual(
    [
      ['Signin', 'Connect'],
      ['Broken', 'Reconnect'],
      ['Healthy', null],
    ].map(([n]) => hintOf(r.host, n!)),
    ['Connect', 'Reconnect', null],
  );
  assert.equal(off(r.host).length, 2);
  assert.equal(off(r.host)[0].textContent, 'Turn off this server');
  await act(() => row(r.host, 'Signin').click());
  assert.equal(hintOf(r.host, 'Signin'), 'Opening sign-in…');
  await act(() => row(r.host, 'Signin').click());
  assert.equal(port.callsTo('gateway.signIn').length, 1, 'a second click waits');
  servers = [server({ key: 'a', name: 'Signin' }), ...servers.slice(1)];
  await act(async () => signIn({ ok: true }));
  await tick();
  assert.equal(hintOf(r.host, 'Signin'), null);
  // a refused sign-in is told, and the row offers Connect again
  servers = [server({ key: 'a', name: 'Signin', status: 'needs_credentials' }), ...servers.slice(1)];
  await act(() => window.dispatchEvent(new Event('focus')));
  await tick();
  answers.signIn = () => ({ ok: false, error: 'The sign-in was cancelled' });
  await act(() => row(r.host, 'Signin').click());
  await tick();
  assert.ok(toasts().some((t) => String(t).includes('The sign-in was cancelled')));
  assert.equal(hintOf(r.host, 'Signin'), 'Connect');
  answers.signIn = () => Promise.reject(new Error('bridge'));
  await act(() => row(r.host, 'Signin').click());
  await tick();
  assert.ok(toasts().some((t) => String(t).includes('bridge')));
  await act(() => row(r.host, 'Broken').click());
  await tick();
  assert.deepEqual(port.callsTo('gateway.restart'), [['b']]);
  assert.deepEqual(routes, []);
  // Turn off this server
  await act(() => off(r.host)[1].click());
  await tick();
  assert.deepEqual(port.callsTo('gateway.setEnabled'), [['b', false]]);
  // a healthy row opens management
  await act(() => row(r.host, 'Healthy').click());
  assert.equal(routes.length, 1);
  await r.unmount();
});

test('a server that needs a token opens its place in Settings; the rail hears the gateway change; no Turn off on a healthy row', async () => {
  let servers = [server({ key: 'a', name: 'Token', auth: 'bearer', status: 'needs_credentials' })];
  const port = fakeNative({
    claude: { control: async () => [] },
    gateway: { list: async () => ({ ok: true, state: 'ok', servers }) },
  });
  installNative(port);
  const r = await render(h(SummaryConnectors, ONE));
  await open(r.host);
  assert.equal(hintOf(r.host, 'Token'), 'Set up');
  await act(() => row(r.host, 'Token').click());
  assert.deepEqual(routes, [{ name: 'settings', section: 'connectors', find: 'MCP servers' }]);
  servers = [server({ key: 'a', name: 'Token', auth: 'bearer' })];
  await act(() => port.emit('gateway.onChanged'));
  await tick();
  assert.deepEqual(rowsOf(r.host), [['Token', null]]);
  assert.equal(off(r.host).length, 0);
  await r.unmount();
});

test('a sign-in from a Codex chat says that new chats can use the server; Claude Code, whose open chat takes it at its next turn, adds nothing', async () => {
  const needs = server({ key: 'a', name: 'Signin', status: 'needs_credentials' });
  for (const harness of ['codex', 'claude']) {
    store.calls.length = 0;
    store.set({ segments: { chat: [{ harness, nativeId: 'native-1' }] } });
    let servers = [needs];
    installNative(
      fakeNative({
        claude: { control: async () => [] },
        codex: { api: async () => ({ data: [], nextCursor: null }) },
        gateway: {
          list: async () => ({ ok: true, state: 'ok', servers }),
          signIn: async () => ((servers = [server({ key: 'a', name: 'Signin' })]), { ok: true }),
        },
      }),
    );
    const r = await render(h(SummaryConnectors, ONE));
    await open(r.host);
    await act(() => row(r.host, 'Signin').click());
    await tick();
    assert.equal(hintOf(r.host, 'Signin'), null, harness);
    assert.deepEqual(toasts(), harness === 'codex' ? ['Signed in to Signin. New chats can use it.'] : []);
    await r.unmount();
  }
});
