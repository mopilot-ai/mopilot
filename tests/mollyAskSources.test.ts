// The request sources read from this computer: GitHub through the owner's gh (notifications, then each thread's new comments and a newly opened issue's own text) and Linear through the owner's key (new comments), each giving events in one shape, a cursor for the next look, and a reply in the request's thread.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createGithubAsks, FIRST_LOOK_MS } = require('../electron/molly/asks/github.cjs');
const { createLinearAsks } = require('../electron/molly/asks/linear.cjs');

const NOW = Date.parse('2026-12-02T10:00:00Z');

function gh(answers: Record<string, any>) {
  const calls: string[][] = [];
  const run = async (cmd: string, args: string[]) => {
    calls.push(args);
    assert.equal(cmd, 'gh');
    const key = args.filter((a) => !a.startsWith('since=')).join(' ');
    const hit = Object.entries(answers).find(([k]) => key.startsWith(k));
    if (!hit) return { ok: false, stdout: '', stderr: `no answer for ${key}` };
    return hit[1] instanceof Error
      ? { ok: false, stdout: '', stderr: hit[1].message }
      : { ok: true, stdout: JSON.stringify(hit[1]), stderr: '' };
  };
  return { run, calls };
}

const user = { login: 'Me' };

test('GitHub: notifications become events from new comments and newly opened issues, oldest first, with a cursor', async () => {
  const { run, calls } = gh({
    'api user': user,
    'api -X GET notifications': [
      { subject: { type: 'PullRequest', url: 'https://api.github.com/repos/a/b/pulls/7' }, updated_at: '2026-12-02T09:50:00Z' },
      { subject: { type: 'Issue', url: 'https://api.github.com/repos/a/b/issues/8' }, updated_at: '2026-12-02T09:40:00Z' },
      { subject: { type: 'Release', url: 'x' }, updated_at: '2026-12-02T09:59:00Z' },
      { subject: { type: 'Issue', url: 'https://elsewhere/1' }, updated_at: '2026-12-02T09:30:00Z' },
      null,
      { updated_at: 'bad' },
    ],
    'api repos/a/b/issues/7': {
      node_id: 'I7',
      created_at: '2026-01-01T00:00:00Z',
      html_url: 'https://github.com/a/b/pull/7',
      user: { login: 'x' },
    },
    'api -X GET repos/a/b/issues/7/comments': [
      {
        node_id: 'C1',
        body: '/molly fix it',
        html_url: 'https://github.com/a/b/pull/7#issuecomment-1',
        created_at: '2026-12-02T09:45:00Z',
        user: { login: 'me', type: 'User' },
      },
      {
        node_id: 'C2',
        body: 'lgtm',
        html_url: 'https://github.com/a/b/pull/7#c2',
        created_at: '2026-12-02T09:20:00Z',
        user: { login: 'ci[bot]', type: 'User' },
      },
      { node_id: 'C3', user: { login: 'x' } },
      { node_id: 'C4', body: 'x' },
    ],
    'api repos/a/b/issues/8': {
      node_id: 'I8',
      title: 'Login broken',
      body: '/molly look',
      created_at: '2026-12-02T09:35:00Z',
      html_url: 'https://github.com/a/b/issues/8',
      user: { login: 'alice', type: 'Bot' },
    },
    'api -X GET repos/a/b/issues/8/comments': 'not a list',
  });
  const source = createGithubAsks({ run, cwd: '/tmp', now: () => NOW });
  const { events, cursor } = await source.read(null);
  assert.deepEqual(
    events.map((e: any) => [e.externalId, e.actor, e.isOwner, e.isBot, e.threadKey]),
    [
      ['C2', 'ci[bot]', false, true, 'https://github.com/a/b/pull/7'],
      ['I8', 'alice', false, true, 'https://github.com/a/b/issues/8'],
      ['C1', 'me', true, false, 'https://github.com/a/b/pull/7'],
    ],
  );
  assert.equal(events[1].text, 'Login broken\n/molly look');
  assert.deepEqual(events[2].replyTo, { comments: 'repos/a/b/issues/7/comments' });
  assert.deepEqual(cursor, { since: '2026-12-02T09:58:59Z' });
  const since = calls.find((c) => c.includes('notifications'))!.find((a) => a.startsWith('since='));
  assert.equal(since, `since=${new Date(NOW - FIRST_LOOK_MS).toISOString().replace(/\.\d{3}Z$/, 'Z')}`);
  // the next look starts at the cursor, and the login is read once
  await source.read({ since: '2026-12-02T09:58:59Z' });
  assert.equal(calls.filter((c) => c.join(' ') === 'api user').length, 1);
  assert.equal(
    calls
      .filter((c) => c.includes('notifications'))
      .at(-1)!
      .includes('since=2026-12-02T09:58:59Z'),
    true,
  );
});

