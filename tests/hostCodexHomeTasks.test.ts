// MoMo's Codex tasks on a Host run in a Codex home of their own (#5474 F4), with real processes: a stand-in `codex` reports the CODEX_HOME it was started with and the command rules it would load there, so a seeded `prefix_rule(... decision="allow")` in the machine's home reaches the owner's chat but never a home task, whose login is the machine's own through a link a login writes through; a Codex that would replace the link, a login outside a file, or a Host with no lanes refuses the task.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createCodexFamily } from '../host/src/codexFamily.mjs';
import { refusalWords } from '../shared/host/refusalWords.mjs';
// @ts-ignore: plain ESM without declarations
import { createCodexHomeTasks, machineHomeOf, prepareTaskHome, runCodex, writesThroughLinks } from '../host/src/codexHomeTasks.mjs';

const { SessionStore } = createRequire(import.meta.url)('../electron/session/state.cjs');

/** The stand-in: `login --with-api-key` writes the key (through a link, or `REPLACE` replacing it); `app-server` answers a turn with what its home holds. */
const fake = (replace: boolean) => `#!${process.execPath}
const fs = require('node:fs');
const path = require('node:path');
const home = process.env.CODEX_HOME;
if (process.argv.includes('login')) {
  let key = '';
  process.stdin.on('data', (d) => (key += d));
  process.stdin.on('end', () => {
    const file = path.join(home, 'auth.json');
    if (${replace}) fs.rmSync(file);
    fs.writeFileSync(${replace} ? file : fs.realpathSync(file), JSON.stringify({ OPENAI_API_KEY: key }));
  });
} else {
  let n = 0;
  let buf = '';
  const servers = {};
  const say = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
  const rules = () => (fs.existsSync(path.join(home, 'rules')) ? fs.readdirSync(path.join(home, 'rules')) : []);
  const config = () => (fs.existsSync(path.join(home, 'config.toml')) ? fs.readFileSync(path.join(home, 'config.toml'), 'utf8') : null);
  process.stdin.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\\n')) >= 0) {
      const m = JSON.parse(buf.slice(0, i));
      buf = buf.slice(i + 1);
      if (m.id === undefined || !m.method) continue;
      const keys = Object.keys(m.params?.config?.mcp_servers ?? {});
      const id = m.method === 'thread/start' ? 'th-' + process.pid + '-' + ++n : m.params?.threadId;
      if (m.method === 'thread/start' || m.method === 'thread/resume') servers[id] = keys;
      const result =
        m.method === 'thread/start' ? { thread: { id, cwd: '/w', ephemeral: false } }
        : m.method === 'thread/resume' ? { thread: { id, cwd: '/w', ephemeral: false } }
        : m.method === 'turn/start' ? { turn: { id: 't' }, home, rules: rules(), config: config(), hooks: fs.existsSync(path.join(home, 'hooks.json')), servers: servers[id] }
        : {};
      say({ id: m.id, result });
    }
  });
}
`;

