// A bot's deleted home folder comes back by itself: before a send, a new chat, and a write to its files.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createMolly } = require('../electron/molly/service.cjs');
const { openStore } = require('../electron/molly/store/index.cjs');
const { chatFolderGuard, missingFolderError } = require('../electron/session/chatFolderGuard.cjs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'molly-restore-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

let n = 0;
function setup(fsOps: any = fs) {
  const dir = path.join(tmp, String(++n));
  const root = path.join(dir, 'bots');
  fs.mkdirSync(dir, { recursive: true });
  const records = new Map<string, any>();
  const errors: Error[] = [];
  let enabled = true;
  const store = openStore({
    file: path.join(dir, 'molly.db'),
    now: Date.now,
    fsOps: fs,
  });
  const made: string[] = [];
  const start = async (cwd: string, _x: unknown, options: any) => {
    assert.ok(fs.existsSync(cwd), 'a chat starts in a folder that is there');
    const id = `chat-${made.push(cwd)}`;
    records.set(id, {
      meta: options.meta,
      segments: [{ kind: 'claude', nativeId: id }],
      updatedAt: made.length,
    });
    return id;
  };
  const service = createMolly({
    enabled: () => enabled,
    openStore: () => store,
    dir,
    root,
    chats: {
      records,
      get: (id: string) => records.get(id),
      patchMeta: (id: string, patch: object) => !!Object.assign(records.get(id).meta, patch),
    },
    chatStarter: { startClaude: start },
    controller: { state: new Map() },
    send: async () => undefined,
    prefs: () => ({}),
    broadcast: () => undefined,
    onError: (e: Error) => errors.push(e),
    fsOps,
    confinesRequests: () => true,
  });
  return { service, root, records, errors, off: () => (enabled = false) };
}

const guardOf = (service: any, cwd: string) =>
  chatFolderGuard({
    chatProject: async () => cwd,
    state: () => ({}),
    rebuild: (chatId: string, folder: string) => service.restoreHome(chatId, folder),
  });

test('a send in a bot chat whose home was deleted rebuilds the home, its template skills and remembered facts', async () => {
  const { service, root } = setup();
  const bot = service.createBot({
    name: 'Molly',
    harness: 'claude',
    template: 'pr-review',
  });
  const home = path.join(root, bot.slug);
  const skills = fs.readdirSync(path.join(home, 'skills'));
  assert.ok(skills.length);
  fs.appendFileSync(path.join(home, 'MEMORY.md'), '- The owner likes short answers\n');
  service.memoryFacts(bot.id);
  const { chatId } = await service.openChat(bot.id, 'side');
  fs.rmSync(root, { recursive: true });

  await guardOf(service, home)({ chatId });

  for (const file of ['SOUL.md', 'MEMORY.md', 'AGENTS.md', 'memory']) assert.ok(fs.existsSync(path.join(home, file)), file);
  assert.deepEqual(fs.readdirSync(path.join(home, 'skills')), skills);
  assert.match(JSON.stringify(service.memoryFacts(bot.id)), /short answers/);
});

test('a new chat and a SOUL.md save also rebuild the home; removing a bot does not', async () => {
  const { service, root } = setup();
  const bot = service.createBot({ name: 'Molly', harness: 'claude' });
  const home = path.join(root, bot.slug);
  fs.rmSync(root, { recursive: true });
  await service.openChat(bot.id, 'side');
  fs.rmSync(root, { recursive: true });
  service.updateSoul(bot.id, 'I am Molly.');
  assert.equal(fs.readFileSync(path.join(home, 'SOUL.md'), 'utf8'), 'I am Molly.\n');
  fs.rmSync(root, { recursive: true });
  assert.equal((await service.removeBot(bot.id)).home, home);
  assert.equal(fs.existsSync(home), false);
});

test("a request chat's own folder comes back; other folders, other chats and bots turned off are left alone", async () => {
  const { service, root, records, off } = setup();
  const bot = service.createBot({ name: 'Molly', harness: 'claude' });
  const { chatId } = await service.internals.botChats.open(bot, 'ask');
  const apart = path.join(root, '.requests', bot.id, 'one');
  await guardOf(service, apart)({ chatId });
  assert.ok(fs.existsSync(apart));

  const elsewhere = path.join(tmp, 'gone-project');
  await assert.rejects(guardOf(service, elsewhere)({ chatId }), {
    message: missingFolderError(elsewhere),
  });
  records.set('plain', { meta: {} });
  const home = path.join(root, bot.slug);
  assert.equal(service.restoreHome('plain', home), false);
  off();
  assert.equal(service.restoreHome(chatId, home), false);
});

test('a home that cannot be rebuilt is reported and the send is still refused by name', async () => {
  let broken = false;
  const fsOps = {
    ...fs,
    mkdirSync: (...a: any[]) => {
      if (broken) throw new Error('disk is read-only');
      return (fs.mkdirSync as any)(...a);
    },
  };
  const { service, root, errors } = setup(fsOps);
  const bot = service.createBot({ name: 'Molly', harness: 'claude' });
  const { chatId } = await service.openChat(bot.id, 'side');
  fs.rmSync(root, { recursive: true });
  broken = true;
  const home = path.join(root, bot.slug);
  await assert.rejects(guardOf(service, home)({ chatId }), {
    message: missingFolderError(home),
  });
  assert.equal(errors[0].message, 'disk is read-only');
});

test('a rebuild that fails halfway leaves no half-made home and is tried again; remembered facts add no history', async () => {
  let full = false;
  const fsOps = {
    ...fs,
    writeFileSync: (file: string, ...a: any[]) => {
      if (full && file.endsWith('AGENTS.md')) throw new Error('disk is full');
      return (fs.writeFileSync as any)(file, ...a);
    },
  };
  const { service, root, errors } = setup(fsOps);
  const bot = service.createBot({ name: 'Molly', harness: 'claude' });
  const home = path.join(root, bot.slug);
  const { chatId } = await service.openChat(bot.id, 'side');
  fs.appendFileSync(path.join(home, 'MEMORY.md'), '- Short answers\n');
  const facts = service.memoryFacts(bot.id);
  fs.rmSync(root, { recursive: true });
  full = true;
  await assert.rejects(guardOf(service, home)({ chatId }), { message: missingFolderError(home) });
  assert.equal(fs.existsSync(home), false);
  assert.equal(errors[0].message, 'disk is full');
  full = false;
  await guardOf(service, home)({ chatId });
  assert.ok(fs.existsSync(path.join(home, 'AGENTS.md')));
  assert.deepEqual(service.memoryFacts(bot.id), facts);
  assert.equal(service.store.memory.list(bot.id, 50).length, 0);
});

test("a request chat's folder that cannot be made is reported and the send refused", async () => {
  let broken = false;
  const fsOps = {
    ...fs,
    mkdirSync: (file: string, ...a: any[]) => {
      if (broken) throw new Error('disk is read-only');
      return (fs.mkdirSync as any)(file, ...a);
    },
  };
  const { service, root, errors } = setup(fsOps);
  const bot = service.createBot({ name: 'Molly', harness: 'claude' });
  const { chatId } = await service.internals.botChats.open(bot, 'ask');
  const parent = path.join(root, '.requests', bot.id);
  const apart = path.join(parent, fs.readdirSync(parent)[0]);
  fs.rmSync(apart, { recursive: true });
  broken = true;
  await assert.rejects(guardOf(service, apart)({ chatId }), { message: missingFolderError(apart) });
  assert.equal(errors[0].message, 'disk is read-only');
});

test("the app's guard reaches the bots through its live services, and does nothing before they are up", async () => {
  const { service, root } = setup();
  const bot = service.createBot({ name: 'Molly', harness: 'claude' });
  const { chatId } = await service.openChat(bot.id, 'side');
  const home = path.join(root, bot.slug);
  fs.rmSync(root, { recursive: true });
  const live: { molly?: any } = {};
  const guard = chatFolderGuard({ chatProject: async () => home, state: () => ({}), live });
  await assert.rejects(guard({ chatId }), { message: missingFolderError(home) });
  live.molly = service;
  await guard({ chatId });
  assert.ok(fs.existsSync(home));
});