test('GitHub: an empty look keeps its cursor; a failing gh or an unknown viewer is an error', async () => {
  const quiet = createGithubAsks({ run: gh({ 'api user': user, 'api -X GET notifications': null }).run, cwd: '/', now: () => NOW });
  assert.deepEqual(await quiet.read({ since: '2026-12-02T09:00:00Z' }), {
    events: [],
    notices: [],
    cursor: { since: '2026-12-02T09:00:00Z' },
  });
  const broken = createGithubAsks({ run: gh({ 'api user': new Error('gh auth login') }).run, cwd: '/', now: () => NOW });
  await assert.rejects(broken.read(null), /gh auth login/);
  const silent = createGithubAsks({ run: async () => ({ ok: false, stdout: '', stderr: '  ' }), cwd: '/', now: () => NOW });
  await assert.rejects(silent.owner(), /GitHub CLI failed/);
  const nobody = createGithubAsks({ run: gh({ 'api user': {} }).run, cwd: '/', now: () => NOW });
  await assert.rejects(nobody.owner(), /did not say who is signed in/);
  const empty = createGithubAsks({ run: async () => ({ ok: true, stdout: '', stderr: '' }), cwd: '/', now: () => NOW });
  await assert.rejects(empty.owner(), /did not say/);
});

test('GitHub: a reply is a comment in the thread, and only in an issue or pull request thread', async () => {
  const { run, calls } = gh({ 'api -X POST repos/a/b/issues/7/comments': { html_url: 'https://github.com/a/b/pull/7#c9' } });
  const source = createGithubAsks({ run, cwd: '/', now: () => NOW });
  assert.deepEqual(await source.reply({ replyTo: { comments: 'repos/a/b/issues/7/comments' } }, 'hi'), {
    url: 'https://github.com/a/b/pull/7#c9',
  });
  assert.deepEqual(calls.at(-1), ['api', '-X', 'POST', 'repos/a/b/issues/7/comments', '-f', 'body=hi']);
  await assert.rejects(source.reply({ replyTo: { comments: 'user/repos' } }, 'hi'), /no thread/);
  await assert.rejects(source.reply({}, 'hi'), /no thread/);
  const blank = createGithubAsks({ run: gh({ 'api -X POST': 'ok' }).run, cwd: '/', now: () => NOW });
  assert.deepEqual(await blank.reply({ replyTo: { comments: 'repos/a/b/issues/1/comments' } }, 'x'), { url: null });
});

