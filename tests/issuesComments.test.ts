// What the Issues page's reads add (electron/platform/issueComments.cjs, codeHost/github/issues.cjs, trackerIssues.cjs): the newest comments of every tracker with a line for more, a tracker that cannot give them, a pull request's number read as an issue, and GitHub's blocked marks and sub-issue counts for a whole list in one call.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { listIssues, readIssuePage } = require('../electron/platform/codeHost/github/issues.cjs');
const { trackerRead } = require('../electron/platform/trackerIssues.cjs');
const { COMMENT_LIMIT, lastComments } = require('../electron/platform/issueComments.cjs');

const at = (n: number) => new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString();
const many = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `c${i}`, at: at(i) }));

test('the newest comments are kept, oldest first, and more is said; a comment with no time keeps its place', () => {
  const out = lastComments(many(COMMENT_LIMIT + 2).reverse());
  assert.deepEqual(
    [out.comments.length, out.comments[0].id, out.comments.at(-1)!.id, out.moreComments],
    [COMMENT_LIMIT, 'c2', `c${COMMENT_LIMIT + 1}`, true],
  );
  const few = lastComments([
    { id: 'a', at: null },
    { id: 'b', at: at(1) },
  ]);
  assert.deepEqual([few.comments.map((c: any) => c.id), few.moreComments], [['a', 'b'], false]);
});

const ok = (v: unknown) => ({
  ok: true,
  stdout: JSON.stringify(v),
  stderr: '',
});
const URL_ = 'https://github.com/acme/demo/issues/31';
const raw = (n: number, more: Record<string, unknown> = {}) => ({
  url: `https://github.com/acme/demo/issues/${n}`,
  title: `T${n}`,
  state: 'OPEN',
  repository: { nameWithOwner: 'acme/demo' },
  ...more,
});

test('GitHub: one read marks the whole list blocked and counts its sub-issues; a failed or partial read marks what it can', async () => {
  const calls: string[][] = [];
  const marks = {
    data: {
      m0: {
        issue: {
          blockedBy: { nodes: [{ state: 'OPEN' }] },
          subIssuesSummary: { total: 4, completed: 9 },
        },
      },
      m1: {
        issue: {
          blockedBy: { nodes: [{ state: 'CLOSED' }] },
          subIssuesSummary: { total: 0, completed: 0 },
        },
      },
      m2: null,
    },
  };
  const run = async (_c: string, args: string[]) => (
    calls.push(args), args[0] === 'api' ? { ...ok(marks), ok: false } : ok([raw(1), raw(2), raw(3)])
  );
  const r = await listIssues(run, '/home', 'assigned');
  assert.equal(calls.filter((a) => a[0] === 'api').length, 1, 'one call for the list');
  assert.deepEqual(
    r.issues.map((i: any) => [i.blocked, i.subIssues]),
    [
      [true, { done: 4, total: 4 }],
      [false, null],
      [false, null],
    ],
  );
  const graphql = calls.find((a) => a[0] === 'api')!;
  assert.ok(graphql.includes('o2=acme') && graphql.includes('i2=3'));
  const down = await listIssues(
    async (_c: string, a: string[]) => (a[0] === 'api' ? { ok: false, stdout: '', stderr: 'x' } : ok([raw(1)])),
    '/home',
    'assigned',
  );
  assert.deepEqual([down.issues[0].blocked, down.issues[0].subIssues], [false, null]);
  const none = await listIssues(async () => ok([]), '/home', 'assigned');
  assert.deepEqual(none.issues, []);
});

test('GitHub: an issue link that is a pull request answers with its pull request link; its comments are the newest', async () => {
  const pull = await readIssuePage(async () => ok({ url: 'https://github.com/acme/demo/pull/31', title: 'A PR' }), '/home', URL_);
  assert.deepEqual(pull, {
    ok: true,
    pullRequest: 'https://github.com/acme/demo/pull/31',
  });
  const comments = many(COMMENT_LIMIT + 1).map((c) => ({
    id: c.id,
    body: c.id,
    createdAt: c.at,
    author: { login: 'bo' },
  }));
  const r = await readIssuePage(async (_c: string, a: string[]) => (a[0] === 'api' ? ok({}) : ok(raw(31, { comments }))), '/home', URL_);
  assert.deepEqual(
    [r.issue.comments.length, r.issue.comments[0].id, r.issue.moreComments, r.issue.commentsNote],
    [COMMENT_LIMIT, 'c1', true, null],
  );
});

test('GitHub: marks hold nothing back: they have five seconds, and an issue’s are asked for beside it', async () => {
  const asked: [string, number][] = [];
  const timed = async (_c: string, a: string[], o: { timeout: number }) => (
    asked.push([a[0], o.timeout]), a[0] === 'api' ? ok({}) : ok([raw(1)])
  );
  await listIssues(timed, '/home', 'assigned');
  assert.deepEqual(asked, [
    ['search', 30_000],
    ['api', 5000],
  ]);
  // neither read has answered yet, and both are out
  const out: Record<string, (answer: unknown) => void> = {};
  const page = readIssuePage((_c: string, a: string[]) => new Promise((done) => (out[a[0]] = done)), '/home', URL_);
  assert.deepEqual(Object.keys(out), ['issue', 'api']);
  out.issue(ok(raw(31)));
  out.api(ok({ data: { m0: { issue: { blockedBy: { nodes: [{ state: 'OPEN' }] } } } } }));
  assert.equal((await page).issue.blocked, true);
  // an issue that can’t be read says so without waiting for its marks
  const refused = await readIssuePage(
    (_c: string, a: string[]) => (a[0] === 'api' ? new Promise(() => {}) : Promise.resolve({ ok: false, stdout: '', stderr: 'HTTP 401' })),
    '/home',
    URL_,
  );
  assert.equal(refused.reason, 'signed_out');
});

