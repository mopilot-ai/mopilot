// One list of MCP servers for this Mac (electron/gateway, Settings › Connectors › MCP servers): a server switched off stops and offers nothing, one withheld from an agent is not offered to that agent's chats, Import copies Claude Code's and Codex's servers by main (no secret value reaches a window, the config files are never edited), and a command runs only when the window showed its exact line.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after } from 'node:test';
import { createRequire } from 'node:module';
import { fakeSafe } from './support/momo-fixtures.ts';
import { gatewayDir, gatewayWorld, fakeServer, tick, READ, http, stdio } from './support/gatewayWorld.ts';
import { httpServer } from './support/gatewayHttpServer.ts';

const require = createRequire(import.meta.url);
const { ManagedServers } = require('../electron/gateway/servers.cjs');
const { reviewed, commandLine } = require('../electron/gateway/review.cjs');
const { openGateway } = require('../electron/app/gatewayWiring.cjs');
const ipc = require('../electron/app/ipc/gateway.cjs');
const { Registry } = require('../electron/capabilities/contract/registry.cjs');

const settled = async () => {
  for (let i = 0; i < 40; i++) await tick();
};
const notes = () => fakeServer([{ name: 'read', description: 'reads', inputSchema: READ, annotations: { readOnlyHint: true } }]);

function scratch() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gateway-manage-'));
  after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('the store keeps a server’s switch and the agents it is withheld from, and drops what it does not know', async () => {
  const dir = gatewayDir();
  const file = path.join(dir, 'servers.json');
  const safe = fakeSafe();
  const servers = new ManagedServers({ file, safeStorage: safe, now: () => 5 });
  const a = await servers.add(http('alpha', 'https://alpha.example/mcp'));
  assert.equal(a.enabled, undefined);
  assert.deepEqual((await servers.setState(a.key, { enabled: false })).enabled, false);
  await servers.setState(a.key, { agent: 'codex', offered: false });
  await servers.setState(a.key, { agent: 'claude', offered: false });
  const again = new ManagedServers({ file, safeStorage: safe, now: () => 5 }).get(a.key);
  assert.equal(again.enabled, false);
  assert.deepEqual(again.off, ['claude', 'codex']);
  // offering it again, and switching it on, leave the entry as a new server's
  await servers.setState(a.key, { agent: 'claude', offered: true });
  await servers.setState(a.key, { agent: 'codex', offered: true, enabled: true });
  assert.deepEqual(servers.get(a.key), a);
  await assert.rejects(servers.setState(a.key, { agent: 'vim', offered: false }), /Not an agent/);
  await assert.rejects(servers.setState('nope', { enabled: false }), /no longer in the list/);
});

test('switching a server off stops it and takes its tools from every chat; on starts it again; a restart or the next start keeps it off', async () => {
  const w = gatewayWorld({ servers: { 'https://a.example/mcp': notes() } });
  const { key } = await w.gateway.add(http('a', 'https://a.example/mcp'));
  await settled();
  assert.equal(w.names().length, 1);
  let changes = 0;
  w.gateway.on('changed', () => changes++);
  await w.gateway.setEnabled(key, false);
  assert.deepEqual(w.names(), []);
  const off = w.gateway.view().servers[0];
  assert.deepEqual([off.enabled, off.status], [false, 'off']);
  assert.ok(changes > 0);
  const connects = w.s.connects.length;
  await w.gateway.restart(key);
  await w.gateway.sync();
  assert.equal(w.s.connects.length, connects);
  assert.equal(w.gateway.offeredTo(key, 'codex'), false);
  await w.gateway.setEnabled(key, true);
  await settled();
  assert.equal(w.names().length, 1);
  assert.equal(w.gateway.view().servers[0].status, 'ready');
  assert.equal(w.gateway.offeredTo(key, 'codex'), true);
});

