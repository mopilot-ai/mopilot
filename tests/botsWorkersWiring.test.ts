// The bot worker tool as the app wires it (app/ipc/molly.cjs): the owner's saved projects read from disk, a folder noted from a typed message, and the odd inputs the folder and brief rules meet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { world } from './support/molly-ipc-world.ts';

const require = createRequire(import.meta.url);
const { Registry } = require('../electron/capabilities/contract/registry.cjs');
const { ProjectsStore } = require('../electron/platform/projects.cjs');
const { createWorkers, workerParts } = require('../electron/molly/workers.cjs');

const dir = (name: string) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `bots-wiring-${name}-`)));

test('the app reads the owner’s saved projects for a worker, and a failure to note a folder never stops the message', async () => {
  const shop = dir('shop');
  const asked: any[] = [];
  const registry = new Registry();
  const orchestrator = {
    mayStart: () => false,
    start: async (chatId: string, raw: any, ctx: any) => (asked.push([chatId, raw, ctx]), { status: 'proposed', task_id: 't1' }),
  };
  const w = world({ capabilities: registry, orchestrator });
  new ProjectsStore(path.join(w.dir, 'projects.json')).add({ path: shop, name: 'Shop' });
  const bot = w.service.createBot({ name: 'Molly' });
  const { chatId: home } = await w.service.openChat(bot.id, 'home');
  w.service.addItem(bot.id, { title: 'Fix the cart', status: 'planned' });
  const segment = w.chats.records.get(home).segments.at(-1);
  const key = segment.kind === 'codex' ? segment.nativeId : `${segment.kind}:${segment.nativeId}`;
  const out = await registry.invoke(home, key, 'bot_worker_start', { item: 1, task: 'Fix it', project: 'shop' });
  assert.equal(out.ok, true, out.error?.message);
  assert.equal(asked[0][2].place.folder, shop);
  assert.equal(asked[0][1].initiation, 'own_initiative');

  const elsewhere = dir('named');
  const message = { chatId: home, item: { text: `Work in ${elsewhere}`, opts: { human: true, typed: true } } };
  await w.live.controller.beforeDispatch(message);
  assert.deepEqual(w.service.workerTools.namedBy(bot.id), [elsewhere]);
  w.service.botOfChat = () => {
    throw new Error('store closed');
  };
  await assert.doesNotReject(() => w.live.controller.beforeDispatch(message));
});

/** The folder and brief rules over a small service of their own, so each odd input can be given. */
function rules(o: { projects: any[]; fsOps?: any; purpose?: string; started?: any; settings?: any; info?: any; home?: string }) {
  const asked: any[] = [];
  const proposals: Record<string, any> = {};
  let settings = o.settings ?? {};
  const parts = workerParts({
    enabled: () => true,
    chats: { records: new Map() },
    linkItem: () => null,
    homeOf: () => '/bot-home',
    requireBot: () => ({ settings }),
    setSettings: (_id: string, patch: object) => (settings = { ...settings, ...patch }),
    fsOps: o.fsOps ?? fs,
    home: o.home,
  });
  const service = {
    ...parts,
    bot: () => ({ name: 'Molly', purpose: o.purpose }),
    item: () => ({ number: 1, title: 'Fix', status: 'planned' }),
  };
  const orchestrator = {
    mayStart: () => true,
    start: async (_chat: string, raw: any) => (asked.push(raw), o.started ?? { status: 'started', chat_id: 'w', name: 'w' }),
    o: { worktreeInfo: () => o.info ?? null },
    journal: { data: { proposals: {} }, change: () => undefined, proposal: (id: string) => proposals[id] },
  };
  const workers = createWorkers({ service, orchestrator: () => orchestrator, projects: () => o.projects });
  return { asked, parts, proposals, start: (args: any) => workers.start({ item: 1, task: 'x', ...args }, 'b', 'home') };
}

test('a project with no name goes by its folder, ~ is the owner’s home, and what the start said comes back', async () => {
  const home = dir('home');
  const shop = path.join(home, 'shop');
  fs.mkdirSync(shop);
  const t = rules({
    projects: [{ path: shop }],
    home,
    purpose: 'Keep the shop working.',
    started: { status: 'started', chat_id: 'w', name: 'w', folder: shop, worktree: true, error: 'the first message did not go' },
  });
  const out = await t.start({ project: 'shop', harness: 'codex', model: '', permission_mode: 7, background: 'Keep the API' });
  assert.equal(out.branch, null);
  assert.equal(out.error, 'the first message did not go');
  assert.equal(t.asked[0].harness, 'codex');
  assert.equal('model' in t.asked[0], false);
  assert.equal('permission_mode' in t.asked[0], false);
  assert.match(t.asked[0].background, /a bot for: Keep the shop working\. This is item #\d+: [\s\S]*From Molly:\nKeep the API/);
  assert.doesNotMatch(t.asked[0].background, /\.\./, 'its own full stop is not doubled');
  await assert.rejects(() => t.start({ project: '~' }), { code: 'unknown_folder' });
  assert.equal((await t.start({ project: '~/shop' })).status, 'started');
});

test('a folder that is gone or cannot be read is not a place to work', async () => {
  const gone = rules({ projects: [{ name: 'Shop', path: '/nowhere/at/all' }] });
  await assert.rejects(() => gone.start({ project: 'Shop' }), { code: 'no_folder' });
  const unreadable = rules({
    projects: [],
    fsOps: {
      realpathSync: (p: string) => p,
      statSync: () => {
        throw new Error('EACCES');
      },
    },
  });
  await assert.rejects(() => unreadable.start({ project: '/locked' }), { code: 'no_folder' });
  assert.deepEqual(unreadable.parts.workerTools.foldersIn('look in /locked'), []);
});

test('a home folder that is not there still leaves the disk root out, and a card without an item starts with none', async () => {
  const elsewhere = dir('elsewhere');
  const t = rules({ projects: [], home: '/nowhere/home' });
  t.parts.noteWords('b', `a / b, then ${elsewhere}`);
  await assert.rejects(() => t.start({ project: '/' }), { code: 'unknown_folder' });
  assert.equal((await t.start({ project: elsewhere })).status, 'started');
  t.proposals.task_x = { parentId: 'home', args: { title: 'Again' } };
  const next = await t.start({ proposal_id: 'task_x' });
  assert.equal(next.item, null);
});