const linearNode = {
  identifier: 'ENG-1',
  title: 'Dark mode',
  url: 'https://linear.app/a/issue/ENG-1/x',
  state: { name: 'Todo' },
};
const linear = (issue: unknown) => {
  const queries: string[] = [];
  return {
    queries,
    status: () => ({ connected: true }),
    query: async (q: string) => (queries.push(q), { ok: true, data: { issue } }),
  };
};

test('Linear: comments come newest first from the tracker and show oldest first, with more said; no list says why', async () => {
  const nodes = many(COMMENT_LIMIT + 1).map((c, i) => ({
    id: c.id,
    body: `b${i}`,
    createdAt: c.at,
    url: i ? 'https://linear.app/c' : 'https://evil.test',
    user: i ? { name: 'Amy' } : null,
  }));
  const l = linear({
    ...linearNode,
    comments: { nodes: [...nodes].reverse() },
  });
  const r = await trackerRead('linear', 'read', l, 'ENG-1');
  assert.deepEqual(
    [r.issue.comments.length, r.issue.comments[0].body, r.issue.comments.at(-1).body, r.issue.moreComments, r.issue.commentsNote],
    [COMMENT_LIMIT, 'b1', `b${COMMENT_LIMIT}`, true, null],
  );
  assert.match(l.queries[0], new RegExp(`comments\\(first: ${COMMENT_LIMIT + 1}`));
  const odd = await trackerRead(
    'linear',
    'read',
    linear({
      ...linearNode,
      comments: { nodes: [null, { body: 3, user: null, url: 'x' }, { body: 'z' }] },
    }),
    'ENG-1',
  );
  assert.deepEqual(
    odd.issue.comments.map((c: any) => [c.id, c.author, c.body, c.url]),
    [
      ['comment-1', 'Someone', '', null],
      ['comment-2', 'Someone', 'z', null],
    ],
  );
  const none = await trackerRead('linear', 'read', linear({ ...linearNode, comments: null }), 'ENG-1');
  assert.deepEqual(
    [none.issue.comments, none.issue.moreComments, none.issue.commentsNote],
    [[], false, 'Comments can’t be read with this connection.'],
  );
});

test('Jira: the newest comments with their authors; an answer without comments says so', async () => {
  const { createJira } = require('../electron/platform/jiraSource.cjs');
  const comments = many(COMMENT_LIMIT + 1).map((c, i) => ({
    id: i === 5 ? undefined : c.id,
    created: c.at,
    body: i === 5 ? 3 : `b${i}`,
    author: i === 5 ? {} : { displayName: 'Bo' },
  }));
  const answers: Record<string, unknown> = {
    myself: {},
    'issue/OPS-3': {
      key: 'OPS-3',
      fields: { summary: 'Disk', comment: { comments } },
    },
    'issue/OPS-4': { key: 'OPS-4', fields: { summary: 'No comments' } },
  };
  const asked: string[] = [];
  const jira = createJira({
    dir: require('node:path').join(
      require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'jira-comments-')),
      'jira',
    ),
    safe: {
      isEncryptionAvailable: () => true,
      encryptString: (s: string) => Buffer.from(s),
      decryptString: (b: Buffer) => b.toString(),
    },
    fetch: async (url: string) => {
      asked.push(url);
      const key = Object.keys(answers).find((k) => url.includes(k));
      return { ok: true, status: 200, json: async () => answers[key!] };
    },
  });
  await jira.connect('https://acme.atlassian.net', 'a@b.co', 'token-1234');
  const r = await trackerRead('jira', 'read', jira, 'https://acme.atlassian.net/browse/OPS-3');
  assert.ok(asked.some((u) => u.includes('fields=') && u.includes(',comment')));
  assert.deepEqual(
    [r.issue.comments.length, r.issue.comments[0].author, r.issue.comments[0].body, r.issue.moreComments],
    [COMMENT_LIMIT, 'Bo', 'b1', true],
  );
  assert.deepEqual([r.issue.comments[4].id, r.issue.comments[4].author, r.issue.comments[4].body], ['comment-5', 'Someone', '']);
  const none = await trackerRead('jira', 'read', jira, 'https://acme.atlassian.net/browse/OPS-4');
  assert.equal(none.issue.commentsNote, 'Comments can’t be read with this connection.');
  const few = lastComments([{ id: 'x', at: null }]);
  assert.equal(few.comments.length, 1);
});

test('rows without what they could have: no state, no label color, no link, a missing node, a tracker site that went', async () => {
  const none = await listIssues(async () => ok([raw(1, { state: undefined })]), '/home', 'assigned');
  assert.equal(none.issues[0].state, '');
  const rows = linearList([
    null,
    { ...linearNode, identifier: undefined },
    { ...linearNode, title: '' },
    { ...linearNode, url: undefined },
    { ...linearNode, labels: { nodes: [{ name: 'plain' }] } },
  ]);
  const r = await trackerRead('linear', 'list', rows, 'assigned');
  assert.deepEqual(
    r.issues.map((i: any) => i.labels),
    [[{ name: 'plain', color: null }]],
  );
  const gone = { status: () => ({ connected: true, site: null }) };
  assert.equal((await trackerRead('jira', 'read', gone, 'https://x.test/browse/A-1')).reason, 'not_found');
});

const linearList = (nodes: unknown[]) => ({
  status: () => ({ connected: true }),
  query: async () => ({ ok: true, data: { viewer: { assignedIssues: { nodes } } } }),
});