test('a server withheld from an agent is offered to the others; a chat whose agent is unknown gets it only while none is withheld', async () => {
  const w = gatewayWorld({ servers: { 'https://a.example/mcp': notes() } });
  const { key } = await w.gateway.add(http('a', 'https://a.example/mcp'));
  assert.equal(w.gateway.offeredTo(key, null), true);
  await w.gateway.setAgent(key, 'codex', false);
  assert.deepEqual(
    ['codex', 'codex:thread', 'claude', 'acp:opencode', 'terminal:claude', null].map((k) => w.gateway.offeredTo(key, k)),
    [false, false, true, true, true, false],
  );
  assert.equal(w.gateway.view().servers[0].off[0], 'codex');
  assert.equal(w.gateway.offeredTo('["http","https://unknown/"]', 'codex'), true);
  await assert.rejects(w.gateway.setAgent(key, 'vim', false), /Not an agent/);
});

test('the wiring offers a server only to the chats of the agents it is not withheld from', async () => {
  const h = await httpServer(() => true);
  const userData = scratch();
  const live: any = {
    capabilities: new Registry(),
    chats: {
      records: new Map([
        ['codex-chat', { meta: {}, segments: [] }],
        ['claude-chat', { meta: {}, segments: [] }],
      ]),
    },
    controller: { ref: (id: string) => ({ kind: id === 'codex-chat' ? 'codex' : 'claude' }) },
  };
  const quit = new AbortController();
  live.gateway = openGateway({
    live,
    userData,
    safeStorage: fakeSafe(),
    broadcastAll: () => {},
    quitSignal: quit.signal,
    projectOf: async () => null,
    sources: { plugins: async () => [], claudeConfig: path.join(userData, 'none.json'), codexConfig: path.join(userData, 'none.toml') },
  });
  const { key } = await live.gateway.add({ name: 'Team', launch: { type: 'http', url: h.url, headers: {} } });
  await settled();
  const seen = (id: string) => live.capabilities.list({ chatId: id }).length;
  assert.deepEqual([seen('codex-chat'), seen('claude-chat')], [2, 2]);
  // MCP Apps opens with the gateway and reads the chat's permission from main's session settings (electron/mcpApps)
  live.controller.state = new Map([['codex-chat', { permission: 'full-access' }]]);
  assert.equal(live.mcpApps.chat.permission('codex-chat'), 'full-access');
  // a plan flag wins over what the permission says (a basic harness's own plan mode)
  live.controller.state.set('codex-chat', { permission: 'full-access', plan: true });
  assert.equal(live.mcpApps.chat.permission('codex-chat'), 'plan');
  live.controller.state.set('codex-chat', { permission: 'full-access' });
  await live.gateway.setAgent(key, 'codex', false);
  assert.deepEqual([seen('codex-chat'), seen('claude-chat')], [0, 2]);
  // a chat whose harness can't be read is not offered a server withheld from an agent
  live.controller.ref = () => {
    throw new Error('gone');
  };
  assert.equal(seen('claude-chat'), 0);
  assert.equal(live.mcpApps.chat.permission('claude-chat'), null);
  quit.abort();
});

const claudeJson = (userData: string, servers: unknown) => {
  const file = path.join(userData, 'claude.json');
  fs.writeFileSync(file, JSON.stringify({ mcpServers: servers }));
  return file;
};

function importWorld(extra: Record<string, unknown> = {}) {
  const w = gatewayWorld({ servers: { npx: notes(), 'https://remote.example/mcp': notes() } });
  const dir = scratch();
  const claudeConfig = claudeJson(dir, {
    files: { command: 'npx', args: ['-y', 'files srv'], env: { API_KEY: 'sk-secret-value' } },
    remote: { type: 'http', url: 'https://remote.example/mcp', headers: { Authorization: 'Bearer hush-hush' } },
    old: { type: 'sse', url: 'https://old.example/sse' },
    plain: { url: 'http://insecure.example/mcp' },
    ...extra,
  });
  const codexConfig = path.join(dir, 'config.toml');
  fs.writeFileSync(
    codexConfig,
    '[mcp_servers.files]\ncommand = "npx"\nargs = ["-y", "files srv"]\n\n[mcp_servers.other]\ncommand = "npx"\nargs = ["other"]\n',
  );
  w.gateway.sources = { plugins: async () => [], claudeConfig, codexConfig };
  return { ...w, claudeConfig, codexConfig };
}