test('Linear: new comments become events (an edit is not a request); replies go on the issue', async () => {
  const queries: any[] = [];
  const comments: any[] = [];
  let answer: any = {
    ok: true,
    data: {
      comments: {
        nodes: [
          {
            id: 'L2',
            body: '/molly do it',
            createdAt: '2026-12-02T09:50:00Z',
            updatedAt: '2026-12-02T09:51:00Z',
            user: { id: 'u1', name: 'Al', displayName: 'Alice', email: 'al@x.io', isMe: false },
            issue: { id: 'i1', identifier: 'ENG-1', url: 'https://linear.app/x/ENG-1' },
          },
          {
            id: 'L1',
            body: 'old, edited',
            createdAt: '2026-12-02T08:00:00Z',
            updatedAt: '2026-12-02T09:55:00Z',
            user: { id: 'u2', isMe: true },
            issue: { id: 'i1' },
          },
          {
            id: 'L3',
            body: 'mine',
            createdAt: '2026-12-02T09:40:00Z',
            updatedAt: '2026-12-02T09:40:00Z',
            user: { id: 'u3', isMe: true },
            issue: { id: 'i2', url: 5 },
          },
          { id: 'L4', user: {}, issue: {} },
          null,
        ],
      },
    },
  };
  const conn = {
    query: async (q: string, v: any) => (queries.push(v), answer),
    comment: async (issue: any, body: string) => (comments.push([issue, body]), { ok: true, url: 'https://linear.app/c' }),
  };
  const source = createLinearAsks({ linear: () => conn, now: () => NOW });
  const { events, cursor } = await source.read({ since: '2026-12-02T09:00:00Z' });
  assert.deepEqual(
    events.map((e: any) => [e.externalId, e.actor, e.actorName, e.isOwner, e.threadUrl]),
    [
      ['L3', 'u3', null, true, null],
      ['L2', 'al@x.io', 'Alice', false, 'https://linear.app/x/ENG-1'],
    ],
  );
  assert.deepEqual(cursor, { since: '2026-12-02T09:55:00Z' });
  assert.deepEqual(events[1].replyTo, { issue: { id: 'i1', key: 'ENG-1', url: 'https://linear.app/x/ENG-1' } });
  await source.read(null);
  assert.equal(queries.at(-1).since, new Date(NOW - 3_600_000).toISOString());
  assert.deepEqual(await source.reply(events[1], 'hi'), { url: 'https://linear.app/c' });
  assert.deepEqual(comments[0], [{ id: 'i1', key: 'ENG-1', url: 'https://linear.app/x/ENG-1' }, 'hi']);
  await assert.rejects(source.reply({ replyTo: {} }, 'hi'), /no issue/);
  conn.comment = async () => ({ ok: false, error: 'no permission' }) as any;
  await assert.rejects(source.reply(events[1], 'hi'), /no permission/);
  conn.comment = async () => null as any;
  await assert.rejects(source.reply(events[1], 'hi'), /did not take/);
  conn.comment = async () => ({ ok: true }) as any;
  assert.deepEqual(await source.reply(events[1], 'hi'), { url: null });
  answer = { ok: false, error: 'rate limited' };
  await assert.rejects(source.read(null), /rate limited/);
  answer = { ok: false };
  await assert.rejects(source.read(null), /did not answer/);
  answer = { ok: true, data: {} };
  await assert.rejects(source.read(null), /without its comments/);
});

test('Linear: not connected is an error for reads and replies', async () => {
  const source = createLinearAsks({ linear: () => null, now: () => NOW });
  await assert.rejects(source.read(null), /not connected/);
  await assert.rejects(source.reply({ replyTo: { issue: { id: 'i' } } }, 'x'), /not connected/);
});

test('GitHub: an issue with no link, title or body still reads, and a bot is known by its type or its [bot] login', async () => {
  const source = createGithubAsks({
    run: gh({
      'api user': user,
      'api -X GET notifications': [
        { subject: { type: 'Issue', url: 'https://api.github.com/repos/a/b/issues/3' }, updated_at: '2026-12-02T09:50:00Z' },
      ],
      'api repos/a/b/issues/3': { node_id: 'I3', created_at: '2026-12-02T09:40:00Z', user: { login: 'helper[bot]', type: 'User' } },
      'api -X GET repos/a/b/issues/3/comments': [
        { node_id: 'C9', body: 'hi', created_at: '2026-12-02T09:41:00Z', user: { login: 'ci', type: 'Bot' } },
      ],
    }).run,
    cwd: '/',
    now: () => NOW,
  });
  const { events } = await source.read({ since: '2026-12-02T09:00:00Z' });
  assert.deepEqual(
    events.map((e: any) => [e.externalId, e.isBot, e.text, e.threadKey]),
    [
      ['I3', true, '\n', ''],
      ['C9', true, 'hi', ''],
    ],
  );
});
