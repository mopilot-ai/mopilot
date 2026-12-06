// MoMo's Claude Code chats keep one tool server name across app restarts (#6243): a new one each run made every resume record the whole tool list again. Only they do, and only with momo.stableToolName on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { keptToolServerName, FILE } = require('../electron/momo/toolServerName.cjs');
const { Registry } = require('../electron/capabilities/contract/registry.cjs');
const { ToolSessions, SERVER_NAME } = require('../electron/capabilities/contract/session.cjs');
const { registerSessionTools } = require('../electron/capabilities/tools/sessions.cjs');
const { prepareSessionTools } = require('../electron/harness/claude/sessionTools.cjs');
const { apartSetters } = require('../electron/harness/claude/isolation.cjs');
const { FLAG_DEFS } = await import('../shared/flagDefs.mjs');
const { resetMomoChats } = require('../electron/momo/chatsReset.cjs');
const { initFlags } = require('../electron/platform/flags.cjs');
const { world } = await import('./support/momoAppWorld.ts');

const flags = (on: boolean) =>
  initFlags({
    file: path.join(os.tmpdir(), 'momo-tool-name-no-flags.json'),
    url: null,
    channel: () => 'stable',
    version: '0.0.0',
    override: { 'momo.stableToolName': on },
  });

const folder = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'momo-tool-name-')), 'momo');
const isMomoChat = (id: string) => id.startsWith('momo');
const kept = (dir: string, o: object = {}) => keptToolServerName({ dir, enabled: () => true, isMomoChat, ...o });

const sdk = {
  tool: (name: string) => ({ name }),
  createSdkMcpServer: ({ name }: any) => ({ name }),
};

/** One run of the app: its own tool sessions, with MoMo's chats isolated and `rule` keeping their name. */
function appRun(rule: ((chatId: string) => string | null) | null) {
  const registry = new Registry();
  registerSessionTools(registry, { orchestrator: { unavailable: null }, owner: (ctx: any) => ctx.chatId });
  const sessions = new ToolSessions();
  const state: any = { sdk: async () => sdk, sageTools: { registry, sessions, enabled: () => true } };
  const setters = apartSetters(state);
  // MoMo's chats and a bot's request chat are isolated; only MoMo's are MoMo's
  setters.setIsolated(isMomoChat);
  setters.alsoIsolate((id: string) => id.startsWith('bot'));
  if (rule) setters.setKeptName(rule);
  return async (chatId: string) => {
    const options: any = {};
    await prepareSessionTools(
      state,
      { takesPluginDirs: () => false },
      '/cli',
      options,
      {},
      { chatId, sessionId: `sess-${chatId}` },
      `claude:${chatId}`,
      () => chatId,
    );
    const names = Object.keys(options.mcpServers).filter((n) => SERVER_NAME.test(n));
    assert.equal(names.length, 1);
    return names[0];
  };
}

test('MoMo’s chats present the same server name in the next app run; coding and bot chats never do', async () => {
  const dir = folder();
  const first = appRun(kept(dir));
  const second = appRun(kept(dir));
  const name = await first('momo-main');
  assert.equal(await second('momo-main'), name);
  assert.equal(await second('momo-routine'), name);
  assert.notEqual(await first('code-1'), name);
  assert.notEqual(await second('code-1'), await first('code-1'));
  assert.notEqual(await second('bot-1'), name);
  assert.equal(fs.readFileSync(path.join(dir, FILE), 'utf8'), name);
  assert.equal(fs.statSync(path.join(dir, FILE)).mode & 0o777, 0o600);
});

test('with the flag off, or no rule set, every run has its own name and nothing is written', async () => {
  const dir = folder();
  const off = () => keptToolServerName({ dir, enabled: () => false, isMomoChat });
  assert.notEqual(await appRun(off())('momo-main'), await appRun(off())('momo-main'));
  assert.notEqual(await appRun(null)('momo-main'), await appRun(null)('momo-main'));
  assert.equal(fs.existsSync(dir), false);
});

test('the flag is read at every call', () => {
  let on = false;
  const rule = kept(folder(), { enabled: () => on });
  assert.equal(rule('momo-main'), null);
  on = true;
  assert.match(rule('momo-main'), SERVER_NAME);
  on = false;
  assert.equal(rule('momo-main'), null);
});

test('a saved file that holds no server name is replaced', () => {
  const dir = folder();
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, FILE), 'sage; rm -rf\n');
  const name = kept(dir)('momo-main');
  assert.match(name, SERVER_NAME);
  assert.equal(kept(dir)('momo-main'), name);
});

test('a name that can’t be saved is not used, so the run falls back to its own', () => {
  const failing = {
    readFileSync: () => {
      throw Object.assign(new Error('none'), { code: 'ENOENT' });
    },
    mkdirSync: () => {},
    writeFileSync: () => {
      throw new Error('disk full');
    },
  };
  assert.equal(kept(folder(), { fs: failing })('momo-main'), null);
});

test('a saved name that can’t be read now is left as it is', () => {
  const dir = folder();
  const name = kept(dir)('momo-main');
  const unreadable = {
    readFileSync: () => {
      throw Object.assign(new Error('too many open files'), { code: 'EMFILE' });
    },
    mkdirSync: () => assert.fail('wrote over a name it could not read'),
    writeFileSync: () => assert.fail('wrote over a name it could not read'),
  };
  assert.equal(kept(dir, { fs: unreadable })('momo-main'), null);
  assert.equal(kept(dir)('momo-main'), name);
});

test('Reset MoMo ends the name: the next MoMo chat gets another, in the same run', async () => {
  const dir = folder();
  const rule = kept(dir);
  const name = rule('momo-main');
  await resetMomoChats({ live: { chatDeletion: {} }, ids: () => [], clear: () => {}, dir, mainChat: { savedId: 'momo-main' } });
  assert.equal(fs.existsSync(path.join(dir, FILE)), false);
  assert.notEqual(rule('momo-main'), name);
});

test('MoMo in the Mac app gives Claude Code the name, for its own chats only, when the flag is on', () => {
  const w = world({ allowed: true });
  w.chats.commit({ id: 'claude:m', segments: [{ kind: 'claude', nativeId: 'm', start: 0, count: null }], meta: { momo: 'main' } });
  flags(false);
  assert.equal(w.claudeKeptName('claude:m'), null);
  flags(true);
  const name = w.claudeKeptName('claude:m');
  assert.match(name, SERVER_NAME);
  assert.equal(fs.readFileSync(path.join(w.root, 'momo', FILE), 'utf8'), name);
  assert.equal(w.claudeKeptName('claude:code'), null);
});

test('the flag ships off', () => {
  assert.equal(FLAG_DEFS.find((f: any) => f.key === 'momo.stableToolName')?.default, false);
});
