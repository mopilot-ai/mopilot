// The Issues page's reads in main: GitHub's through its provider (electron/platform/codeHost/github/issues.cjs), Linear's and Jira's through their connections (electron/platform/trackerIssues.cjs, jiraSource.cjs read), and the IPC that picks between them behind the flag.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { listIssues, readIssuePage, LIMIT } = require('../electron/platform/codeHost/github/issues.cjs');
const { trackerRead } = require('../electron/platform/trackerIssues.cjs');
const { createJira } = require('../electron/platform/jiraSource.cjs');
const { setLinear, setJira } = require('../electron/platform/startSource.cjs');
const { registerCodePages } = require('../electron/app/ipc/codePages.cjs');

const URL_ = 'https://github.com/Acme/Demo/issues/31';
const raw = (more: Record<string, unknown> = {}) => ({
  number: 31,
  url: URL_,
  title: 'Parser crashes',
  state: 'OPEN',
  repository: { nameWithOwner: 'Acme/Demo' },
  updatedAt: '2026-01-01T00:00:00Z',
  labels: [{ name: 'bug', color: 'D73A4A' }, { name: 'odd', color: 'red' }, {}],
  ...more,
});
const gh = (answer: { ok: boolean; stdout?: string; stderr?: string }) => {
  const calls: string[][] = [];
  return {
    calls,
    run: async (_cmd: string, args: string[]) => {
      calls.push(args);
      return { stdout: '', stderr: '', ...answer };
    },
  };
};
const ok = (v: unknown) => ({ ok: true, stdout: JSON.stringify(v) });

test('GitHub lists the account’s open issues in the scope asked, and says when there are more', async () => {
  const f = gh(
    ok([raw(), raw({ url: 'https://github.com/acme/demo/pull/1' }), raw({ title: '' }), raw({ repository: null, labels: null }), null]),
  );
  const r = await listIssues(f.run, '/home', 'assigned');
  assert.deepEqual(
    r.issues.map((i: any) => [i.ref, i.repo, i.state, i.labels]),
    [
      [
        'Acme/Demo #31',
        'Acme/Demo',
        'open',
        [
          { name: 'bug', color: 'D73A4A' },
          { name: 'odd', color: null },
        ],
      ],
      ['Acme/Demo #31', 'Acme/Demo', 'open', []],
    ],
  );
  assert.equal(r.more, false);
  assert.ok(f.calls[0].includes('--assignee=@me') && f.calls[0].includes('--state=open'));
  for (const [scope, flag] of [
    ['created', '--author=@me'],
    ['mentioned', '--mentions=@me'],
  ]) {
    const g = gh(ok(Array.from({ length: LIMIT }, () => raw())));
    assert.equal((await listIssues(g.run, '/home', scope)).more, true);
    assert.ok(g.calls[0].includes(flag));
  }
});

test('GitHub list failures are said, and a scope it has not is refused before any spawn', async () => {
  const none = gh(ok([]));
  assert.equal((await listIssues(none.run, '/home', '--repo=x')).ok, false);
  assert.equal(none.calls.length, 0);
  assert.equal((await listIssues(gh({ ok: false, stderr: 'HTTP 401' }).run, '/home', 'assigned')).reason, 'signed_out');
  assert.match((await listIssues(gh(ok({})).run, '/home', 'assigned')).error, /incomplete/);
});

const ghBy = (view: unknown, blockers: { ok: boolean; stdout?: string }) => ({
  run: async (_cmd: string, args: string[]) => ({ stdout: '', stderr: '', ...(args[0] === 'api' ? blockers : ok(view)) }),
});
const blockers = (...states: string[]) => ok({ data: { m0: { issue: { blockedBy: { nodes: states.map((state) => ({ state })) } } } } });

