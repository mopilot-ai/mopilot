// The usage ring on screen (#6224): drawn only with a figure that holds, its sheet and "Usage details", and the home and chat headers it sits in (mobile/src/components/useUsageRing.tsx).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, createElement, createRoot, flush, click } from './support/phone/component-kit';
import { scripted } from './support/phone/m3';

const clientPath = '../mobile/src/remote/client';
const linkPath = '../mobile/src/macLink';
const hookPath = '../mobile/src/components/useUsageRing';
const ringPath = '../mobile/src/components/UsageRing';
const headerPath = '../mobile/src/components/ChatHeader';
const appPath = '../mobile/src/MobileApp';
const picksPath = '../mobile/src/remote/lastPicks';
const { ownedRequest } = await import(clientPath);
const { MacLinkProvider } = await import(linkPath);
const { useUsageRing } = await import(hookPath);
const { UsageRing } = await import(ringPath);
const progressPath = '../mobile/src/components/ProgressRing';
const { ringTurns } = await import(progressPath);
const { ChatHeader } = await import(headerPath);
const { MobileApp } = await import(appPath);
const { rememberPick, forgetPicks } = await import(picksPath);

const at = Date.now();
const win = (label: string, usedPercent: number, over: object = {}) => ({
  label,
  usedPercent,
  resetsAt: Math.round(at / 1000) + 3600,
  at,
  stale: false,
  ...over,
});
const state = { phase: 'online', selectedPair: 'p', generation: 1, pairs: [{ pairId: 'p', name: 'Studio Mac' }], presence: {}, user: null };
const windows = () => [win('5h', 12), win('Weekly', 93), win('Weekly Sonnet', 80), win('Old', 50, { resetsAt: Math.round(at / 1000) - 5 })];
/** A Mac that answers the ring and the usage page; `glance` null is a plan the Mac can't tell. */
const mac =
  (glance: () => object | null | Promise<object | null>, asked: unknown[] = []) =>
  async (m: string, p?: any) => {
    if (m === 'machine.hello') return { capabilities: { methods: ['usage.glance', 'usage.get'] } };
    if (m === 'usage.glance') {
      asked.push(p);
      return { glance: await glance() };
    }
    if (m === 'usage.get')
      return {
        scope: 'local',
        accounts: [
          { harness: 'claude', account: 'a', label: 'Work', state: 'available', windows: windows() },
          { harness: 'codex', account: 'c', label: 'Home', state: 'signin', windows: [] },
        ],
      };
    return undefined;
  };
const full = () => ({ harness: 'claude', label: 'Claude Code', account: 'Work', computer: null, windows: windows() });

let root: any;
let host: HTMLElement;
test.afterEach(async () => {
  if (root) await act(async () => root.unmount());
  host?.remove();
  root = undefined;
  forgetPicks();
});
async function show(element: any) {
  if (!root) {
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  }
  await act(async () => root.render(element));
  for (let i = 0; i < 6; i++) await flush();
}
const button = (label: string) => host.querySelector(`button[aria-label="${label}"]`) as HTMLElement | null;
const press = async (el: HTMLElement | null) => {
  assert.ok(el);
  await act(async () => el.click());
  for (let i = 0; i < 6; i++) await flush();
};

function Probe(props: any) {
  const ring = useUsageRing(props);
  return createElement('div', null, ring.button, ring.sheet);
}

test('a tap opens every window used and left; Usage details opens the Settings page, and each closes', async () => {
  const s = scripted(mac(full), state);
  const request = ownedRequest(s.runtime, state);
  await show(createElement(Probe, { request, online: true, target: { chatId: 'c' }, macName: 'Studio Mac' }));
  await press(button('View usage, 93% used'));
  const text = host.textContent!;
  assert.match(text, /Studio Mac.*Claude Code · Work.*5h.*12% used · resets .*88% left.*Weekly.*93% used/);
  assert.match(text, /Old.*Refresh needed/);
  assert.doesNotMatch(text, /Codex · Home/);
  await press(button('Close'));
  assert.doesNotMatch(host.textContent!, /Usage details/);
  await press(button('View usage, 93% used'));
  await click('Usage details');
  for (let i = 0; i < 4; i++) await flush();
  const page = () => host.querySelector('[role="dialog"]') as any;
  assert.ok(page());
  await act(async () => page().__requestClose());
  assert.equal(page(), null);
  await press(button('View usage, 93% used'));
  await click('Usage details');
  for (let i = 0; i < 4; i++) await flush();
  await press(page().querySelector('button[aria-label="Back"]'));
  assert.equal(page(), null);
});

