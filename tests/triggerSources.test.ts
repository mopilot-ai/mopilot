// What a trigger reads through main's own connections: Linear's read-only query with the saved key (and why not, as a reason the watcher acts on), and a scheduled task's summary for a chat naming its trigger.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { createLinear } = require('../electron/platform/linearSource.cjs');
const { summary } = require('../electron/capabilities/tools/scheduledTasks.cjs');

const KEY = `lin_api_${'x'.repeat(40)}`;
const safe = {
  isEncryptionAvailable: () => true,
  encryptString: (s: string) => Buffer.from(s),
  decryptString: (b: Buffer) => b.toString(),
};

test('Linear’s query uses the saved key; none saved, a revoked key and a rate limit each say why', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'linear-q-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  let answer: { status: number; json: unknown } = { status: 200, json: { data: { viewer: { name: 'Me' } } } };
  const sent: any[] = [];
  const fetch = async (_url: string, init: any) => {
    sent.push({ auth: init.headers.Authorization, ...JSON.parse(init.body) });
    return { ok: answer.status < 400, status: answer.status, json: async () => answer.json };
  };
  const l = createLinear({ dir, safe, fetch });
  assert.deepEqual(await l.query('query { issues { nodes { id } } }'), {
    ok: false,
    error: 'Connect Linear in Settings → Connectors first.',
    reason: 'sign-in',
  });
  assert.equal(sent.length, 0);
  assert.equal((await l.connect(KEY)).ok, true);
  answer = { status: 200, json: { data: { issues: { nodes: [] } } } };
  assert.deepEqual(await l.query('Q', { filter: { a: 1 } }), { ok: true, data: { issues: { nodes: [] } } });
  assert.deepEqual(sent.at(-1), { auth: KEY, query: 'Q', variables: { filter: { a: 1 } } });
  answer = { status: 401, json: {} };
  assert.equal((await l.query('Q')).reason, 'sign-in');
  answer = { status: 200, json: { errors: [{ extensions: { code: 'RATELIMITED' } }] } };
  assert.equal((await l.query('Q')).reason, 'rate-limited');
});

test('a chat sees a task’s trigger in words, and a task only an event starts has no schedule or next run', () => {
  const s = summary({ id: 't', name: 'n', status: 'ACTIVE', trigger: { kind: 'github.review-requested', repo: 'a/b' } }, () => {
    throw new Error('no schedule to read');
  });
  assert.equal(s.trigger, 'My review is requested in a/b');
  assert.equal(s.nextRun, null);
  assert.equal(s.schedule, undefined);
  assert.equal('trigger' in summary({ id: 'u', rrule: 'X', status: 'PAUSED' }, () => null), false);
});
