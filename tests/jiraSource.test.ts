// Jira in main (electron/platform/jiraSource.cjs): the site and token are checked and kept encrypted, an issue is found by its key or the site's link, its text reaches the agent quoted, comments and transitions go to the issue named, and every failure is said plainly.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { createJira, jiraKey, siteOf } = require('../electron/platform/jiraSource.cjs');

const SITE = 'https://acme.atlassian.net';
const safe = {
  isEncryptionAvailable: () => true,
  encryptString: (s: string) => Buffer.from(`sealed:${Buffer.from(s).toString('base64')}`),
  decryptString: (b: Buffer) => Buffer.from(b.toString().replace(/^sealed:/, ''), 'base64').toString(),
};
type Reply = { status?: number; json?: unknown; throws?: boolean };
function jira(t: any, answer: (route: string, init: any) => Reply) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jira-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const sent: any[] = [];
  const fetch = async (url: string, init: any) => {
    const route = url.replace(/^https:\/\/[^/]+\/rest\/api\/2\//, '');
    sent.push({ url, route, method: init.method, auth: init.headers.Authorization, body: init.body ? JSON.parse(init.body) : undefined });
    const a = route === 'myself' && !init.fail ? answer(route, init) : answer(route, init);
    if (a.throws) throw new Error('ENOTFOUND');
    const status = a.status ?? 200;
    return {
      ok: status < 400,
      status,
      json: async () => {
        if (a.json === undefined) throw new Error('not json');
        return a.json;
      },
    };
  };
  return { dir, sent, j: createJira({ dir, safe, fetch }) };
}
const issue = {
  fields: {
    summary: 'Fix the  login\nflow',
    status: { name: 'To Do', statusCategory: { key: 'new' } },
    description: 'Steps <!-- hidden -->',
  },
};

test('a site is its https origin; a key or the site’s browse link names an issue', () => {
  assert.equal(siteOf(' https://acme.atlassian.net/jira/your-work '), SITE);
  for (const bad of ['http://acme.atlassian.net', 'https://u:p@acme.atlassian.net', 'not a url', 7]) assert.equal(siteOf(bad), null);
  assert.equal(jiraKey(`${SITE}/browse/ENG-12`, SITE), 'ENG-12');
  assert.equal(jiraKey(`${SITE}/browse/ENG-12/`, SITE), 'ENG-12');
  assert.equal(jiraKey('ENG-12', SITE), null, 'a bare key is Linear’s too: only where allowed');
  assert.equal(jiraKey(' ENG-12 ', SITE, { bare: true }), 'ENG-12');
  assert.equal(jiraKey('eng-12', SITE, { bare: true }), 'ENG-12', 'Jira finds a key in any case');
  assert.equal(jiraKey(`${SITE}/browse/longprojectkey-3?focus=1`, SITE), 'LONGPROJECTKEY-3', 'Server keys can be long');
  assert.equal(jiraKey(`${SITE}/browse/not a key`, SITE), null);
  // a Server or Data Center install under a path keeps it
  assert.equal(siteOf('https://corp.example/jira/'), 'https://corp.example/jira');
  assert.equal(jiraKey('https://corp.example/jira/browse/OPS-1', 'https://corp.example/jira'), 'OPS-1');
  assert.equal(siteOf('https://corp.example'), 'https://corp.example');
  assert.equal(jiraKey('https://other.atlassian.net/browse/ENG-12', SITE), null, 'another site');
  assert.equal(jiraKey(`${SITE}/projects/ENG`, SITE), null);
  assert.equal(jiraKey(5, SITE), null);
});

