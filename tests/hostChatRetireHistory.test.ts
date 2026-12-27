// A Host's chat deletion removes the chat's switch history file too (host/src/chatRetire.mjs `history`), and a file that stays keeps the record for the retry.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createChatRetire } from '../host/src/chatRetire.mjs';

const require = createRequire(import.meta.url);
const { ChatsStore } = require('../electron/platform/chats.cjs');
const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'host-retire-history-')));
after(() => fs.rmSync(base, { recursive: true, force: true }));

function store(ids: string[]) {
  const dir = fs.mkdtempSync(path.join(base, 'd-'));
  const chats = new ChatsStore(dir, { legacyMirror: false });
  for (const id of ids) assert.equal(chats.ensure(id), true);
  const has = (id: string) => fs.existsSync(path.join(dir, `${encodeURIComponent(id)}.v2`));
  return { chats, has };
}
const families = (calls: string[]) => ({
  acpHost: { remove: (key: string) => calls.push(`acp ${key}`) },
  claude: { claude: { deleteSession: async () => {} } },
  codex: { codex: { threadDelete: async () => {} } },
});

test("a chat's switch history file goes with it, and one that cannot be removed keeps the record for the retry", async () => {
  const id = 'acp:kimi:44444444-4444-4444-8444-444444444444';
  const { chats, has } = store([id]);
  const removed: string[] = [];
  const history = { remove: async (chatId: string) => void removed.push(chatId) };
  await createChatRetire({ chats, ...families([]), history, report: () => {} })(id);
  assert.deepEqual(removed, [id]);
  assert.equal(has(id), false);
  const again = store([id]);
  const failing = { remove: async () => Promise.reject(new Error('disk busy')) };
  await assert.rejects(createChatRetire({ chats: again.chats, ...families([]), history: failing, report: () => {} })(id), /disk busy/);
  assert.equal(again.has(id), true, 'the record stays until the retry removes the file too');
});
