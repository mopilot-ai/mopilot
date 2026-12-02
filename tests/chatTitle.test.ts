// A chat's name owned by the stable chat id across harnesses (#5929, electron/session/chatTitle.cjs, app/chatTitles.cjs): a
// rename reaches every session behind the chat, and a switch in either direction gives the new session the chat's name.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createChatTitles } = require('../electron/session/chatTitle.cjs');
const { appChatTitles } = require('../electron/app/chatTitles.cjs');
const { recentIgnored, clearIgnored } = require('../electron/ignored.cjs');

type Seg = { kind: string; nativeId: string };

/** Fake harnesses that keep each session's name by its key, and the chats' segments. */
function rig(chats: Record<string, Seg[]>, names: Record<string, string> = {}) {
  const calls: string[] = [];
  const fail = new Set<string>();
  const unreadable = new Set<string>();
  const family = (tag: string) => ({
    rename: async (t: any, name: string) => {
      calls.push(`${tag} ${t.key} ${name}`);
      if (fail.has(t.key)) throw new Error(`${t.key} refused`);
      names[t.key] = name;
    },
    read: async (t: any) => {
      if (unreadable.has(t.key)) throw new Error(`${t.key} unreadable`);
      return names[t.key] ?? null;
    },
  });
  const titles = createChatTitles({
    record: (id: string) => (chats[id] ? { segments: chats[id] } : undefined),
    families: { codex: family('codex'), claude: family('claude'), acp: family('acp') },
  });
  return { titles, calls, names, fail, unreadable };
}

const CODEX = { kind: 'codex', nativeId: '01a21f32-3149-7660-84f0-81de7e40feea' };
const CLAUDE = { kind: 'claude', nativeId: '34b2fa7c-97c0-40e2-95d1-e4e5e0d5aa36' };
const ACP = { kind: 'acp:gemini', nativeId: 'g1' };

test('a rename reaches every session behind a switched chat, each once, on its own harness (the repro: Codex, then Claude)', async () => {
  const r = rig({ chat: [CODEX, CLAUDE, CODEX] });
  await r.titles.rename('chat', 'Marketing自动化');
  assert.deepEqual(r.calls, [`codex ${CODEX.nativeId} Marketing自动化`, `claude claude:${CLAUDE.nativeId} Marketing自动化`]);
  assert.equal(await r.titles.nameOf('chat'), 'Marketing自动化');
});

test('a session that refuses the name does not stop the others: the refusals are answered, and only none taking it throws', async () => {
  const r = rig({ chat: [CODEX, CLAUDE, ACP] });
  r.fail.add(CODEX.nativeId);
  r.fail.add('acp:gemini:g1');
  assert.deepEqual(await r.titles.rename('chat', 'New'), { failed: [`${CODEX.nativeId} refused`, 'acp:gemini:g1 refused'] });
  assert.equal(r.calls.length, 3);
  assert.equal(r.names[`claude:${CLAUDE.nativeId}`], 'New');
  r.fail.add(`claude:${CLAUDE.nativeId}`);
  await assert.rejects(r.titles.rename('chat', 'None'), new RegExp(`${CODEX.nativeId} refused`));
});