test('with no figure there is no ring: a plan the Mac can’t tell, an offline Mac, or another chat’s reading', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: at });
  const asked: unknown[] = [];
  let reply: object | null = null;
  const s = scripted(
    mac(() => reply, asked),
    state,
  );
  const request = ownedRequest(s.runtime, state);
  const probe = (over: object) =>
    createElement(Probe, { request, online: true, target: { harness: 'codex' }, macName: 'Studio Mac', ...over });
  await show(probe({}));
  assert.equal(host.querySelector('button'), null);
  assert.deepEqual(asked, [{ harness: 'codex' }]);
  // a changed identity reads at once; the same one waits for the pace
  reply = full();
  await show(probe({ identity: 'sonnet' }));
  assert.equal(asked.length, 2);
  assert.ok(button('View usage, 93% used'));
  await show(probe({ identity: 'sonnet' }));
  assert.equal(asked.length, 2);
  // the same reply again, and the passing clock, keep it
  await act(async () => t.mock.timers.tick(60_000));
  for (let i = 0; i < 6; i++) await flush();
  assert.equal(asked.length, 3);
  assert.ok(button('View usage, 93% used'));
  // another login or computer: what was read before goes at once
  reply = null;
  await show(probe({ identity: 'other login' }));
  assert.equal(host.querySelector('button'), null);
  reply = full();
  await show(probe({ identity: 'sonnet' }));
  assert.ok(button('View usage, 93% used'));
  reply = null;
  await show(probe({ identity: 'sonnet', request: ownedRequest(s.runtime, state) }));
  assert.equal(host.querySelector('button'), null);
  await show(probe({ online: false }));
  assert.equal(host.querySelector('button'), null);
  reply = null;
  await show(probe({ target: {} }));
  assert.equal(host.querySelector('button'), null);
  assert.deepEqual(asked.at(-1), {});
});

test('reconnecting to the same request does not flash its old figure while another read waits', async () => {
  let reply: object | Promise<object> = full();
  const s = scripted(
    mac(() => reply),
    state,
  );
  const request = ownedRequest(s.runtime, state);
  const render = (online: boolean) => show(createElement(Probe, { request, online, target: { chatId: 'c' }, macName: 'Studio Mac' }));
  await render(true);
  assert.ok(button('View usage, 93% used'));
  await render(false);
  let release: (value: object) => void = () => undefined;
  reply = new Promise((resolve) => (release = resolve));
  await render(true);
  assert.equal(host.querySelector('button'), null);
  release({ ...full(), computer: 'build box', account: 'Claude Code' });
  for (let i = 0; i < 6; i++) await flush();
  await press(button('View usage, 93% used'));
  assert.match(host.textContent!, /build box/);
  assert.match(host.textContent!, /Claude Code/);
  assert.doesNotMatch(host.textContent!, /Claude Code · Claude Code/);
  assert.doesNotMatch(host.textContent!, /Usage details/);
});

test('the ring fills from the top: one half to the middle, both beyond, quiet when old', async () => {
  assert.deepEqual(ringTurns(25), { right: 135, left: null });
  assert.deepEqual(ringTurns(75), { right: 225, left: 135 });
  assert.deepEqual(ringTurns(140), { right: 225, left: 225 });
  assert.deepEqual(ringTurns(-4), { right: 45, left: null });
  for (const [used, level, stale] of [
    [0, 'plain', false],
    [40, 'plain', false],
    [80, 'warn', false],
    [100, 'full', false],
    [93, 'full', true],
  ] as const) {
    await show(createElement(UsageRing, { figure: { used, level, stale } }));
    assert.equal(host.textContent, String(used));
  }
});

test('a chat’s header shows its own plan’s ring and opens the sheet', async () => {
  const asked: unknown[] = [];
  const s = scripted(mac(full, asked), state);
  await show(
    createElement(
      MacLinkProvider,
      { state, runtime: s.runtime },
      createElement(ChatHeader, { request: ownedRequest(s.runtime, state), chatId: 'c7', title: 'T', back: () => {} }),
    ),
  );
  assert.deepEqual(asked[0], { chatId: 'c7' });
  await press(button('View usage, 93% used'));
  assert.match(host.textContent!, /Usage details/);
});

test('the home asks for the agent the last new chat started on, else the Mac’s first; the drawer’s Usage row says the figure and opens the page', async () => {
  for (const [picked, target] of [
    [null, {}],
    ['codex', { harness: 'codex' }],
    ['claude', { harness: 'claude', model: 'claude-sonnet-5' }],
  ] as const) {
    if (picked) rememberPick('p', 'local', { harness: picked, model: 'model' in target ? target.model : null, effort: null });
    const asked: unknown[] = [];
    const signedIn = {
      ...state,
      user: { id: 'u' },
      pairs: [{ pairId: 'p', macId: 'm', name: 'Studio Mac' }],
      reconnect: null,
      error: null,
    };
    const s = scripted(mac(full, asked), signedIn);
    s.runtime.start = async () => {};
    await show(createElement(MobileApp, { runtime: s.runtime }));
    assert.deepEqual(asked[0], target);
    await press(button('Open menu'));
    await press(button('Usage, 93%'));
    assert.ok(host.querySelector('[data-screen="settings"]'), 'Settings, on its Usage page');
    assert.match(host.querySelector('[data-screen="settings"]')!.textContent!, /Usage/);
    await act(async () => root.unmount());
    host.remove();
    root = undefined;
  }
});
