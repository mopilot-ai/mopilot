// A new chat starts in the Auto mode new chats use (prefs.autoRouteNewChats): its saved config says so, and its first
// message carries the mode for main, which may read that message before the config arrives.
import { test, mock, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { loadStore, callsOf, impl, resetAll, flush, bootImpls } from './support/store-harness.ts';
import { noticeFamily } from '../shared/autoRoute.mjs';
import { focusedChat } from '../src/store/split.ts';

mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
const { store: S, resetState } = await loadStore();
const st = () => S.useStore.getState();
const set = S.useStore.setState;

before(async () => {
  bootImpls();
  await S.boot();
  await flush();
});
beforeEach(() => {
  resetState();
  resetAll();
  impl['session.snapshot'] = async () => null;
  impl['codex.startThread'] = async (p: any) => ({ thread: { id: `cx-${p.cwd}`, cwd: p.cwd } });
  impl['proxy.send'] = async () => ({ action: 'started', id: 'turn' });
  set({
    conn: 'ready',
    home: '/home/me',
    newChatProjectId: 'p',
    savedProjects: [{ id: 'p', name: 'P', roots: [{ path: '/w/p' }], source: 'codex', codexId: 'cxp' }],
  });
});

for (const mode of ['harness', 'global'] as const)
  test(`a new chat starts in ${mode} Auto when new chats use it`, async () => {
    set((s: any) => ({ prefs: { ...s.prefs, autoRouteNewChats: mode } }));
    assert.equal(await S.sendMessage(null, 'Fix it'), true);
    const [, text, , opts] = callsOf('proxy.send')[0];
    assert.equal(text, 'Fix it');
    assert.equal(opts.autoMode, mode);
    assert.equal(st().chatConfig['cx-/w/p'].autoRoute, mode);
  });

test('a new chat picks by hand when new chats do, and a chat already started carries nothing', async () => {
  set((s: any) => ({ prefs: { ...s.prefs, autoRouteNewChats: null } }));
  await S.sendMessage(null, 'Fix it');
  assert.equal(callsOf('proxy.send')[0][3].autoMode, undefined);
  assert.equal(st().chatConfig['cx-/w/p']?.autoRoute, undefined);
  set((s: any) => ({ prefs: { ...s.prefs, autoRouteNewChats: 'harness' } }));
  await S.sendMessage('cx-/w/p', 'More');
  assert.equal(callsOf('proxy.send').at(-1)![3].autoMode, undefined);
});

test('Global Auto is saved on a new local or remote chat before navigate focuses it (no transient non-Auto frame for limit notices)', async () => {
  const seen: (string | null)[] = [];
  const unsub = S.useStore.subscribe((s: any) => {
    const id = focusedChat(s);
    if (id) seen.push(noticeFamily(id, 'codex', s));
  });
  try {
    set((s: any) => ({ prefs: { ...s.prefs, autoRouteNewChats: 'global' } }));
    assert.equal(await S.sendMessage(null, 'First Global Auto message'), true);
    assert.ok(seen.length > 0);
    assert.ok(
      seen.every((f) => f === null),
      `expected every commit after navigate to see Global Auto, got ${JSON.stringify(seen)}`,
    );

    // remote host chat creation also records Global Auto before navigate
    seen.length = 0;
    impl['acp.startHostAcpThread'] = async () => 'remote-auto-1';
    const hostId = await S.createHostChatThread({ id: 'm1', name: 'Box', path: '/srv/app' });
    assert.equal(hostId, 'remote-auto-1');
    assert.equal(st().chatConfig['remote-auto-1']?.autoRoute, 'global');
    assert.ok(seen.length > 0 && seen.every((f) => f === null));

    // a terminal chat does not inherit autoRouteNewChats
    impl['terminalChats.create'] = async (key: string) => ({
      ok: true,
      view: { key, chatId: key, agent: 'aider', label: 'Aider', cwd: '/w/p', process: 'idle' },
    });
    impl['terminalChats.start'] = async (key: string) => ({
      ok: true,
      view: { key, chatId: key, agent: 'aider', label: 'Aider', cwd: '/w/p', process: 'running' },
    });
    const termId = await S.createChatThread('Shell', { typed: false, terminal: 'aider' });
    assert.ok(termId);
    assert.equal(st().chatConfig[termId]?.autoRoute, undefined);
  } finally {
    unsub();
  }
});