test('a GitHub issue says why it closed and whether an open issue blocks it', async () => {
  const closed = raw({ state: 'CLOSED', stateReason: 'NOT_PLANNED' });
  const r = await readIssuePage(ghBy(closed, blockers('CLOSED', 'OPEN')).run, '/home', URL_);
  assert.deepEqual([r.issue.state, r.issue.closeReason, r.issue.blocked], ['closed', 'Not planned', true]);
  const calls: string[][] = [];
  const spy = async (c: string, a: string[]) => (calls.push(a), ghBy(closed, blockers()).run(c, a));
  assert.equal((await readIssuePage(spy, '/home', URL_)).issue.blocked, false);
  const graphql = calls.find((a) => a[0] === 'api')!;
  assert.ok(graphql.includes('o0=Acme') && graphql.includes('n0=Demo') && graphql.includes('i0=31'));
  for (const [reason, said] of [
    ['COMPLETED', 'Completed'],
    ['DUPLICATE', 'Duplicate'],
    ['REOPENED', null],
    [null, null],
  ]) {
    const x = await readIssuePage(ghBy(raw({ state: 'CLOSED', stateReason: reason }), blockers()).run, '/home', URL_);
    assert.equal(x.issue.closeReason, said);
  }
  // an open issue carries no reason, whatever the state reason says; a failed or odd blockers read adds no mark
  assert.equal((await readIssuePage(ghBy(raw({ stateReason: 'COMPLETED' }), { ok: false }).run, '/home', URL_)).issue.closeReason, null);
  assert.equal((await readIssuePage(ghBy(raw(), ok(null)).run, '/home', URL_)).issue.blocked, false);
  assert.equal(
    (await readIssuePage(ghBy(raw(), ok({ data: { m0: { issue: { blockedBy: { nodes: [{}] } } } } })).run, '/home', URL_)).issue.blocked,
    false,
  );
});

test('one GitHub issue with its text and comments, or why not', async () => {
  const f = gh(
    ok(
      raw({
        author: { login: 'amy' },
        body: 'Crash',
        comments: [{ id: 'c', author: { login: 'bo' }, body: 'me too', createdAt: 'x', url: 'https://github.com/x' }, { body: 3 }],
      }),
    ),
  );
  const r = await readIssuePage(f.run, '/home', URL_);
  assert.deepEqual(
    [r.issue.author, r.issue.body, r.issue.comments.map((c: any) => [c.id, c.author, c.body, c.url])],
    [
      'amy',
      'Crash',
      [
        ['c', 'bo', 'me too', 'https://github.com/x'],
        ['comment-1', 'ghost', '', null],
      ],
    ],
  );
  assert.equal((await readIssuePage(gh(ok(raw({ body: null }))).run, '/home', URL_)).issue.body, '');
  for (const bad of [4, 'https://github.com/a/b/pull/1', '--web']) {
    const g = gh(ok(raw()));
    assert.equal((await readIssuePage(g.run, '/home', bad)).reason, 'not_found');
    assert.equal(g.calls.length, 0);
  }
  assert.match(
    (await readIssuePage(gh({ ok: false, stderr: 'GraphQL: Could not resolve to an issue' }).run, '/home', URL_)).error,
    /can’t find this issue/,
  );
  assert.match((await readIssuePage(gh(ok({})).run, '/home', URL_)).error, /incomplete/);
});

const linearNode = (more: Record<string, unknown> = {}) => ({
  identifier: 'ENG-12',
  title: 'Dark\nmode',
  url: 'https://linear.app/acme/issue/ENG-12/dark-mode',
  updatedAt: 'u',
  state: { name: 'Todo' },
  dueDate: '2026-01-05T00:00:00.000Z',
  team: { name: 'Web' },
  labels: { nodes: [{ name: 'ui', color: '#A1B2C3' }, { name: 'plain', color: 'nope' }, {}] },
  inverseRelations: {
    nodes: [
      { type: 'related', issue: {} },
      { type: 'blocks', issue: { state: { type: 'completed' } } },
    ],
  },
  ...more,
});
const linear = (answer: unknown, connected = true) => {
  const queries: [string, unknown][] = [];
  return {
    queries,
    status: () => ({ connected }),
    query: async (q: string, v?: unknown) => (queries.push([q, v]), answer),
  };
};