test("Import names a key in an address's query among its secrets, and shows the address without it", async () => {
  const w = gatewayWorld({ servers: { 'https://keyed.example/mcp': notes() } });
  const dir = scratch();
  const claudeConfig = claudeJson(dir, { keyed: { type: 'http', url: 'https://keyed.example/mcp?api_key=SECRET123VALUEHERE' } });
  w.gateway.sources = { plugins: async () => [], claudeConfig, codexConfig: path.join(dir, 'config.toml') };
  const list = await w.gateway.importList();
  const e = list.find((x: any) => x.name === 'keyed');
  assert.equal(e.command, 'https://keyed.example/mcp');
  assert.deepEqual(e.secrets, ['api_key']);
  assert.doesNotMatch(JSON.stringify(list), /SECRET123VALUEHERE/);
});

test('Import lists the servers in both configs once each, with the exact command and the names of their secrets, never a value', async () => {
  const w = importWorld();
  const list = await w.gateway.importList();
  assert.doesNotMatch(JSON.stringify(list), /sk-secret-value|hush-hush/);
  const by = Object.fromEntries(list.map((e: any) => [e.name, e]));
  assert.equal(by.files.command, "npx -y 'files srv'");
  assert.deepEqual(by.files.secrets, ['API_KEY']);
  assert.equal(by.files.from, 'Claude Code');
  assert.deepEqual(by.remote.secrets, ['Authorization']);
  assert.equal(by.remote.command, 'https://remote.example/mcp');
  assert.equal(list.filter((e: any) => e.name === 'files').length, 1);
  assert.equal(by.other.from, 'Codex');
  assert.equal(by.old, undefined);
  assert.match(by.plain.problem, /https address/);
  assert.equal(by.files.already, false);
  const none = gatewayWorld();
  assert.deepEqual(await none.gateway.importList(), []);
  assert.deepEqual(await none.gateway.importServers([{ id: 'claude:files', command: 'x' }]), {
    added: 0,
    failed: [{ id: 'claude:files', error: 'It is no longer in that config' }],
  });
});

test('Import copies the chosen servers with their env and headers, edits no config, and refuses what changed, is gone, cannot run or already runs', async () => {
  const w = importWorld();
  const before = [fs.readFileSync(w.claudeConfig, 'utf8'), fs.readFileSync(w.codexConfig, 'utf8')];
  const list = await w.gateway.importList();
  const pick = (name: string, command?: string) => {
    const e = list.find((x: any) => x.name === name);
    return { id: e.id, command: command ?? e.command };
  };
  const r = await w.gateway.importServers([
    pick('files'),
    pick('remote'),
    pick('plain'),
    pick('other', 'something else'),
    { id: 'claude:ghost', command: 'x' },
  ]);
  assert.equal(r.added, 2);
  assert.deepEqual(
    r.failed.map((f: any) => f.error),
    [list.find((x: any) => x.name === 'plain').problem, 'It changed since you looked at it', 'It is no longer in that config'],
  );
  const kept = w.gateway.servers.list();
  assert.deepEqual(kept.find((s: any) => s.name === 'files').launch.env, { API_KEY: 'sk-secret-value' });
  assert.deepEqual(kept.find((s: any) => s.name === 'remote').launch.headers, { Authorization: 'Bearer hush-hush' });
  // the saved file is sealed, and the list a window reads holds no value
  assert.doesNotMatch(fs.readFileSync(path.join(w.dir, 'servers.json'), 'utf8'), /sk-secret-value|hush-hush/);
  assert.doesNotMatch(JSON.stringify(w.gateway.view()), /sk-secret-value|hush-hush/);
  assert.deepEqual([fs.readFileSync(w.claudeConfig, 'utf8'), fs.readFileSync(w.codexConfig, 'utf8')], before);
  // the same server again is already there
  const again = await w.gateway.importServers([pick('files')]);
  assert.deepEqual(again, { added: 0, failed: [{ id: pick('files').id, error: 'Already in the list' }] });
  assert.equal((await w.gateway.importList()).find((e: any) => e.name === 'files').already, true);
});

