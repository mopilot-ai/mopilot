// Event automations end to end: the GitHub and Linear sources report notices (a review asked, a failed run, a merge, a new issue, an assignment); the intake reads a source while a bot has automations, wakes each matching bot once in its Home Chat, and tells a source that hands notices out until told (the webhooks) which reached their bots; the webhook source through the account; and the tools that make, list and remove automations.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { createGithubAsks } = require('../electron/molly/asks/github.cjs');
const { createLinearAsks } = require('../electron/molly/asks/linear.cjs');
const { createHookSource } = require('../electron/molly/asks/webhooks.cjs');
const { createAskIntake } = require('../electron/molly/asks/intake.cjs');
const { DatabaseSync } = require('node:sqlite');
const { createStore } = require('../electron/molly/store/index.cjs');
const { migrate } = require('../electron/molly/store/migrations.cjs');
const { createMolly } = require('../electron/molly/service.cjs');
const { registerMollyTools } = require('../electron/molly/tools.cjs');
const { Registry } = require('../electron/capabilities/contract/registry.cjs');

const NOW = Date.parse('2026-12-02T10:00:00Z');
const gh = (answers: Record<string, any>) => async (_cmd: string, args: string[]) => {
  const key = args.filter((a) => !a.startsWith('since=')).join(' ');
  const hit = Object.entries(answers).find(([k]) => key.startsWith(k));
  return hit ? { ok: true, stdout: JSON.stringify(hit[1]), stderr: '' } : { ok: false, stdout: '', stderr: `no ${key}` };
};

test('GitHub notices: a failed run, a review asked, a merge and a new issue; a quiet check run is none', async () => {
  const since = '2026-12-02T09:00:00Z';
  const source = createGithubAsks({
    run: gh({
      'api user': { login: 'me' },
      'api -X GET notifications': [
        {
          id: 'n1',
          reason: 'ci_activity',
          updated_at: '2026-12-02T09:10:00Z',
          subject: { type: 'CheckSuite', title: 'CI workflow run failed' },
          repository: { html_url: 'https://github.com/a/b' },
        },
        { id: 'n2', reason: 'ci_activity', updated_at: '2026-12-02T09:11:00Z', subject: { type: 'CheckSuite', title: 'CI succeeded' } },
        {
          id: 'n3',
          reason: 'review_requested',
          updated_at: '2026-12-02T09:12:00Z',
          subject: { type: 'PullRequest', title: 'Fix it', url: 'https://api.github.com/repos/a/b/pulls/7' },
        },
        {
          id: 'n4',
          reason: 'state_change',
          updated_at: '2026-12-02T09:13:00Z',
          subject: { type: 'PullRequest', title: 'Old', url: 'https://api.github.com/repos/a/b/pulls/8' },
        },
        {
          id: 'n5',
          reason: 'subscribed',
          updated_at: '2026-12-02T09:14:00Z',
          subject: { type: 'Issue', title: 'New bug', url: 'https://api.github.com/repos/a/b/issues/9' },
        },
        { id: 'n6', reason: 'ci_activity', updated_at: '2026-12-02T09:15:00Z', subject: { type: 'CheckSuite', title: 'Run failed' } },
        // a check run with neither reason nor title is no notice; a mention on one with no title still is
        { id: 'n7', updated_at: '2026-12-02T09:16:00Z', subject: { type: 'CheckSuite' } },
        { id: 'n8', reason: 'mention', updated_at: '2026-12-02T09:17:00Z', subject: { type: 'CheckSuite' } },
      ],
      'api repos/a/b/issues/7': {
        node_id: 'I7',
        created_at: '2026-01-01T00:00:00Z',
        html_url: 'https://github.com/a/b/pull/7',
        user: { login: 'x' },
      },
      'api repos/a/b/issues/8': {
        node_id: 'I8',
        created_at: '2026-01-01T00:00:00Z',
        html_url: 'https://github.com/a/b/pull/8',
        pull_request: { merged_at: '2026-12-02T09:13:00Z' },
        user: { login: 'x' },
      },
      'api repos/a/b/issues/9': {
        node_id: 'I9',
        title: 'New bug',
        created_at: '2026-12-02T09:14:00Z',
        html_url: 'https://github.com/a/b/issues/9',
        user: { login: 'x' },
      },
      'api -X GET repos/a/b/issues': [],
    }),
    cwd: '/',
    now: () => NOW,
  });
  const { notices } = await source.read({ since });
  assert.deepEqual(
    notices.map((n: any) => [n.id, n.event, n.url]),
    [
      ['n1:2026-12-02T09:10:00Z', 'ci_failed', 'https://github.com/a/b/actions'],
      ['n3:2026-12-02T09:12:00Z', 'review_requested', 'https://github.com/a/b/pull/7'],
      ['n4:2026-12-02T09:13:00Z', 'pr_merged', 'https://github.com/a/b/pull/8'],
      ['n5:2026-12-02T09:14:00Z', 'issue_opened', 'https://github.com/a/b/issues/9'],
      ['n6:2026-12-02T09:15:00Z', 'ci_failed', null],
      ['n8:2026-12-02T09:17:00Z', 'mention', null],
    ],
  );
  assert.equal(notices.at(-1).title, '');
  // an issue that could not be read is no notice
  const unread = createGithubAsks({
    run: gh({
      'api user': { login: 'me' },
      'api -X GET notifications': [
        {
          id: 'n',
          reason: 'assign',
          updated_at: '2026-12-02T09:20:00Z',
          subject: { type: 'Issue', title: 'T', url: 'https://api.github.com/repos/a/b/issues/1' },
        },
      ],
      'api repos/a/b/issues/1': null,
      'api -X GET repos': [],
    }),
    cwd: '/',
    now: () => NOW,
  });
  assert.deepEqual(
    (await unread.read({ since })).notices.map((n: any) => [n.event, n.url]),
    [['assigned', null]],
  );
});