test('Linear: the viewer’s open issues, one issue, and each way it can’t answer', async () => {
  const l = linear({
    ok: true,
    data: {
      viewer: {
        assignedIssues: {
          nodes: [linearNode(), linearNode({ url: 'https://evil.test/x' }), linearNode({ state: null, labels: null, updatedAt: null })],
        },
      },
    },
  });
  const r = await trackerRead('linear', 'list', l, 'assigned');
  assert.deepEqual(
    r.issues.map((i: any) => [i.ref, i.title, i.state, i.labels, i.repo]),
    [
      [
        'ENG-12',
        'Dark mode',
        'Todo',
        [
          { name: 'ui', color: 'a1b2c3' },
          { name: 'plain', color: null },
        ],
        null,
      ],
      ['ENG-12', 'Dark mode', '', [], null],
    ],
  );
  assert.deepEqual(
    r.issues.map((i: any) => [i.dueDate, i.group, i.blocked]),
    [
      ['2026-01-05', 'Web', false],
      ['2026-01-05', 'Web', false],
    ],
  );
  const blocking = await trackerRead(
    'linear',
    'list',
    linear({
      ok: true,
      data: {
        viewer: {
          assignedIssues: {
            nodes: [
              linearNode({
                dueDate: null,
                team: null,
                inverseRelations: { nodes: [{ type: 'blocks', issue: { state: { type: 'started' } } }] },
              }),
              linearNode({ inverseRelations: null }),
            ],
          },
        },
      },
    }),
    'assigned',
  );
  assert.deepEqual(
    blocking.issues.map((i: any) => [i.blocked, i.dueDate, i.group]),
    [
      [true, null, null],
      [false, '2026-01-05', 'Web'],
    ],
  );
  assert.match(l.queries[0][0], /assignedIssues/);
  const created = linear({ ok: true, data: { viewer: {} } });
  assert.match((await trackerRead('linear', 'list', created, 'created')).error, /incomplete/);
  assert.match(created.queries[0][0], /createdIssues/);
  assert.equal((await trackerRead('linear', 'list', l, 'mentioned')).ok, false);
  const one = linear({ ok: true, data: { issue: { ...linearNode(), description: 'Text', creator: { name: 'Amy' } } } });
  const read = await trackerRead('linear', 'read', one, 'https://linear.app/acme/issue/ENG-12/dark-mode');
  assert.deepEqual([read.issue.body, read.issue.author, read.issue.comments], ['Text', 'Amy', []]);
  assert.deepEqual(one.queries[0][1], { id: 'ENG-12' });
  assert.equal((await trackerRead('linear', 'read', linear({ ok: true, data: { issue: linearNode() } }), 'ENG-12')).issue.body, '');
  assert.equal((await trackerRead('linear', 'read', linear({ ok: true, data: { issue: null } }), 'ENG-12')).reason, 'not_found');
  assert.equal((await trackerRead('linear', 'read', one, 'nonsense')).reason, 'not_found');
  for (const [reason, said] of [
    ['sign-in', 'signed_out'],
    ['rate-limited', 'rate_limited'],
    [undefined, 'failed'],
  ]) {
    const bad = linear({ ok: false, error: 'no', reason });
    assert.equal((await trackerRead('linear', 'list', bad, 'assigned')).reason, said);
    assert.equal((await trackerRead('linear', 'read', bad, 'ENG-12')).reason, said);
  }
  assert.equal(trackerRead('linear', 'list', linear(null, false), 'assigned').reason, 'not_connected');
  assert.match(trackerRead('jira', 'list', null, 'assigned').error, /Jira isn’t ready/);
});

const safe = {
  isEncryptionAvailable: () => true,
  encryptString: (s: string) => Buffer.from(s),
  decryptString: (b: Buffer) => b.toString(),
};
const jiraAt = async (site: string, answers: Record<string, unknown>) => {
  const asked: string[] = [];
  const jira = createJira({
    dir: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'jira-pages-')), 'jira'),
    safe,
    fetch: async (url: string) => {
      asked.push(url);
      const key = Object.keys(answers).find((k) => url.includes(k));
      return key ? { ok: true, status: 200, json: async () => answers[key] } : { ok: false, status: 429, json: async () => ({}) };
    },
  });
  assert.equal((await jira.read(() => 'x')).ok, false, 'nothing is read before a connection');
  assert.equal((await jira.connect(site, 'a@b.co', 'token-1234')).ok, true);
  asked.length = 0;
  return { jira, asked };
};
const jiraNode = {
  key: 'OPS-3',
  fields: {
    summary: 'Disk full',
    status: { name: 'Open' },
    labels: ['infra', 2],
    duedate: '2026-02-01',
    project: { key: 'OPS' },
    issuelinks: [
      { type: { inward: 'relates to' }, inwardIssue: {} },
      { type: { inward: 'is blocked by' }, inwardIssue: { fields: { status: { statusCategory: { key: 'new' } } } } },
    ],
    updated: 'u',
    description: 'Logs',
    reporter: { displayName: 'Bo' },
  },
};