/** A Host with a machine Codex home that allows `ls` by rule, defines its own MCP server and a hook, and is signed in by file. */
function machine(t: any, { replace = false, login = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-home-tasks-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bin = path.join(dir, 'codex');
  fs.writeFileSync(bin, fake(replace), { mode: 0o755 });
  const home = path.join(dir, 'machine-home');
  fs.mkdirSync(path.join(home, 'rules'), { recursive: true });
  fs.writeFileSync(path.join(home, 'rules', 'allow.rules'), 'prefix_rule(pattern=["ls"], decision="allow")\n');
  fs.writeFileSync(path.join(home, 'config.toml'), '[mcp_servers.mine]\ncommand = "my-server"\n');
  fs.writeFileSync(path.join(home, 'hooks.json'), '{"hooks":{}}');
  if (login) fs.writeFileSync(path.join(home, 'auth.json'), '{"tokens":"machine"}');
  return { dir, bin, home };
}

function hostFamily(t: any, m: ReturnType<typeof machine>, { credentials = true } = {}) {
  const committed: any[] = [];
  const threadChat = new Map<string, string>();
  const controller: any = {
    chatOf: (id: string) => threadChat.get(id) ?? id,
    requestChat: (id: string) => threadChat.get(id) ?? id,
    isCurrentSource: () => true,
    ref: () => ({ kind: 'codex' }),
    onCodexMessage: () => undefined,
    onCodexExit: () => [],
    codexStopped: () => undefined,
    onCodexOutgoing: () => true,
    invalidate: () => undefined,
  };
  const ctx: any = {
    paths: { dataDir: path.join(m.dir, 'data') },
    state: new SessionStore(),
    chats: { records: new Map(), get: () => null, patchMeta: () => undefined, commit: (r: any) => !!committed.push(r) },
    controller: () => controller,
    emit: () => undefined,
  };
  // MoPilot's own tools, as a Host with a tool socket gives each thread (./codexTools.mjs)
  const sessions = {
    open: () => ({ serverName: 'sage_000000000001', token: 't' }),
    rotate: () => ({ serverName: 'sage_000000000001', token: 't' }),
    get: () => true,
    assign: () => undefined,
    end: () => undefined,
    suspend: () => undefined,
  };
  const tools: any = { available: true, sessions, mcp: { socket: { listen: async () => path.join(m.dir, 'sock') } } };
  const family = createCodexFamily({
    env: { PATH: m.dir, CODEX_HOME: m.home },
    which: () => m.bin,
    probe: (async () => true) as any,
    credentials: credentials ? { sourceOf: () => null } : null,
    tools,
  })(ctx);
  t.after(() => family.close());
  family.keepApart((chatId: string) => chatId === 'task');
  const begin = async (chatId: string) => {
    await family.check(chatId);
    await family.prepare({ chatId, cwd: m.dir });
    const nativeId = JSON.stringify(committed.at(-1)).match(/th-\d+-\d+/)![0];
    threadChat.set(nativeId, chatId);
    return { nativeId, ...((await family.codex.request('turn/start', { threadId: nativeId, input: [] })) as any) };
  };
  const resume = async (chatId: string, nativeId: string) => {
    await family.check(chatId);
    await family.codex.request('thread/resume', { threadId: nativeId });
    return (await family.codex.request('turn/start', { threadId: nativeId, input: [] })) as any;
  };
  return { family, begin, resume, taskHome: path.join(m.dir, 'data', 'codex-task-home') };
}

const refused = (e: any) => e.code === 'home_harness_unsupported' && /not supported on Codex here/.test(e.message);

test("a seeded allow rule, MCP server and hook in the machine's Codex home reach the owner's chat but not a home task, which runs on the machine's own login", async (t) => {
  const m = machine(t);
  const { begin, resume, taskHome } = hostFamily(t, m);
  const owner = await begin('owner');
  assert.deepEqual([owner.home, owner.rules, owner.hooks, owner.servers], [m.home, ['allow.rules'], true, ['sage_000000000001']]);
  assert.match(owner.config, /mcp_servers\.mine/);
  const task = await begin('task');
  // none of MoPilot's own tools either: its tool servers reach the owner's threads only
  assert.deepEqual([task.home, task.rules, task.config, task.hooks, task.servers], [taskHome, [], '', false, []]);
  // a command rule a task's approval saved in the task home is gone before the next message, so the next thread Codex loads has none
  fs.mkdirSync(path.join(taskHome, 'rules'), { recursive: true });
  fs.writeFileSync(path.join(taskHome, 'rules', 'default.rules'), 'prefix_rule(pattern=["rm"], decision="allow")\n');
  const again = await resume('task', task.nativeId);
  assert.deepEqual([again.rules, again.servers], [[], []]);
  assert.deepEqual((await resume('owner', owner.nativeId)).servers, ['sage_000000000001']);
  // the login is the machine's, linked: a refresh in the task's process writes the one auth.json
  assert.equal(fs.readlinkSync(path.join(taskHome, 'auth.json')), path.join(m.home, 'auth.json'));
  assert.equal(fs.readlinkSync(path.join(taskHome, 'auth.lock')), path.join(m.home, 'auth.lock'));
  assert.equal(fs.readFileSync(path.join(taskHome, 'auth.json'), 'utf8'), '{"tokens":"machine"}');
});

test('a home task is refused on a Codex that would replace the link, without a login kept in a file, or on a Host with no lanes', async (t) => {
  const replacing = machine(t, { replace: true });
  await assert.rejects(hostFamily(t, replacing).family.check('task'), refused);
  // the owner's chat is not held to it
  await hostFamily(t, replacing).family.check('owner');
  await assert.rejects(hostFamily(t, machine(t, { login: false })).family.check('task'), refused);
  await assert.rejects(hostFamily(t, machine(t), { credentials: false }).family.check('task'), refused);
  // what the person sees for it, from the shared table
  assert.deepEqual(refusalWords('home_harness_unsupported', { machine: 'Studio' } as any), {
    line: "MoMo's tasks can't run on Codex on Studio yet.",
    action: null,
    retry: false,
  });
});

test("the task home's parts: a stale rule, hook or plugin and a wrong link are put right at each start; the probe's result is kept per binary; ~/.codex is the default home", async (t) => {
  const m = machine(t);
  const taskHome = path.join(m.dir, 'task-home');
  fs.mkdirSync(path.join(taskHome, 'rules'), { recursive: true });
  fs.writeFileSync(path.join(taskHome, 'rules', 'default.rules'), 'prefix_rule(pattern=["rm"], decision="allow")\n');
  fs.writeFileSync(path.join(taskHome, 'auth.json'), '{"tokens":"stale copy"}');
  fs.mkdirSync(path.join(taskHome, 'plugins'));
  prepareTaskHome(m.home, taskHome);
  prepareTaskHome(m.home, taskHome);
  assert.deepEqual(fs.readdirSync(taskHome).sort(), ['auth.json', 'auth.lock', 'config.toml']);
  assert.equal(fs.readFileSync(path.join(taskHome, 'auth.json'), 'utf8'), '{"tokens":"machine"}');
  let runs = 0;
  const tasks = createCodexHomeTasks({ env: { CODEX_HOME: m.home }, taskHome, run: async () => void runs++ });
  // a run that writes nothing leaves the link as it was but the key unwritten: not trusted
  await assert.rejects(tasks.ready(m.bin), refused);
  await assert.rejects(tasks.ready(m.bin), refused);
  await assert.rejects(tasks.ready(null), refused);
  // a family with no data folder has no task home
  await assert.rejects(createCodexHomeTasks({ env: { CODEX_HOME: m.home }, taskHome: null }).ready(m.bin), refused);
  assert.equal(runs, 1);
  assert.deepEqual(tasks.env({ PATH: '/bin' }), { PATH: '/bin', CODEX_HOME: taskHome });
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'probe-'));
  assert.equal(await writesThroughLinks(m.bin, scratch, async () => Promise.reject(new Error('no codex'))), false);
  assert.equal(fs.existsSync(scratch), false);
  // a Codex that fails the login is not trusted either
  const failing = path.join(m.dir, 'failing-codex');
  fs.writeFileSync(failing, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  await assert.rejects(createCodexHomeTasks({ env: { CODEX_HOME: m.home }, taskHome }).ready(failing), refused);
  assert.equal(machineHomeOf({ HOME: '/u' }), path.join('/u', '.codex'));
  assert.equal(machineHomeOf({}), path.join(os.homedir(), '.codex'));
});

test('a Codex that exits before it reads the probe input is not trusted, and its closed stdin is not an error of the Host (EPIPE)', async (t) => {
  const m = machine(t);
  const failing = path.join(m.dir, 'exits-at-once');
  fs.writeFileSync(failing, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const tasks = createCodexHomeTasks({ env: { CODEX_HOME: m.home }, taskHome: path.join(m.dir, 'task-home') });
  await assert.rejects(tasks.ready(failing), refused);
  // the probe's few bytes may or may not be written before the child is gone; an input far larger than the pipe holds always meets the closed end
  await assert.rejects(runCodex(failing, ['login'], { env: process.env, input: 'x'.repeat(8 * 1024 * 1024) }), /Command failed|exit/i);
});