test('Linear notices: each assigned issue that changed, once; an answer without issues is none', async () => {
  let assigned: any = {
    ok: true,
    data: { issues: { nodes: [{ id: 'i1', identifier: 'ENG-1', title: 'Do it', url: 'https://linear.app/x/ENG-1' }, { id: 'i2' }, null] } },
  };
  const conn = { query: async (q: string) => (q.includes('assignee') ? assigned : { ok: true, data: { comments: { nodes: [] } } }) };
  const source = createLinearAsks({ linear: () => conn, now: () => NOW });
  assert.deepEqual((await source.read(null)).notices, [
    { id: 'assigned:i1', source: 'linear', event: 'assigned', title: 'ENG-1 Do it', url: 'https://linear.app/x/ENG-1' },
    { id: 'assigned:i2', source: 'linear', event: 'assigned', title: '', url: null },
  ]);
  assigned = { ok: false, error: 'x' };
  assert.deepEqual((await source.read(null)).notices, []);
});

test('the webhook source picks calls up and acknowledges them through the account; signed out or refused is an error', async () => {
  const sent: any[] = [];
  let answer: any = {
    ok: true,
    json: async () => ({
      calls: [{ id: 'c1', hookId: 'h1', name: 'Deploys', body: '{"x":1}' }, { id: 'c2', hookId: 'h1' }, { id: 5 }, null],
    }),
  };
  const api = async (p: string, init: any = {}) => (sent.push([p, init.method ?? 'GET', init.body ?? null]), answer);
  const source = createHookSource({ api: () => api });
  const { notices } = await source.read();
  assert.deepEqual(notices, [
    { id: 'hook:c1', callId: 'c1', source: 'webhook', event: 'h1', title: 'Webhook "Deploys" was called', url: null, body: '{"x":1}' },
    // a call with no name or body still reads
    { id: 'hook:c2', callId: 'c2', source: 'webhook', event: 'h1', title: 'Webhook "" was called', url: null, body: '' },
  ]);
  await source.done(notices.slice(0, 1));
  assert.deepEqual(sent.at(-1), ['/api/desktop/bot-hooks/calls', 'POST', '{"ids":["c1"]}']);
  const n = sent.length;
  await source.done([{ id: 'x' }]);
  assert.equal(sent.length, n, 'nothing to say');
  answer = { ok: true, json: async () => ({ hook: { id: 'h2' }, url: 'https://m/api/hooks/t' }) };
  assert.deepEqual(await source.create('b1', 'Deploys'), { id: 'h2', url: 'https://m/api/hooks/t' });
  assert.deepEqual(sent.at(-1), ['/api/desktop/bot-hooks', 'POST', '{"botId":"b1","name":"Deploys"}']);
  answer = { ok: true, json: async () => ({}) };
  await assert.rejects(source.create('b1', 'x'), /did not make the webhook/);
  await source.remove('h 2');
  assert.deepEqual(sent.at(-1), ['/api/desktop/bot-hooks?id=h%202', 'DELETE', null]);
  answer = { ok: false, status: 409, json: async () => ({ error: 'too_many' }) };
  await assert.rejects(source.read(), /refused \(too_many\)/);
  answer = {
    ok: false,
    status: 500,
    json: async () => {
      throw new Error('html');
    },
  };
  await assert.rejects(source.read(), /refused \(500\)/);
  answer = { ok: true, json: async () => null };
  assert.deepEqual((await source.read()).notices, []);
  answer = {
    ok: true,
    json: async () => {
      throw new Error('not json');
    },
  };
  await assert.rejects(source.read(), /not json/);
  answer = null;
  await assert.rejects(source.read(), /Sign in/);
  await assert.rejects(createHookSource({ api: () => null }).read(), /Sign in/);
});

