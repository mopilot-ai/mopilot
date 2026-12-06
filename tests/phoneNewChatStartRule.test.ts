// The phone's New chat starts on the agent the app would (mobile/src/remote/startHarness.ts over shared/harnessStart.mjs): the Mac's saved default and last used, the screen's pick kept across computers, and what can't run giving way by the app's rule.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { flush } from './support/phone/component-kit';
import { scripted, fakeMedia, menus } from './support/phone/m3';
import { mount, chip, tap, row } from './support/phone/newchat-kit';

const { forgetPicks, rememberPick } = await import('../mobile/src/remote/lastPicks');
const { startHarness } = await import('../mobile/src/remote/startHarness');
const { parseMachines } = await import('../mobile/src/remote/machines');
// by path, so the node typecheck does not load the phone's native modules through them
const clientPath = '../mobile/src/remote/client';
const pickPath = '../mobile/src/remote/useMachinePick';
const { readStartPrefs } = await import(clientPath);
const { hostAgents } = await import(pickPath);
beforeEach(() => forgetPicks());

const start = (o: any = {}) => ({ saved: 'codex', last: null, followLast: true, machines: {}, ...o });
const mac = [{ id: 'claude' }, { id: 'codex' }, { id: 'acp:kimi' }];
const machine = (rows: [string, string, boolean?][]) =>
  rows.map(([id, state, checking]) => ({ id, state, checking, unavailable: state !== 'ready' }) as any);
const base = { listed: mac, remote: false, host: 'local', pick: null, remembered: null };

test("this Mac: the screen's pick, else the last used while new chats follow it, else the saved default; what isn't listed gives way", () => {
  assert.equal(startHarness({ ...base, start: start() }), 'codex');
  assert.equal(startHarness({ ...base, start: start({ last: 'acp:kimi' }) }), 'acp:kimi');
  assert.equal(startHarness({ ...base, start: start({ last: 'acp:kimi', followLast: false }) }), 'codex');
  // the phone's own memory of this computer before the Mac's, and only while new chats follow the last used
  assert.equal(startHarness({ ...base, remembered: 'claude', start: start({ last: 'acp:kimi' }) }), 'claude');
  assert.equal(startHarness({ ...base, remembered: 'claude', start: start({ followLast: false }) }), 'codex');
  assert.equal(startHarness({ ...base, pick: 'acp:kimi', remembered: 'claude', start: start() }), 'acp:kimi');
  // the saved default this Mac can't run now: the other of Codex and Claude Code stands in
  assert.equal(startHarness({ ...base, listed: [{ id: 'claude' }, { id: 'acp:kimi' }], start: start() }), 'claude');
  assert.equal(startHarness({ ...base, listed: [{ id: 'acp:kimi' }], start: start() }), 'acp:kimi');
  // nothing listed: nothing to start on
  assert.equal(startHarness({ ...base, listed: [], start: start() }), '');
  assert.equal(startHarness({ ...base, listed: [], start: null }), '');
});

test('an older Mac sends no start: its first ready agent is the default, as before', () => {
  assert.equal(startHarness({ ...base, start: null }), 'claude');
  assert.equal(startHarness({ ...base, remembered: 'codex', start: null }), 'codex');
  const unavailable = [{ id: 'claude', unavailable: true }, { id: 'codex' }];
  assert.equal(startHarness({ ...base, listed: unavailable, start: null }), 'codex');
  assert.equal(startHarness({ ...base, listed: [{ id: 'claude', unavailable: true }], start: null }), '');
});

test("a machine: its own last agent (the phone's, else the Mac's), readiness by its rows, and agent ids on the way out", () => {
  const rows = machine([
    ['kimi', 'ready'],
    ['claude', 'ready'],
    ['codex', 'signin'],
  ]);
  const at = { ...base, listed: rows, remote: true, host: 'box' };
  // Codex signed out there: Claude Code stands in before the first-listed basic agent
  assert.equal(startHarness({ ...at, start: start() }), 'claude');
  assert.equal(startHarness({ ...at, start: start({ machines: { box: 'kimi' }, last: 'claude' }) }), 'kimi');
  // no memory of the machine: this Mac's last used, as the app does
  assert.equal(startHarness({ ...at, start: start({ last: 'acp:kimi' }) }), 'kimi');
  // a remembered agent the machine can't run gives way to the saved default first, while it runs there
  assert.equal(startHarness({ ...at, remembered: 'codex', start: start({ saved: 'acp:kimi' }) }), 'kimi');
  assert.equal(startHarness({ ...at, pick: 'codex', start: start({ saved: 'acp:kimi' }) }), 'claude', 'a pick is never second-guessed');
  assert.equal(startHarness({ ...at, remembered: 'claude', start: start({ machines: { box: 'kimi' } }) }), 'claude');
  // a checking agent may yet come up: kept while nothing else is ready
  const checking = machine([['codex', 'signin', true]]);
  assert.equal(startHarness({ ...at, listed: checking, start: start() }), 'codex');
  assert.equal(startHarness({ ...at, listed: machine([['codex', 'signin']]), start: start() }), '');
});

