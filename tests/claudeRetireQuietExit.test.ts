// A Claude Code process MoPilot ends on purpose (electron/harness/claude/sessionLifetime.cjs retire: new credentials,
// archive, the idle cap) ends its chat quietly whatever its exit code; one that dies on its own still reports the error.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakes, load, fakeBin, flush, lastQuery } from './support/electron-claude.ts';

const exited = () => new Error('Claude Code process exited with code 143');
const ends = (t: any, key: string, from: number) =>
  t.events
    .slice(from)
    .filter((e: any) => e.key === key && (e.kind === 'closed' || e.kind === 'error'))
    .map((e: any) => e.kind);

test('a retired process that exits non-zero closes its chat without an error', async () => {
  const t = load();
  fakes.onQuery = () => {};
  const key = 'claude:retired-exit';
  await t.claude.send(key, { bin: fakeBin('review/claude'), sessionId: 'retired-exit' }, { role: 'user', content: 'hi' });
  await flush();
  const q = lastQuery();
  // the CLI killed after its grace period: the SDK's stream ends with the exit code
  q.close = () => q.end(exited());
  const from = t.events.length;
  await t.claude.retire(key, 0);
  await flush();
  assert.deepEqual(ends(t, key, from), ['closed']);
});

test('a process that dies on its own still reports the error', async () => {
  const t = load();
  fakes.onQuery = () => {};
  const key = 'claude:crashed';
  await t.claude.send(key, { bin: fakeBin('review/claude'), sessionId: 'crashed' }, { role: 'user', content: 'hi' });
  await flush();
  const from = t.events.length;
  lastQuery().end(exited());
  await flush();
  assert.deepEqual(ends(t, key, from), ['error']);
});