function world(sources: Record<string, any>) {
  let seq = 0;
  const db = new DatabaseSync(':memory:');
  migrate(db);
  const store = createStore({ db, now: () => 1, newId: () => `id-${++seq}` });
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'molly-events-'));
  const records = new Map<string, any>();
  const sent: any[] = [];
  const errors: Error[] = [];
  const chats = {
    records,
    isDeleted: () => false,
    get: (id: string) => records.get(id) ?? null,
    record: (id: string) => records.get(id) ?? null,
    patchMeta(id: string, patch: any) {
      const rec = records.get(id) ?? { segments: [{ kind: 'codex' }], updatedAt: 1, meta: {} };
      records.set(id, { ...rec, meta: { ...rec.meta, ...patch } });
      return true;
    },
  };
  const service = createMolly({
    enabled: () => true,
    openStore: () => store,
    dir: root,
    root,
    chats,
    chatStarter: {
      startCodex(_c: string, _w: any, o: any) {
        const id = `chat-${++seq}`;
        chats.patchMeta(id, o.meta);
        return id;
      },
    },
    controller: { state: { get: () => ({ turn: 'idle' }) } },
    send: async (chatId: string, item: any) => (
      sent.push({ chatId, bot: records.get(chatId)?.meta.bot, text: JSON.stringify(item) }), { action: 'started' }
    ),
    prefs: () => ({ defaultHarness: 'codex', permission: 'default' }),
    broadcast: () => {},
    fsOps: fs,
    newId: () => `id-${++seq}`,
  });
  const intake = createAskIntake({
    ...service.internals,
    enabled: () => true,
    setSettings: (b: string, p: any) => service.setSettings(b, p),
    broadcast: () => {},
    onError: (e: Error) => errors.push(e),
    sources,
  });
  return { service, store, intake, sent, errors, done: () => fs.rmSync(root, { recursive: true, force: true }) };
}