test('Jira: Cloud and Server search their own routes; one issue with its text; refusals', async () => {
  const cloud = await jiraAt('https://acme.atlassian.net', {
    myself: {},
    'search/jql': { issues: [jiraNode, { key: 'X-1' }] },
    'issue/OPS-3': jiraNode,
  });
  const r = await trackerRead('jira', 'list', cloud.jira, 'assigned');
  assert.deepEqual(
    r.issues.map((i: any) => [i.url, i.ref, i.state, i.labels]),
    [['https://acme.atlassian.net/browse/OPS-3', 'OPS-3', 'Open', [{ name: 'infra', color: null }]]],
  );
  assert.deepEqual(
    [r.issues[0].dueDate, r.issues[0].blocked, r.issues[0].group, r.issues[0].closeReason],
    ['2026-02-01', true, 'OPS', null],
  );
  assert.ok(cloud.asked[0].includes('/rest/api/2/search/jql?jql=assignee'));
  const one = await trackerRead('jira', 'read', cloud.jira, 'https://acme.atlassian.net/browse/OPS-3');
  assert.deepEqual([one.issue.body, one.issue.author], ['Logs', 'Bo']);
  assert.equal((await trackerRead('jira', 'read', cloud.jira, 'https://other.test/browse/OPS-3')).reason, 'not_found');
  assert.equal((await trackerRead('jira', 'list', cloud.jira, 'mentioned')).ok, false);
  const server = await jiraAt('https://corp.test/jira', {
    myself: {},
    'search?jql': {},
    'issue/OPS-3': {},
    'issue/OPS-4': { key: 'OPS-4', fields: { summary: 's' } },
  });
  assert.match((await trackerRead('jira', 'list', server.jira, 'created')).error, /incomplete/);
  assert.ok(server.asked[0].includes('/jira/rest/api/2/search?jql=reporter'));
  assert.match((await trackerRead('jira', 'read', server.jira, 'https://corp.test/jira/browse/OPS-3')).error, /incomplete/);
  const bare = await trackerRead('jira', 'read', server.jira, 'https://corp.test/jira/browse/OPS-4');
  assert.deepEqual([bare.issue.body, bare.issue.author, bare.issue.labels], ['', null, []]);
  assert.deepEqual([bare.issue.dueDate, bare.issue.blocked, bare.issue.group, bare.issue.closeReason], [null, false, 'OPS', null]);
  const resolved = await jiraAt('https://done.test', {
    myself: {},
    'issue/OPS-5': {
      key: 'OPS-5',
      fields: {
        summary: 's',
        status: { name: 'Done', statusCategory: { key: 'done' } },
        resolution: { name: 'Won’t Do' },
        issuelinks: [{ type: null }, null],
      },
    },
  });
  const done = await trackerRead('jira', 'read', resolved.jira, 'https://done.test/browse/OPS-5');
  assert.deepEqual([done.issue.closeReason, done.issue.blocked], ['Won’t Do', false]);
  const limited = await jiraAt('https://limited.test', { myself: {} });
  assert.equal((await trackerRead('jira', 'list', limited.jira, 'assigned')).reason, 'rate_limited');
  assert.equal((await trackerRead('jira', 'read', limited.jira, 'https://limited.test/browse/OPS-3')).ok, false);
});

test('the IPC reads GitHub through its provider and a tracker through main’s connection, behind the flag', async () => {
  const handlers = new Map<string, (...a: unknown[]) => any>();
  let flag = true;
  const f = gh(ok([raw()]));
  registerCodePages(
    { handle: (c: string, h: any) => handlers.set(c, h) },
    {
      app: { getPath: () => '/home' },
      run: f.run,
      validWindow: () => undefined,
      github: (w: () => unknown) => w(),
      isFlagEnabled: () => flag,
    },
  );
  const call = (c: string, ...a: unknown[]) => handlers.get(c)!({}, ...a);
  assert.equal((await call('codePages:issues', 'github', 'assigned')).issues.length, 1);
  assert.equal((await call('codePages:issue', 'github', 'nope')).reason, 'not_found');
  setLinear(linear(null, false));
  setJira(null);
  assert.equal(call('codePages:issues', 'linear', 'assigned').reason, 'not_connected');
  assert.match(call('codePages:issue', 'jira', 'x').error, /isn’t ready/);
  assert.equal(call('codePages:issues', 'toString', 'assigned').reason, 'unsupported');
  flag = false;
  assert.equal(call('codePages:issues', 'github', 'assigned').error, 'These pages are turned off.');
});

test('a revoked Jira token reads as signed out', async () => {
  let revoked = false;
  const jira = createJira({
    dir: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'jira-revoked-')), 'jira'),
    safe,
    fetch: async () => ({ ok: !revoked, status: revoked ? 401 : 200, json: async () => ({}) }),
  });
  await jira.connect('https://corp.test', '', 'token-1234');
  revoked = true;
  assert.equal((await trackerRead('jira', 'list', jira, 'assigned')).reason, 'signed_out');
});