test('a pick the gateway then refuses to add (a changed name too long) is reported, and the others still copy', async () => {
  const w = importWorld({ [`${'n'.repeat(70)}`]: { command: 'npx', args: ['long'] } });
  const list = await w.gateway.importList();
  const long = list.find((e: any) => e.name.length > 64);
  assert.match(long.problem, /name/);
  const r = await w.gateway.importServers([{ id: long.id, command: long.command }]);
  assert.equal(r.added, 0);
  w.gateway.add = async () => {
    throw new Error('disk full');
  };
  const files = list.find((e: any) => e.name === 'files');
  assert.deepEqual((await w.gateway.importServers([{ id: files.id, command: files.command }])).failed[0].error, 'Disk full.');
  w.gateway.add = async () => {
    throw 'odd';
  };
  assert.equal((await w.gateway.importServers([{ id: files.id, command: files.command }])).failed[0].error, 'Odd.');
});

test('a command runs only with the exact line shown; an address needs none', () => {
  const spec = { launch: { type: 'stdio', command: 'npx', args: ['-y', "it's"] } };
  assert.equal(commandLine(spec.launch), "npx -y 'it'\\''s'");
  assert.equal(reviewed(spec, commandLine(spec.launch)), true);
  assert.equal(reviewed(spec, 'npx -y'), false);
  assert.equal(reviewed(spec, undefined), false);
  assert.equal(reviewed({ launch: { type: 'http' } }, undefined), true);
  assert.equal(reviewed(null, undefined), true);
  assert.equal(commandLine({ type: 'stdio' }), "''");
  assert.equal(commandLine({ type: 'http' }), '');
});

test('IPC: a command is added only with its line, the switches and Import answer, and bad input is refused', async () => {
  const userData = scratch();
  const live: any = { capabilities: new Registry(), chats: { records: new Map() }, controller: { ref: () => ({ kind: 'codex' }) } };
  const quit = new AbortController();
  const claudeConfig = claudeJson(userData, { files: { command: 'node', args: ['-e', '0'] } });
  live.gateway = openGateway({
    live,
    userData,
    safeStorage: fakeSafe(),
    broadcastAll: () => {},
    quitSignal: quit.signal,
    projectOf: async () => null,
    sources: { plugins: async () => [], claudeConfig, codexConfig: path.join(userData, 'none.toml') },
  });
  const handlers = new Map<string, Function>();
  ipc.register({ handle: (c: string, fn: Function) => handlers.set(c, fn) }, { live });
  const send = (c: string, ...a: any[]) => handlers.get(c)!({}, ...a);
  const spec = { name: 'Local', launch: { type: 'stdio', command: 'node', args: ['-e', '0'], env: {} } };
  assert.deepEqual(await send('gateway:add', spec), { ok: false, error: 'Review the command before it can run' });
  assert.deepEqual(await send('gateway:add', spec, 'node -e 1'), { ok: false, error: 'Review the command before it can run' });
  assert.deepEqual(await send('gateway:list'), { ok: true, state: 'ok', servers: [] });
  const added = await send('gateway:add', spec, 'node -e 0');
  assert.equal(added.ok, true);
  assert.deepEqual(await send('gateway:setEnabled', added.key, 'yes'), { ok: false, error: 'Not on or off' });
  assert.deepEqual(await send('gateway:setEnabled', added.key, false), { ok: true });
  assert.deepEqual(await send('gateway:setEnabled', 5, false), { ok: false, error: 'Not a managed server' });
  assert.deepEqual(await send('gateway:setAgent', added.key, 'claude', false), { ok: true });
  assert.deepEqual(await send('gateway:setAgent', added.key, 'vim', false), { ok: false, error: 'Not an agent the gateway knows' });
  assert.deepEqual(await send('gateway:setAgent', added.key, 3, false), { ok: false, error: 'Not an agent' });
  const view = (await send('gateway:list')).servers[0];
  assert.deepEqual([view.enabled, view.off, view.status], [false, ['claude'], 'off']);
  const found = await send('gateway:importList');
  assert.equal(found.found[0].already, true);
  assert.deepEqual(await send('gateway:import', 'all'), { ok: false, error: 'Not a list of servers' });
  assert.deepEqual(await send('gateway:import', [{ id: 1 }]), { ok: false, error: 'Not a list of servers' });
  assert.deepEqual(await send('gateway:import', [{ id: found.found[0].id, command: found.found[0].command, extra: 1 }]), {
    ok: true,
    added: 0,
    failed: [{ id: found.found[0].id, error: 'Already in the list' }],
  });
  quit.abort();
});

test('unused helpers keep the world honest', () => {
  assert.equal(stdio('a').launch.type, 'stdio');
});
