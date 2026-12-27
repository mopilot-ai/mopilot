// electron/session/handoffHistory.cjs and targetWindow.cjs: the chat's history file, the window measured or listed for the target model,
// and what main tells a switch about the target's tools.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { createHandoffHistory } = require('../electron/session/handoffHistory.cjs');
const { windowFromContext, targetWindowOf } = require('../electron/session/targetWindow.cjs');
const { CapsService } = require('../electron/session/caps.cjs');
const { ContextStore } = require('../electron/context/store.cjs');
const { handoffSwitchOptions } = require('../electron/app/handoffSwitchWiring.cjs');
const { wireHandoffHistory } = require('../electron/app/handoffHistoryWiring.cjs');

test('each chat has its own folder named by a digest, a file replaced whole, and nothing left when the chat goes', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'handoff-history-'));
  const h = createHandoffHistory({ root: () => root });
  assert.notEqual(h.pathOf('a/../b'), h.pathOf('b'));
  assert.ok(h.pathOf('a/../b').startsWith(root + path.sep));
  assert.doesNotMatch(path.relative(root, h.pathOf('a/../b')), /\.\./);
  assert.equal(await h.write('c', 'one'), true);
  await h.write('c', 'two');
  assert.equal(fs.readFileSync(h.pathOf('c'), 'utf8'), 'two');
  assert.deepEqual(fs.readdirSync(path.dirname(h.pathOf('c'))), ['history.md']);
  await h.remove('c');
  assert.equal(fs.existsSync(path.dirname(h.pathOf('c'))), false);
});

test("a window is the measured one for the chat's earlier session on that model, tried under both id forms", () => {
  const seen: string[] = [];
  const snaps: Record<string, any> = { [JSON.stringify(['c', 'claude', 'claude:s1'])]: { window: 1_000_000, model: 'opus' } };
  const windowOf = windowFromContext(() => ({ service: { get: (k: string) => (seen.push(k), snaps[k]) } }));
  const prev = { kind: 'claude', nativeId: 's1' };
  assert.equal(windowOf('c', 'claude', 'opus', prev), 1_000_000);
  assert.equal(seen.length, 2);
  assert.equal(windowOf('c', 'claude', 'sonnet', prev), null);
  assert.equal(windowOf('c', 'claude', null, prev), 1_000_000);
  assert.equal(windowOf('c', 'claude', 'opus', null), null);
  assert.equal(windowFromContext(() => null)('c', 'claude', 'opus', prev), null);
});

test('a first switch to a model any chat measured uses that window, newest report first, on that harness only', () => {
  const store = new ContextStore({ file: () => '/nowhere', io: { setTimer: (() => 0) as any, clearTimer: () => {} } });
  (store as any).map = new Map();
  const put = (chat: string, harness: string, model: string, window: number | null) =>
    store.put({ owner: JSON.stringify([chat, harness, 'n']), model, window } as any);
  put('a', 'acp:opencode', 'x/big', 1_000_000);
  put('b', 'acp:opencode', 'x/big', 32_000);
  put('c', 'claude', 'x/big', 200_000);
  put('d', 'acp:opencode', 'x/none', null);
  (store as any).map.set('junk', { owner: 'not json', model: 'x/big', window: 5 });
  assert.equal(store.windowFor('acp:opencode', 'x/big'), 32_000);
  assert.equal(store.windowFor('claude', 'x/big'), 200_000);
  assert.equal(store.windowFor('acp:opencode', 'x/none'), null);
  assert.equal(store.windowFor('codex', 'x/big'), null);
  const windowOf = windowFromContext(() => ({ service: { get: () => null }, store }));
  assert.equal(windowOf('new', 'acp:opencode', 'x/big', null), 32_000);
  assert.equal(windowOf('new', 'acp:opencode', null, null), null);
});