test('a notice wakes each bot whose automation matches, once, and the webhook source hears which reached their bots', async () => {
  const told: any[] = [];
  let notices: any[] = [{ id: 'n1', source: 'github', event: 'ci_failed', title: 'CI failed', url: 'https://x' }];
  const w = world({
    github: { read: async () => ({ events: [], notices, cursor: {} }) },
    webhook: {
      read: async () => ({
        events: [],
        notices: [
          {
            id: 'hook:c1',
            callId: 'c1',
            source: 'webhook',
            event: '123e4567-e89b-12d3-a456-426614174000',
            title: 'Webhook',
            url: null,
            body: 'b',
          },
        ],
        cursor: null,
      }),
      done: async (handled: any[]) => {
        told.push(handled.map((n) => n.callId));
        throw new Error('ack failed');
      },
    },
  });
  await w.intake.poll();
  assert.equal(w.sent.length, 0, 'no bot has automations: nothing is read');
  const molly = w.service.state().bots[0];
  const scout = w.service.createBot({ name: 'Scout' });
  w.service.setSettings(molly.id, { events: [{ id: 'a1', source: 'github', event: 'ci_failed', prompt: 'Look at CI' }] });
  w.service.setSettings(scout.id, {
    events: [
      { id: 'a2', source: 'github', event: 'ci_failed', prompt: 'Me too' },
      { id: 'a3', source: 'webhook', event: '123e4567-e89b-12d3-a456-426614174000', prompt: 'Deploy came' },
    ],
  });
  await w.intake.poll();
  assert.deepEqual(w.sent.map((x) => x.bot).sort(), [molly.id, scout.id, scout.id].sort());
  assert.match(w.sent.find((x) => x.bot === molly.id)!.text, /Look at CI[^]*CI failed/);
  assert.deepEqual(told, [['c1']]);
  assert.match(w.errors.at(-1)!.message, /ack failed/);
  const before = w.sent.length;
  await w.intake.poll();
  assert.equal(w.sent.length, before + 0, 'the same notices wake nobody twice');
  // a notice whose delivery fails is reported and not acknowledged
  notices = [{ id: 'n2', source: 'github', event: 'ci_failed', title: 'again', url: null }];
  (w.service.internals.botChats as any).tell = async () => {
    throw new Error('no chat');
  };
  await w.intake.poll();
  assert.match(w.errors.map((e) => e.message).join('|'), /no chat/);
  w.done();
});

test('bot_on_event makes an automation for a watched event, refuses others and past the limit; list and remove', async () => {
  const w = world({});
  const molly = w.service.state().bots[0];
  const registry = new Registry();
  registerMollyTools(registry, { service: w.service, owner: () => 'c1' });
  w.service.internals.botChats; // the chat below is the bot's Home Chat
  const { chatId } = await w.service.openChat(molly.id, 'home');
  const call = (name: string, args: any) => {
    try {
      return registry.tools.get(name).handler(args, { chatId });
    } catch (error: any) {
      return { refused: error.code };
    }
  };
  const registryOwned = new Registry();
  registerMollyTools(registryOwned, { service: w.service, owner: () => chatId });
  const run = (name: string, args: any) => {
    try {
      return registryOwned.tools.get(name).handler(args, {});
    } catch (error: any) {
      return { refused: error.code };
    }
  };
  assert.match(registryOwned.tools.get('bot_on_event').description, /github: review_requested/);
  const made = run('bot_on_event', { source: 'github', event: 'ci_failed', prompt: 'Look' });
  assert.equal(made.event, 'ci_failed');
  assert.deepEqual(run('bot_on_event', { source: 'github', event: 'push', prompt: 'x' }), { refused: 'bad_event' });
  assert.equal(run('bot_event_list', {}).length, 1);
  for (let i = 1; i < 20; i++) run('bot_on_event', { source: 'linear', event: 'assigned', prompt: `p${i}` });
  assert.deepEqual(run('bot_on_event', { source: 'linear', event: 'assigned', prompt: 'one more' }), { refused: 'too_many' });
  assert.deepEqual(run('bot_event_remove', { id: made.id }), { removed: made.id });
  assert.deepEqual(run('bot_event_remove', { id: 'nope' }), { refused: 'not_found' });
  assert.deepEqual(call('bot_event_list', {}), { refused: 'not_bot' });
  w.done();
});

test('words from outside never wake a bot at Full access: its automation waits for the owner to lower it', async () => {
  const w = world({
    github: {
      read: async () => ({
        events: [],
        notices: [{ id: 'n9', source: 'github', event: 'ci_failed', title: 'CI failed', url: null }],
        cursor: {},
      }),
    },
  });
  const molly = w.service.state().bots[0];
  w.service.setSettings(molly.id, { events: [{ id: 'a1', source: 'github', event: 'ci_failed', prompt: 'Look at CI' }] });
  w.service.updateBot(molly.id, { permission: 'full-access' });
  await w.intake.poll();
  assert.equal(w.sent.length, 0, 'nothing woke it');
  w.done();
});
