// A Claude Code edit-and-resend with Keep files (electron/harness/claude/sessions.cjs rewind, `chat.rewindKeepFiles`): the conversation goes back to before the message and its process is replaced, and the query is never asked to restore files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire, registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sage-claude-keep-'));
fs.writeFileSync(
  path.join(tmp, 'electron.cjs'),
  `module.exports = { app: { getPath: () => ${JSON.stringify(tmp)} }, safeStorage: { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from('enc:' + s), decryptString: (b) => String(b).slice(4) } };`,
);
fs.writeFileSync(
  path.join(tmp, 'sdk.mjs'),
  'export const query = (args) => globalThis.__fakeQuery(args);\nexport const getSessionMessages = async () => [];',
);
const fakes: Record<string, string> = { electron: 'electron.cjs', '@anthropic-ai/claude-agent-sdk': 'sdk.mjs' };
registerHooks({
  resolve: (specifier, context, next) =>
    fakes[specifier] ? { url: pathToFileURL(path.join(tmp, fakes[specifier])).href, shortCircuit: true } : next(specifier, context),
});

const rewinds: { uuid: string; dryRun: boolean }[] = [];
(globalThis as any).__fakeQuery = () => {
  let closed = false;
  let wake = () => {};
  return {
    close() {
      closed = true;
      wake();
    },
    async interrupt() {},
    async rewindFiles(uuid: string, o: { dryRun?: boolean }) {
      rewinds.push({ uuid, dryRun: !!o?.dryRun });
      return { canRewind: true, filesChanged: ['/repo/f.txt'] };
    },
    async *[Symbol.asyncIterator]() {
      while (!closed) await new Promise<void>((r) => (wake = r));
    },
  };
};

test('Keep files goes back in the conversation, replaces the process and restores no file', async () => {
  const cfg = path.join(tmp, 'claude-config');
  process.env.CLAUDE_CONFIG_DIR = cfg;
  fs.mkdirSync(path.join(cfg, 'projects', 'x'), { recursive: true });
  const lines = [
    { type: 'user', uuid: 'p1', parentUuid: null },
    { type: 'assistant', uuid: 'a1', parentUuid: 'p1' },
    { type: 'file-history-snapshot', messageId: 'p2', snapshot: {}, isSnapshotUpdate: false },
    { type: 'user', uuid: 'p2', parentUuid: 'a1' },
  ];
  fs.writeFileSync(path.join(cfg, 'projects', 'x', 'kf.jsonl'), lines.map((r) => JSON.stringify(r)).join('\n'));
  const claude = createRequire(import.meta.url)('../electron/harness/claude/index.cjs').createClaudeHarness();
  claude.timing.retireMs = 50;
  const handlers = new Map<string, (...a: any[]) => any>();
  const events: any[] = [];
  claude.register(
    { handle: (name: string, fn: (...a: any[]) => any) => handlers.set(name, fn) },
    (channel: string, evt: any) => channel === 'claude:event' && events.push(evt),
  );
  const call = (name: string, ...args: any[]) => handlers.get(name)!({}, ...args);
  const opts = { bin: process.execPath, sessionId: 'kf', resume: true, cwd: tmp, account: 'default' };
  const key = 'claude:kf';
  assert.deepEqual((await call('claude:rewind', key, opts, 'p2', true)).filesChanged, ['/repo/f.txt']);
  assert.equal((await call('claude:rewind', key, opts, 'p2', false, true)).canRewind, true);
  assert.deepEqual(rewinds, [{ uuid: 'p2', dryRun: true }]);
  assert.deepEqual(
    events.filter((e) => e.kind === 'rewound').map((e) => e.key),
    [key],
  );
});