test("the Mac's start is read defensively; a machine's checking agent reaches New chat's list", () => {
  assert.deepEqual(readStartPrefs({ saved: 'claude', last: 'codex', followLast: false, machines: { box: 'kimi', bad: 3 } }), {
    saved: 'claude',
    last: 'codex',
    followLast: false,
    machines: { box: 'kimi' },
  });
  assert.deepEqual(readStartPrefs({ saved: 'codex' }), { saved: 'codex', last: null, followLast: true, machines: {} });
  assert.equal(readStartPrefs({ last: 'codex' }), null);
  assert.equal(readStartPrefs(undefined), null);
  const [m] = parseMachines({
    machines: [
      {
        id: 'box',
        name: 'box',
        status: 'online',
        line: 'Online',
        tone: 'ok',
        agents: [
          { id: 'codex', label: 'Codex', state: 'signin', checking: true },
          { id: 'claude', label: 'Claude Code', state: 'ready' },
        ],
      },
    ],
  });
  assert.deepEqual(
    hostAgents(m).map((h: any) => [h.id, h.state, h.checking ?? false, h.unavailable ?? false]),
    [
      ['codex', 'signin', true, true],
      ['claude', 'ready', false, false],
    ],
  );
});

const SNAP = { phase: 'online', generation: 1, selectedPair: 'p', pairs: [{ pairId: 'p', macId: 'm', name: 'Studio Mac' }], presence: {} };
const MACHINES = {
  machines: [
    { id: 'local', name: 'Studio Mac', status: 'online', line: 'This Mac', tone: 'ok', agents: [] },
    {
      id: 'h1',
      name: 'mini',
      status: 'online',
      line: 'Online',
      tone: 'ok',
      agents: [
        { id: 'claude', label: 'Claude Code', state: 'ready', via: 'key' },
        { id: 'codex', label: 'Codex', state: 'signin', via: null },
      ],
    },
  ],
};
function computer(startPrefs: unknown) {
  const made = scripted((m) => {
    if (m === 'machine.hello') return { ...menus.hello, capabilities: { ...menus.hello.capabilities, machines: true } };
    if (m === 'machines.list') return MACHINES;
    if (m === 'harnesses.list') return { ...menus.harnesses, start: startPrefs };
    return undefined;
  });
  made.runtime.onEvent = () => () => undefined;
  return made;
}

test("New chat opens on the Mac's saved default, not the first agent listed, and a pick stands across computers until it can't run there", async () => {
  const { host } = await mount(computer({ saved: 'codex', last: 'claude', followLast: false }).runtime, fakeMedia().media, {}, SNAP);
  await flush();
  assert.ok(chip(host, 'Agent').textContent!.includes('Codex'));
  // Codex is signed out on mini: Claude Code stands in there, and the pick comes back with this Mac
  await tap(chip(host, 'Computer'));
  await row('mini');
  await flush();
  assert.ok(chip(host, 'Agent').textContent!.includes('Claude Code'));
  await tap(chip(host, 'Computer'));
  await row('Studio Mac');
  await flush();
  assert.ok(chip(host, 'Agent').textContent!.includes('Codex'));
  // a pick on the screen stands on a computer that can run it
  await tap(chip(host, 'Agent'));
  await row('Claude Code');
  await flush();
  await tap(chip(host, 'Computer'));
  await row('mini');
  await flush();
  assert.ok(chip(host, 'Agent').textContent!.includes('Claude Code'));
});

test('while new chats follow the last used, the last chat this phone started on a computer wins over the saved default', async () => {
  rememberPick('p', 'local', { harness: 'claude', model: null, effort: null });
  const { host } = await mount(computer({ saved: 'codex', last: null, followLast: true }).runtime, fakeMedia().media, {}, SNAP);
  await flush();
  assert.ok(chip(host, 'Agent').textContent!.includes('Claude Code'));
});