test('an unknown chat is refused, and a session no harness here can name is a refusal of its own', async () => {
  const r = rig({ odd: [{ kind: 'mystery', nativeId: 'm' }, CLAUDE], lone: [{ kind: 'mystery', nativeId: 'm' }] });
  await assert.rejects(r.titles.rename('gone', 'x'), /not known/);
  assert.deepEqual(await r.titles.rename('odd', 'Named'), { failed: ["A mystery session can't be renamed here."] });
  assert.deepEqual(r.calls, [`claude claude:${CLAUDE.nativeId} Named`]);
  await assert.rejects(r.titles.rename('lone', 'Named'), /can't be renamed here/);
  assert.equal(await r.titles.nameOf('gone'), null);
});

test("the chat's name is its first session's, else the newest a later one has; blank, unreadable and nameless ones are passed over", async () => {
  const later = { kind: 'claude', nativeId: 'later' };
  const r = rig({ chat: [CODEX, CLAUDE, later] }, { [CODEX.nativeId]: '  First  ' });
  assert.equal(await r.titles.nameOf('chat'), 'First');
  r.names[CODEX.nativeId] = '   ';
  r.names[`claude:${CLAUDE.nativeId}`] = 'Older';
  r.names['claude:later'] = 'Newest';
  assert.equal(await r.titles.nameOf('chat'), 'Newest');
  clearIgnored();
  r.unreadable.add('claude:later');
  assert.equal(await r.titles.nameOf('chat'), 'Older');
  assert.ok(recentIgnored().some((e: any) => /read a chat's name/.test(e.context)));
  // a harness that keeps no name of its own
  const bare = createChatTitles({ record: () => ({ segments: [CODEX] }), families: { codex: { rename: async () => {} } } });
  assert.equal(await bare.nameOf('chat'), null);
});

test('a switch Codex → Claude gives the Claude session the name the chat had on Codex', async () => {
  const r = rig({ chat: [CODEX, CLAUDE] }, { [CODEX.nativeId]: 'Marketing自动化' });
  await r.titles.carry('chat');
  assert.deepEqual(r.calls, [`claude claude:${CLAUDE.nativeId} Marketing自动化`]);
});

test('a switch Claude → Codex, and on to an ACP agent, carries the name each time', async () => {
  const claudeFirst = { kind: 'claude', nativeId: 'c0' };
  const codexNext = { kind: 'codex', nativeId: 'x1' };
  const chats: Record<string, Seg[]> = { chat: [claudeFirst, codexNext] };
  const r = rig(chats, { 'claude:c0': 'Release notes' });
  await r.titles.carry('chat');
  assert.equal(r.names.x1, 'Release notes');
  chats.chat = [claudeFirst, codexNext, ACP];
  await r.titles.carry('chat');
  assert.equal(r.names['acp:gemini:g1'], 'Release notes');
});

test('going back to a session the chat used before brings the name the chat was given since, not the one that session kept', async () => {
  // renamed in Claude Code itself while the chat ran there: the Codex thread it returns to takes that name
  const r = rig({ chat: [CODEX, CLAUDE, CODEX] }, { [CODEX.nativeId]: 'Old', [`claude:${CLAUDE.nativeId}`]: 'Renamed on Claude' });
  await r.titles.carry('chat');
  assert.deepEqual(r.calls, [`codex ${CODEX.nativeId} Renamed on Claude`]);
});

test('nothing is written when the chat has one session, no name, or the session has the name already', async () => {
  const r = rig({ one: [CODEX], none: [CODEX, CLAUDE], same: [CODEX, CLAUDE] }, {});
  await r.titles.carry('one');
  await r.titles.carry('none');
  await r.titles.carry('missing');
  r.names[CODEX.nativeId] = 'Same';
  r.names[`claude:${CLAUDE.nativeId}`] = 'Same';
  await r.titles.carry('same');
  assert.deepEqual(r.calls, []);
  // the current session's harness can't be named here
  const mystery = createChatTitles({
    record: () => ({ segments: [CODEX, { kind: 'mystery', nativeId: 'm' }] }),
    families: { codex: { rename: async () => assert.fail('not this one'), read: async () => 'Named' } },
  });
  await mystery.carry('chat');
});

test('a carry that fails is noted, never thrown: the switch already happened', async () => {
  const r = rig({ chat: [CODEX, CLAUDE] }, { [CODEX.nativeId]: 'Name' });
  r.fail.add(`claude:${CLAUDE.nativeId}`);
  clearIgnored();
  await r.titles.carry('chat');
  assert.ok(recentIgnored().some((e: any) => /session it moved to/.test(e.context)));
});

test("the app's families name and read each harness's session the way main's adapters do", async () => {
  const seen: any[] = [];
  const live: any = {
    chats: {
      records: new Map([
        ['chat', { segments: [CODEX, CLAUDE, ACP, { kind: 'terminal:claude', nativeId: 't1' }] }],
        ['unread', { segments: [{ kind: 'codex', nativeId: 'cold' }] }],
      ]),
    },
    codex: {
      meta: new Map([[CODEX.nativeId, { name: 'From meta' }]]),
      threadRead: async (id: string) => (seen.push(['threadRead', id]), { thread: { name: id === 'cold' ? 'From disk' : '' } }),
      threadRename: async (id: string, name: string) => seen.push(['codex', id, name]),
    },
    claudeTurns: {
      api: {
        rename: async (id: string, name: string) => seen.push(['claude', id, name]),
        userTitle: async (id: string) => (id === CLAUDE.nativeId ? 'Claude name' : null),
      },
    },
    acpHost: {
      rename: (key: string, name: string, auto: boolean) => seen.push(['acp', key, name, auto]),
      titleOf: async (key: string) => (key === 'acp:gemini:g1' ? { t: 'title', name: 'Agent name' } : null),
    },
    terminalChats: { rename: (key: string, name: string) => (seen.push(['terminal', key, name]), key === 'terminal:claude:t1') },
  };
  const titles = appChatTitles(live);
  await titles.rename('chat', 'All');
  assert.deepEqual(seen, [
    ['codex', CODEX.nativeId, 'All'],
    ['claude', CLAUDE.nativeId, 'All'],
    ['acp', 'acp:gemini:g1', 'All', false],
    ['terminal', 'terminal:claude:t1', 'All'],
  ]);
  assert.equal(await titles.nameOf('chat'), 'From meta');
  assert.equal(await titles.nameOf('unread'), 'From disk');
  live.codex.meta.clear();
  live.codex.threadRead = async () => null;
  // Codex has none now: the newest later session's, the terminal's (none), then the agent's
  assert.equal(await titles.nameOf('chat'), 'Agent name');
  live.acpHost.titleOf = async () => null;
  assert.equal(await titles.nameOf('chat'), 'Claude name');
  // a terminal chat that is gone is a refusal, with the code the session tools answer by
  live.terminalChats.rename = () => false;
  assert.deepEqual((await titles.rename('chat', 'Again')).failed, ['That terminal chat is gone.']);
  delete live.terminalChats;
  live.chats.records.set('tm', { segments: [{ kind: 'terminal:claude', nativeId: 't1' }] });
  await assert.rejects(titles.rename('tm', 'Again'), (e: any) => e.code === 'not_found');
  // no chat store yet
  assert.equal(await appChatTitles({}).nameOf('chat'), null);
});

test("the window's rename (chats:rename) names every session behind the chat through main", async () => {
  const { register } = require('../electron/app/ipc/chats.cjs');
  const handlers = new Map<string, (...a: any[]) => any>();
  const seen: any[] = [];
  register(
    { handle: (name: string, fn: any) => handlers.set(name, fn) },
    {
      readState: () => ({}),
      registerChats: () => ({ patchPrefs: () => true }),
      STATE_FILE: () => '/nonexistent/ui-state.json',
      broadcastExcept: () => {},
      buildMenu: () => {},
      broadcastAll: () => {},
      zoom: { set: () => false },
      live: {
        chats: { records: new Map([['cx1', { segments: [CODEX, CLAUDE] }]]) },
        menuKeybindings: {},
        codex: { threadRename: async (id: string, name: string) => seen.push(['codex', id, name]) },
        claudeTurns: { api: { rename: async (id: string, name: string) => seen.push(['claude', id, name]) } },
      },
    },
  );
  await handlers.get('chats:rename')!({}, 'cx1', 'Marketing自动化');
  assert.deepEqual(seen, [
    ['codex', CODEX.nativeId, 'Marketing自动化'],
    ['claude', CLAUDE.nativeId, 'Marketing自动化'],
  ]);
  await assert.rejects(handlers.get('chats:rename')!({}, 'nobody', 'x'), /not known/);
});

test("a Claude Code session's shown title (its name, else its CLI's own) names its Remote Control link: trimmed, or none", async () => {
  const { createTranscripts } = require('../electron/harness/claude/transcripts.cjs');
  const infos: Record<string, any> = {
    named: { customTitle: '  Marketing自动化 ' },
    blank: { customTitle: '  ' },
    odd: { customTitle: 7 },
  };
  const transcripts = createTranscripts({ sdk: async () => ({ getSessionInfo: async (id: string) => infos[id] }) }, null);
  assert.equal(await transcripts.shownTitle('named'), 'Marketing自动化');
  for (const id of ['blank', 'odd', 'missing']) assert.equal(await transcripts.shownTitle(id), null, id);
});

test("the controller's carry, as main wires it, names the Claude Code session a Codex chat moved to", async () => {
  const { carryName } = require('../electron/app/chatTitles.cjs');
  const seen: any[] = [];
  const live: any = {
    chats: { records: new Map([['chat', { segments: [CODEX, CLAUDE] }]]) },
    codex: { meta: new Map([[CODEX.nativeId, { name: 'Marketing自动化' }]]) },
    claudeTurns: { api: { rename: async (id: string, name: string) => seen.push([id, name]), userTitle: async () => null } },
  };
  await carryName(live)('chat');
  assert.deepEqual(seen, [[CLAUDE.nativeId, 'Marketing自动化']]);
});
