// A chat on a machine in the Chats home: its row reads as any other while the Mac is there, and says where it runs once the Mac is away, by the Host's name when the Mac told it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withLayout } from './support/phone/home-layout';
import { act, createElement, createRoot, flush } from './support/phone/component-kit';

const linkPath = '../mobile/src/macLink';
const listPath = '../mobile/src/screens/ChatList';
const rowPath = '../mobile/src/components/ChatRow';
const { MacLinkProvider } = await import(linkPath);
const { ChatList } = await import(listPath);
const { useHomeFolds } = await import('../mobile/src/useHomeFolds');
const StateList = withLayout(ChatList, useHomeFolds, 'state');
const { ChatRow } = await import(rowPath);

const machine = (id: string, name: string, line: string, tone: string, status = 'online') => ({
  id,
  name,
  status,
  line,
  tone,
  keepRunning: null,
  agents: [],
});
const MACHINES = [
  machine('local', 'This Mac', 'Online', 'ok'),
  machine('h1', 'Studio', 'Online', 'ok'),
  machine('h2', 'Build box', 'Needs setup', 'warn', 'needs-setup'),
  machine('h3', 'Old laptop', 'Offline', 'off', 'offline'),
];
const state = (phase = 'online') => ({
  phase,
  generation: 1,
  user: { id: 'u' },
  pairs: [{ pairId: 'p1', macId: 'm1', name: 'MacBook Pro' }],
  selectedPair: 'p1',
  calm: { line: null, chip: phase === 'online' ? null : { kind: 'macOffline' }, announce: null },
  presence: {},
  reconnect: null,
  outbox: [],
  error: null,
});
function runtime(machinesOn: boolean) {
  return {
    request: async (method: string) =>
      method === 'machine.hello'
        ? { capabilities: { machines: machinesOn } }
        : method === 'machines.list'
          ? { machines: MACHINES }
          : undefined,
    snapshot: () => ({ phase: 'online', relinks: 0 }),
    onEvent: () => () => undefined,
  };
}
async function mount(node: any) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(node));
  await flush();
  await flush();
  return {
    host,
    done: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}
const list = (chats: any[], props: any = {}) => createElement(StateList, { chats, failed: false, busy: false, open: () => {}, ...props });
test('a chat on a Host says where it runs while the Mac is away, by the Host’s name when the Mac told it; a Mac chat does not', async () => {
  const offline = (node: any) => createElement(MacLinkProvider, { state: state('offline') }, node);
  const named = await mount(
    offline(createElement(ChatRow, { chat: { id: 'a', title: 'Remote', hostId: 'h1' }, machines: MACHINES, open: () => {} })),
  );
  assert.match(named.host.textContent!, /RemoteRunning on Studio · Your Mac is offline/);
  await named.done();
  const unknown = await mount(offline(createElement(ChatRow, { chat: { id: 'b', title: 'Remote', hostId: 'h9' }, open: () => {} })));
  assert.match(unknown.host.textContent!, /Running on another machine · Your Mac is offline/);
  await unknown.done();
  const local = await mount(offline(createElement(ChatRow, { chat: { id: 'c', title: 'Local' }, machines: MACHINES, open: () => {} })));
  assert.doesNotMatch(local.host.textContent!, /Running on/);
  await local.done();
  const here = await mount(
    createElement(
      MacLinkProvider,
      { state: state() },
      createElement(ChatRow, { chat: { id: 'd', title: 'Remote', hostId: 'h1' }, machines: MACHINES, open: () => {} }),
    ),
  );
  assert.doesNotMatch(here.host.textContent!, /Running on/, 'with the Mac there the row reads as usual');
  await here.done();
});

test('once the Mac goes away, a Host chat still names its Host from the last list the Mac sent', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const chats = [{ id: 'r', title: 'Remote', hostId: 'h1' }];
  const at = (phase: string) => createElement(MacLinkProvider, { state: state(phase), runtime: runtime(true) }, list(chats));
  await act(async () => root.render(at('online')));
  await flush();
  await flush();
  assert.match(host.textContent!, /Remote/);
  assert.doesNotMatch(host.textContent!, /Running on/);
  await act(async () => root.render(at('offline')));
  await flush();
  assert.match(host.textContent!, /Running on Studio · Your Mac is offline/);
  await act(async () => root.unmount());
  host.remove();
});
