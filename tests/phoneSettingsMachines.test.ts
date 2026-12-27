// Settings › Computers lists the Mac's Hosts from machines.list in the Mac's own words, each with a page of its agents; the Mac's own page lists its agents; nothing shows without Host access.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot, flush, click, openComputer } from './support/phone/component-kit';
import { scripted } from './support/phone/m3';
const appPath = '../mobile/src/MobileApp';
const { MobileApp } = await import(appPath);

const online = {
  phase: 'online',
  generation: 1,
  user: { id: 'u', email: 'dana@example.com' },
  pairs: [{ pairId: 'p1', macId: 'm1', name: 'MacBook Pro' }],
  selectedPair: 'p1',
  safetyNumber: null,
  pendingPair: false,
  error: null,
};
const local = {
  id: 'local',
  name: 'MacBook Pro',
  status: 'online',
  line: 'Online',
  tone: 'ok',
  keepRunning: null,
  agents: [
    { id: 'claude', label: 'Claude Code', state: 'ready', via: 'own' },
    { id: 'codex', label: 'Codex', state: 'signin', via: null },
  ],
};
const studio = {
  id: 'h1',
  name: 'Studio',
  status: 'online',
  line: 'Online · direct',
  tone: 'ok',
  keepRunning: true,
  agents: [
    { id: 'claude', label: 'Claude Code', state: 'ready', via: 'key' },
    { id: 'codex', label: 'Codex', state: 'ready', via: 'org' },
  ],
};
const mini = {
  id: 'h3',
  name: 'Old mini',
  status: 'offline',
  line: 'Offline · last seen 2 d ago',
  tone: 'off',
  keepRunning: false,
  agents: [],
};
const lab = {
  id: 'h2',
  name: 'Lab box',
  status: 'offline',
  line: 'Restarted · waiting for sign-in',
  tone: 'warn',
  keepRunning: null,
  agents: [],
};

const mounted: any[] = [];
/** A row of the Settings sheet by its label: the drawer under it lists the same machines. */
async function tapRow(label: string) {
  const sheet = document.querySelector('[data-screen="settings"]')!;
  const row = [...sheet.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === label) as HTMLElement;
  assert.ok(row, label);
  await act(async () => row.click());
  await flush();
}
async function open(machines: unknown, hello: unknown = { capabilities: { machines: true } }) {
  for (const old of mounted.splice(0)) await act(async () => old.root.unmount()), old.host.remove();
  const s = scripted(
    (m) => (m === 'chats.recent' ? { chats: [] } : m === 'machine.hello' ? hello : m === 'machines.list' ? machines : undefined),
    online,
  );
  s.runtime.start = async () => {};
  const subs = new Set<() => void>();
  s.runtime.subscribe = (f: () => void) => (subs.add(f), () => void subs.delete(f));
  /** The phone's connection as it is from now on. */
  const now = async (snap: object) => {
    s.state.snap = { ...online, ...snap };
    await act(async () => subs.forEach((f) => f()));
    await flush();
    await flush();
  };
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  await act(async () => root.render(createElement(MobileApp, { runtime: s.runtime })));
  await flush();
  await click('Settings');
  await flush();
  return { host, s, now };
}

test('a Host whose line is one word shows it at the right and no second line under Status', async () => {
  const { host } = await open({ machines: [local, { ...studio, line: 'Asleep', tone: 'off' }] });
  await tapRow('Studio, Asleep');
  assert.match(host.textContent!, /StatusAsleepKeep running/);
});

test('at large text the whole line of a Host goes under Status, with no word squeezed at the right', async () => {
  (globalThis as any).__phoneFontScale = 2;
  try {
    const { host } = await open({ machines: [local, studio] });
    await tapRow('Studio, Online');
    assert.match(host.textContent!, /StatusOnline · direct/);
  } finally {
    delete (globalThis as any).__phoneFontScale;
  }
});

