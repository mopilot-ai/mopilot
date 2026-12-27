// Every query MoPilot sends to Linear costs less than Linear lets one query cost. The stand-ins for Linear in other tests answer anything, so a list inside a list without page sizes passes there and is refused every time by the real one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { linearCost, LINEAR_MAX_COST } from './support/linearCost.ts';
import { linearEvents } from '../shared/triggers/linearEvents.mjs';

const require = createRequire(import.meta.url);
const { createLinear } = require('../electron/platform/linearSource.cjs');
const { trackerRead } = require('../electron/platform/trackerIssues.cjs');
const { createLinearAsks } = require('../electron/molly/asks/linear.cjs');

const ROOT = path.join(import.meta.dirname, '..');
/** The modules that write a query for Linear; each is asked for all of its queries below. */
const SENDERS = [
  'electron/molly/asks/linear.cjs',
  'electron/platform/linearSource.cjs',
  'electron/platform/trackerIssues.cjs',
  'shared/triggers/linearEvents.mjs',
];
const LINK = 'https://linear.app/acme/issue/ENG-12/dark-mode';

test('the points follow Linear’s own example, and a query that is not whole is refused', () => {
  const example = (page: string) => `query { user(id: "a(b{") { createdIssues${page} { nodes { id title createdAt } } } }`;
  assert.equal(linearCost(example('')), 66);
  assert.equal(linearCost(example('(first: 10)')), 14);
  // the list as it was first written: 50 issues, each with two lists of 50
  const issue = 'identifier labels { nodes { name color } } inverseRelations { nodes { type issue { state { type } } } }';
  assert.ok(linearCost(`query { viewer { assignedIssues(first: 50) { nodes { ${issue} } } } }`) > LINEAR_MAX_COST);
  for (const cut of ['query', 'query($id: String!', 'query { viewer { name }', 'query { issue(id: $id'])
    assert.throws(() => linearCost(cut), /Not a whole query/);
});

test('each query to Linear stays under what one query may cost', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'linear-cost-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const sent = new Set<string>();
  const issue = {
    id: 'i1',
    identifier: 'ENG-12',
    title: 'Dark mode',
    url: LINK,
    state: { name: 'Todo' },
    team: { states: { nodes: [{ id: 's1', name: 'Done' }] } },
  };
  const none = { nodes: [] };
  const data = {
    viewer: { name: 'Mia', assignedIssues: none, createdIssues: none },
    issue,
    issues: none,
    comments: none,
    commentCreate: { success: true },
    issueUpdate: { success: true },
  };
  const linear = createLinear({
    dir: path.join(dir, 'linear'),
    safe: { isEncryptionAvailable: () => true, encryptString: (s: string) => Buffer.from(s), decryptString: (b: Buffer) => b.toString() },
    fetch: async (_url: string, init: { body: string }) => {
      sent.add(JSON.parse(init.body).query);
      return { ok: true, status: 200, json: async () => ({ data }) };
    },
  });
  const asked: { ok: boolean }[] = [
    await linear.connect(`lin_api_${'x'.repeat(40)}`),
    await linear.find('ENG-12'),
    await linear.find('ENG-12', { withText: true }),
    await linear.states('ENG-12'),
    await linear.comment('ENG-12', 'Hi'),
    await linear.setState('ENG-12', 'Done'),
    await trackerRead('linear', 'list', linear, 'assigned'),
    await trackerRead('linear', 'list', linear, 'created'),
    await trackerRead('linear', 'read', linear, LINK),
    await linearEvents(linear.query, { kind: 'linear.issue-assigned' } as any),
  ];
  assert.deepEqual(
    asked.map((r) => r.ok),
    asked.map(() => true),
    'every call got its answer, so each sent its query',
  );
  await createLinearAsks({ linear: () => linear, now: () => 0 }).read(null);
  assert.equal(sent.size, 12);
  for (const query of sent) assert.ok(linearCost(query) < LINEAR_MAX_COST, `${linearCost(query)} points: ${query}`);
});

test('no other module writes a query for Linear: a new one is asked for its queries above', () => {
  const files = ['electron', 'shared', 'host/src'].flatMap((dir) =>
    fs
      .readdirSync(path.join(ROOT, dir), { recursive: true, encoding: 'utf8' })
      .filter((f) => /\.[cm]js$/.test(f) && !f.includes('node_modules'))
      .map((f) => `${dir}/${f}`),
  );
  const found = files.filter((f) => {
    const text = fs.readFileSync(path.join(ROOT, f), 'utf8');
    return /['"`](?:query|mutation)\s*[({]/.test(text) && /linear/i.test(text);
  });
  assert.deepEqual(found.sort(), SENDERS);
});