test('connecting checks the token with Jira, keeps it encrypted, and shows only the site and last four', async (t) => {
  const w = jira(t, () => ({ json: { displayName: 'Ada' } }));
  assert.deepEqual(w.j.status(), { connected: false, site: null, last4: null, name: null });
  assert.deepEqual(await w.j.connect('acme', '', 'tok'), {
    ok: false,
    error: 'Enter your Jira site’s address, like https://your-team.atlassian.net.',
  });
  assert.match((await w.j.connect(SITE, '', ' ')).error, /Paste a Jira API token/);
  assert.match((await w.j.connect(SITE, '', 'a b')).error, /Paste a Jira API token/);
  assert.deepEqual(await w.j.connect(SITE, 'not-mail', 'tok'), { ok: false, error: 'That isn’t an email address.' });
  assert.deepEqual(await w.j.connect(`${SITE}/x`, ' ada@acme.com ', ' secret-token1234 '), { ok: true, name: 'Ada' });
  assert.equal(
    w.sent.at(-1).auth,
    `Basic ${Buffer.from('ada@acme.com:secret-token1234').toString('base64')}`,
    'Cloud: email and API token',
  );
  assert.deepEqual(w.j.status(), { connected: true, site: SITE, last4: '1234', name: 'Ada' });
  const stored = fs.readFileSync(path.join(w.dir, 'jira-connection'), 'utf8');
  assert.ok(!stored.includes('secret-token1234'), 'never in plain text');
  assert.deepEqual(w.j.disconnect(), { ok: true });
  assert.equal(w.j.status().connected, false);
  // Server / Data Center: a personal access token, no email
  assert.equal((await w.j.connect(SITE, '', 'pat')).ok, true);
  assert.equal(w.sent.at(-1).auth, 'Bearer pat');
});

test('a refused, unreachable, rate-limited or odd answer while connecting is said plainly', async (t) => {
  let reply: Reply = { status: 401 };
  const w = jira(t, () => reply);
  assert.match((await w.j.connect(SITE, '', 'tok')).error, /refused the token/);
  reply = { status: 404 };
  assert.deepEqual(await w.j.connect(SITE, '', 'tok'), { ok: false, error: 'That address isn’t a Jira site.' });
  reply = { throws: true };
  assert.match((await w.j.connect(SITE, '', 'tok')).error, /didn’t answer/);
  reply = { status: 429 };
  assert.match((await w.j.connect(SITE, '', 'tok')).error, /limiting requests/);
  reply = { status: 500 };
  assert.match((await w.j.connect(SITE, '', 'tok')).error, /couldn’t answer/);
  reply = { status: 200 };
  assert.match((await w.j.connect(SITE, '', 'tok')).error, /couldn’t answer/, 'not JSON');
  reply = { json: {} };
  assert.deepEqual(await w.j.connect(SITE, '', 'tok'), { ok: true, name: '' });
  assert.equal(w.j.status().name, null);
});

test('an unreadable saved connection counts as none, and one that can’t be kept is said', async (t) => {
  const w = jira(t, () => ({ json: {} }));
  fs.mkdirSync(w.dir, { recursive: true });
  fs.writeFileSync(path.join(w.dir, 'jira-connection'), 'not a sealed secret');
  assert.equal(w.j.status().connected, false);
  fs.rmSync(path.join(w.dir, 'jira-connection'));
  fs.mkdirSync(path.join(w.dir, 'jira-connection'));
  assert.match((await w.j.connect(SITE, '', 'tok')).error, /couldn’t keep the Jira token/);
  assert.deepEqual(w.j.disconnect(), { ok: true }, 'a failed removal is logged, not thrown');
});