test('each Host is a row with the line and tone the Mac gives, and its page lists its agents and where their sign-in lives', async () => {
  const { host } = await open({ machines: [local, studio, lab] });
  const text = host.textContent!;
  assert.match(text, /StudioOnline›/, 'the list shows the first word of the Mac’s line');
  assert.match(text, /Lab boxRestarted›/, 'the Mac’s own first word, not re-derived');
  assert.ok(text.indexOf('Lab box') < text.indexOf('Add a computer'), 'Hosts sit in the Computers group, above Add a computer');
  await tapRow('Studio, Online');
  assert.match(host.textContent!, /StatusdirectOnline/);
  assert.match(host.textContent!, /Keep runningOn/);
  assert.match(host.textContent!, /Claude CodeUses your Mac's key · new turns need your Mac online/);
  assert.match(host.textContent!, /CodexOrganization sign-in/);
  assert.match(host.textContent!, /Troubleshoot.*Connection log/, 'checks and the log are one tap from a Host');
  await click('Troubleshoot');
  await click('Back');
  assert.match(host.textContent!, /StatusdirectOnline/, 'back on the Host’s page');
  await click('Troubleshoot');
  await click('Connection log');
  await click('Back');
  assert.match(host.textContent!, /StatusdirectOnline/, 'the log opened from the checks leads back to the Host too');
  await click('Connection log');
  await click('Back');
  assert.match(host.textContent!, /StatusdirectOnline/, 'back on the Host’s page');
  await click('Back');
  await tapRow('Lab box, Restarted');
  assert.doesNotMatch(host.textContent!, /Keep running|Agents/, 'nothing reported, nothing drawn');
  assert.match(host.textContent!, /Change this machine on your Mac/);
});

test("the Mac's own page lists its agents; a missing sign-in points at the Mac", async () => {
  const { host } = await open({ machines: [local, studio] });
  await openComputer('MacBook Pro');
  assert.match(host.textContent!, /AgentsClaude CodeReadyCodexSign in on your Mac/);
});

test('without Host access, or a Mac that does not say it has Hosts, Computers shows only the paired Mac', async () => {
  for (const [machines, hello] of [
    [{ machines: [local] }, { capabilities: { machines: true } }],
    [{ machines: [local, studio] }, { capabilities: {} }],
  ] as const) {
    const { host, s } = await open(machines, hello);
    assert.doesNotMatch(host.textContent!, /Studio/);
    assert.match(host.textContent!, /ComputersMacBook ProConnected›Add a computer/);
    await openComputer('MacBook Pro');
    assert.doesNotMatch(host.textContent!, /Agents/);
    if (!(hello as any).capabilities.machines) assert.ok(!s.calls.some(([m]) => m === 'machines.list'), 'never asked');
  }
});

test('a Host that is away shows gray with the Mac’s words, and a Keep running that is off says so', async () => {
  const { host } = await open({ machines: [local, mini] });
  assert.match(host.textContent!, /Old miniOffline›/);
  await tapRow('Old mini, Offline');
  assert.match(host.textContent!, /Statuslast seen 2 d agoOffline/);
  assert.match(host.textContent!, /Keep runningOff/);
});

test('a machine’s page and row stay while the Mac it is reached through is away, and go once the Mac answers without it', async () => {
  const listed = { machines: [local, studio] };
  const { host, now } = await open(listed);
  const settings = () => document.querySelector('[data-screen="settings"]')!.textContent!;
  await tapRow('Studio, Online');
  await click('Troubleshoot');
  await now({ phase: 'offline', presence: { p1: { state: 'gone', lastSeen: 1 } } });
  assert.match(settings(), /Troubleshoot/, 'the page someone reads to find out why does not close on them');
  await click('Back');
  assert.match(settings(), /StatusOffline/, 'the machine’s own page: offline, whatever it was before');
  assert.doesNotMatch(settings(), /StatusdirectOnline/);
  await click('Back');
  assert.match(settings(), /StudioOffline›/);
  // back again: the last word of it stands until the Mac has said how it is now
  await now({ phase: 'online', generation: 2 });
  assert.match(settings(), /StudioOnline›/);
  await tapRow('Studio, Online');
  await now({ phase: 'offline', generation: 2 });
  listed.machines = [local, mini];
  await now({ phase: 'online', generation: 3 });
  assert.doesNotMatch(host.textContent!, /Studio/, 'the Mac no longer has it');
  assert.match(settings(), /Old miniOffline›/);
});

test('machines the Mac no longer has at all do not come back as offline ones when it goes away', async () => {
  const listed: { machines: unknown[] } = { machines: [local, studio] };
  const { host, now } = await open(listed);
  assert.match(host.textContent!, /StudioOnline›/);
  await now({ phase: 'offline' });
  assert.match(host.textContent!, /StudioOffline›/);
  // access to machines was closed meanwhile: the Mac answers with itself alone
  listed.machines = [local];
  await now({ phase: 'online', generation: 2 });
  assert.doesNotMatch(host.textContent!, /Studio/);
  await now({ phase: 'offline', generation: 2 });
  assert.doesNotMatch(host.textContent!, /Studio/, 'its last word was that there is none');
  // and one that has them again lists them again
  listed.machines = [local, studio];
  await now({ phase: 'online', generation: 3 });
  await now({ phase: 'offline', generation: 3 });
  assert.match(host.textContent!, /StudioOffline›/);
});