test("a basic harness's own model list names a window nobody measured; a slow or failing list is a guess, never a wait", async () => {
  const measured = () => null;
  const listing = [
    { id: 'p/small', context: 32_000 },
    { id: 'p/blank', context: null },
  ];
  const asked: string[] = [];
  const windowOf = targetWindowOf({ measured, catalog: (h: string) => (asked.push(h), Promise.resolve(listing)) });
  assert.equal(await windowOf('c', 'acp:opencode', 'p/small', null), 32_000);
  assert.equal(await windowOf('c', 'acp:opencode', 'p/blank', null), null);
  assert.equal(await windowOf('c', 'acp:opencode', 'p/other', null), null);
  assert.equal(await windowOf('c', 'acp:opencode', null, null), null, 'no model, nothing to look up');
  assert.deepEqual(asked, ['acp:opencode', 'acp:opencode', 'acp:opencode']);
  // a measured window wins without asking
  const known = targetWindowOf({ measured: () => 64_000, catalog: () => assert.fail('asked') as never });
  assert.equal(await known('c', 'h', 'm', null), 64_000);
  // no list for the harness, no catalog at all, a failing one and a slow one
  assert.equal(await targetWindowOf({ measured, catalog: () => null })('c', 'claude', 'm', null), null);
  assert.equal(await targetWindowOf({ measured })('c', 'claude', 'm', null), null);
  assert.equal(await targetWindowOf({ measured, catalog: () => Promise.reject(new Error('no server')) })('c', 'h', 'm', null), null);
  const slow = targetWindowOf({ measured, catalog: () => new Promise(() => {}), timeoutMs: 5 });
  assert.equal(await slow('c', 'h', 'm', null), null);
});

function capsService(o: { enabled?: (k: string) => boolean } = {}) {
  return new CapsService({
    ref: () => null,
    record: () => ({ meta: {}, segments: [] }),
    session: () => null,
    isEnabled: o.enabled ?? (() => true),
    codex: async () => ({ version: '0.163.0', models: [], negotiated: { probes: {}, flags: {} } }),
    claude: { version: () => '2.1.302', probeInfo: () => ({ models: [], fastBlocked: null }), appliedOf: () => null },
    instances: () => [],
    prefs: () => ({}),
    acpQuirks: () => null,
  });
}

test("the target's tools are what its caps say now: a bridge that is down, a channel that is off or no answer means the file", async () => {
  const live: any = { capsService: capsService(), capabilityHealth: { channels: () => ({ claude: true, codex: false }) } };
  const { hasTools } = handoffSwitchOptions(live, { getPath: () => os.tmpdir() });
  assert.equal(await hasTools('claude'), true);
  assert.equal(await hasTools('codex'), false, 'its tool bridge is not running');
  assert.equal(await hasTools('acp:not-admitted'), false, 'a harness no caps know');
  live.capsService = capsService({ enabled: (k: string) => k !== 'channel.claude.sdkMcp' });
  assert.equal(await hasTools('claude'), false, 'the channel is off');
  live.capsService = null;
  assert.equal(await hasTools('claude'), false, 'no caps service yet');
});

test("main reads a basic harness's model list through the providers service, and a harness with none gives null", async () => {
  const asked: string[] = [];
  const live: any = { providerCatalog: (id: string) => (asked.push(id), Promise.resolve([{ id: 'p/m', context: 1000 }])) };
  const { windowOf } = handoffSwitchOptions(live, { getPath: () => os.tmpdir() });
  assert.equal(await windowOf('c', 'acp:opencode', 'p/m', null), 1000);
  assert.deepEqual(asked, ['opencode']);
  assert.equal(await windowOf('c', 'claude', 'p/m', null), null, 'a first-tier harness has no list');
  assert.equal(await handoffSwitchOptions({}, { getPath: () => os.tmpdir() }).windowOf('c', 'acp:opencode', 'p/m', null), null);
});

test('main wires the file and the window into the switch, and removes the file with a deleted chat', async () => {
  const live: any = {};
  const options = handoffSwitchOptions(live, { getPath: () => os.tmpdir() });
  assert.equal(options.historyFile, live.handoffHistory);
  assert.ok(
    live.handoffHistory.pathOf('c').startsWith(path.join(os.tmpdir(), 'handoff-history')),
    'the files are kept in the app data folder',
  );
  assert.equal(typeof options.windowOf, 'function');
  const hooks: any[] = [];
  const removed: string[] = [];
  const chatDeletion: any = { onDeleted: () => {} };
  live.chatDeletion = chatDeletion;
  live.handoffHistory = { remove: async (id: string) => (removed.push(id), Promise.reject(new Error('busy'))) };
  wireHandoffHistory({ live });
  chatDeletion.onDeleted({ chatId: 'gone' });
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(removed, ['gone']);
  assert.equal(hooks.length, 0);
});
