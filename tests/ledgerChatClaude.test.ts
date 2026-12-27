// A Claude Code chat in the ledger's usage by chat, named through the API main really hands out (electron/harness/claude turnApi): its CLI's title when nobody named it, deleted when Claude Code no longer has it.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fakes, load } from './support/electron-claude.ts';

const require = createRequire(import.meta.url);
const { describeChats } = require('../electron/app/ledgerChats.cjs');

test('the real turn API says a chat’s CLI title, and that a removed one is gone', async () => {
  const t = load();
  const info = mock.method(fakes.sdk, 'getSessionInfo', async (id: string) => (id === 'kept' ? { summary: 'Tidy it' } : undefined));
  const segments = (id: string) => ({ meta: {}, segments: [{ kind: 'claude', nativeId: id.slice('claude:'.length) }] });
  const live = {
    chats: { records: new Map(), record: segments, isDeleted: () => false },
    claudeTurns: { api: t.claude.turnApi },
  };
  const rows = ['claude:kept', 'claude:gone'].map((chat) => ({ chat, in: 1, out: 0, cacheRead: 0, cacheWrite: 0 }));
  try {
    assert.deepEqual((await describeChats(rows, live, [])).chats, {
      'claude:kept': { preview: 'Tidy it' },
      'claude:gone': { deleted: true },
    });
  } finally {
    info.mock.restore();
  }
});