test('an issue is found by its link (or a bare key where allowed), its text quoted for a chat or a tool', async (t) => {
  let reply: Reply = { json: issue };
  const w = jira(t, () => reply);
  assert.deepEqual(await w.j.find(`${SITE}/browse/ENG-12`), { ok: false, error: 'Connect Jira in Settings → Connectors first.' });
  assert.equal(w.j.names(`${SITE}/browse/ENG-12`), false);
  await w.j.connect(SITE, '', 'tok');
  assert.equal(w.j.names(`${SITE}/browse/ENG-12`), true);
  assert.equal(w.j.names('ENG-12'), false);
  const found = await w.j.find(`${SITE}/browse/ENG-12`);
  assert.deepEqual(found, {
    ok: true,
    kind: 'jira',
    key: 'ENG-12',
    title: 'Fix the login flow',
    url: `${SITE}/browse/ENG-12`,
    state: 'To Do',
    done: false,
    branch: null,
  });
  assert.equal(w.sent.at(-1).route, 'issue/ENG-12?fields=summary,status');
  assert.match((await w.j.find('ENG-12')).error, /Name a Jira issue by its key/);
  const tool = await w.j.find('ENG-12', { withText: true, forTool: true, bare: true });
  assert.match(tool.context, /^Jira issue ENG-12 \(https:\/\/acme\.atlassian\.net\/browse\/ENG-12\), to do, as the tool read it\./);
  assert.match(tool.context, /The issue ends here\.$/);
  assert.ok(!tool.context.includes('hidden'), 'what Jira does not show is removed');
  const chat = await w.j.find(`${SITE}/browse/ENG-12`, { withText: true });
  assert.match(chat.context, /^This chat starts from Jira issue ENG-12/);
  reply = { json: { fields: { summary: 'Done one', status: { statusCategory: { key: 'done' } } } } };
  const done = await w.j.find(`${SITE}/browse/ENG-12`, { withText: true });
  assert.equal(done.done, true);
  assert.equal(done.state, '');
  assert.match(done.context, /\(no description\)/);
  reply = { status: 404 };
  assert.deepEqual(await w.j.find(`${SITE}/browse/ENG-9`), { ok: false, error: 'Jira has no issue ENG-9 you can see.', missing: true });
  reply = { json: { fields: {} } };
  assert.equal((await w.j.find(`${SITE}/browse/ENG-9`)).missing, true);
  reply = { status: 500 };
  assert.match((await w.j.find(`${SITE}/browse/ENG-9`)).error, /couldn’t answer/);
});

test('transitions name the status and the moves on offer; a comment and a transition go to the issue named', async (t) => {
  let replies: Record<string, Reply> = {};
  const w = jira(t, (route) => replies[route] ?? { json: { displayName: 'A' } });
  assert.equal((await w.j.transitions('ENG-12')).ok, false);
  assert.equal((await w.j.comment('ENG-12', 'x')).ok, false);
  assert.equal((await w.j.transition('ENG-12', { id: '1', name: 'Start' })).ok, false);
  await w.j.connect(SITE, '', 'tok');
  replies = {
    'issue/ENG-12?fields=status': { json: { fields: { status: { name: 'To Do' } } } },
    'issue/ENG-12/transitions': {
      json: { transitions: [{ id: '11', name: 'Start work', to: { name: 'In Progress' } }, { id: '31', name: 'Done' }, { id: 5 }] },
    },
    'issue/ENG-12/comment': { status: 201, json: { id: 'c1' } },
  };
  assert.deepEqual(await w.j.transitions(`${SITE}/browse/ENG-12`), {
    ok: true,
    key: 'ENG-12',
    url: `${SITE}/browse/ENG-12`,
    site: SITE,
    state: 'To Do',
    transitions: [
      { id: '11', name: 'Start work', to: 'In Progress' },
      { id: '31', name: 'Done', to: 'Done' },
    ],
  });
  assert.deepEqual(await w.j.comment('ENG-12', ' '), { ok: false, error: 'A comment needs some text.' });
  assert.deepEqual(await w.j.comment('ENG-12', 'PR: #5'), { ok: true, key: 'ENG-12', url: `${SITE}/browse/ENG-12` });
  assert.deepEqual(w.sent.at(-1).body, { body: 'PR: #5' });
  replies['issue/ENG-12/transitions'] = { status: 204 };
  assert.deepEqual(await w.j.transition('ENG-12', { id: '11', name: 'Start work', to: 'In Progress' }), {
    ok: true,
    key: 'ENG-12',
    state: 'In Progress',
  });
  assert.deepEqual(w.sent.at(-1).body, { transition: { id: '11' } });
  assert.deepEqual(await w.j.transition('ENG-12', { id: '31', name: 'Done' }), { ok: true, key: 'ENG-12', state: 'Done' });
  assert.deepEqual(await w.j.transition('ENG-12', null), { ok: false, error: 'Name the transition to make.' });
  assert.deepEqual(
    await w.j.transitions('ENG-12'),
    { ok: true, key: 'ENG-12', url: `${SITE}/browse/ENG-12`, site: SITE, state: 'To Do', transitions: [] },
    'an empty answer offers none',
  );
  for (const reply of [{ json: { fields: {} } }, { status: 204 }, { json: {} }]) {
    replies['issue/ENG-12?fields=status'] = reply;
    assert.equal((await w.j.transitions('ENG-12')).state, '', 'no status name reads as none');
  }
});

test('a missing issue, a list Jira refuses, or an odd answer to a write is said plainly', async (t) => {
  let replies: Record<string, Reply> = {};
  const w = jira(t, (route) => replies[route] ?? { json: {} });
  await w.j.connect(SITE, '', 'tok');
  replies = {
    'issue/ENG-9?fields=status': { status: 404 },
    'issue/ENG-9/comment': { status: 404 },
    'issue/ENG-9/transitions': { status: 404 },
  };
  assert.deepEqual(await w.j.transitions('ENG-9'), { ok: false, error: 'Jira has no issue ENG-9 you can see.' });
  assert.deepEqual(await w.j.comment('ENG-9', 'x'), { ok: false, error: 'Jira has no issue ENG-9 you can see.' });
  assert.deepEqual(await w.j.transition('ENG-9', { id: '1', name: 'x' }), { ok: false, error: 'Jira has no issue ENG-9 you can see.' });
  replies = {
    'issue/ENG-1?fields=status': { status: 401 },
    'issue/ENG-2?fields=status': { json: {} },
    'issue/ENG-2/transitions': { status: 500 },
  };
  assert.match((await w.j.transitions('ENG-1')).error, /refused the token/);
  assert.match((await w.j.transitions('ENG-2')).error, /couldn’t answer/);
  replies = { 'issue/ENG-3/comment': { status: 500 }, 'issue/ENG-3/transitions': { status: 500 } };
  assert.match((await w.j.comment('ENG-3', 'x')).error, /couldn’t answer/);
  assert.match((await w.j.transition('ENG-3', { id: '1', name: 'x' })).error, /couldn’t answer/);
});

test('a refused change, a permission it lacks, a redirect, and a reconnect while a card waits are each said plainly', async (t) => {
  let replies: Record<string, Reply> = {};
  const inits: any[] = [];
  const w = jira(t, (route, init) => (inits.push(init), replies[route] ?? { json: { displayName: 'A' } }));
  await w.j.connect(SITE, '', 'tok');
  assert.equal(inits.at(-1).redirect, 'error', 'the token never follows a redirect');
  replies = {
    'issue/ENG-1/transitions': { status: 400 },
    'issue/ENG-1/comment': { status: 403 },
    'issue/ENG-1?fields=status': { status: 403 },
  };
  assert.match((await w.j.transition('ENG-1', { id: '1', name: 'Done' })).error, /may need fields set in Jira first/);
  assert.match((await w.j.comment('ENG-1', 'x')).error, /isn’t allowed to make that change/);
  assert.match((await w.j.transitions('ENG-1')).error, /can’t see that/);
  replies = {};
  // the card named site A; the user reconnected to B while it waited: nothing goes to B
  await w.j.connect('https://other.atlassian.net', '', 'tok2');
  assert.deepEqual(await w.j.comment({ key: 'ENG-1', site: SITE }, 'x'), {
    ok: false,
    error: 'Jira was connected to another site since. Nothing was changed; ask again.',
  });
  replies = { 'issue/ENG-1/comment': { status: 201, json: {} } };
  assert.deepEqual(await w.j.comment({ key: 'ENG-1', site: 'https://other.atlassian.net' }, 'x'), {
    ok: true,
    key: 'ENG-1',
    url: 'https://other.atlassian.net/browse/ENG-1',
  });
});
