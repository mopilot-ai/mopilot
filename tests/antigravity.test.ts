// Antigravity over ACP (the standalone server or `agy acp`): detection, launch, admission, sign-in and chat-owned tool channels.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { setup, fakeSpawn, INIT, dir } from './support/acp-host/fixture.ts';
import { ACP_CATALOG } from '../shared/harnessCatalog.mjs';

const require = createRequire(import.meta.url);
const Q = require('../electron/harness/quirks/index.cjs');
const { resolveBasic } = require('../electron/harness/detect.cjs');
const { probe, Admission } = require('../electron/harness/admission.cjs');
const { DEFAULTS } = require('../electron/platform/flags.cjs');
const { harnessInfo } = await import('../src/harness/registry.ts');
const { installLines } = await import('../shared/harnessInstall.mjs');

const ID = 'antigravity';
const BIN = '/tools/agy_acp_server.par';
const q = () => Q.quirks(ID);
// The capabilities and auth method names returned by Google's ACP server 1.4.3, without signing in.
const initialize = () =>
  INIT(
    {
      loadSession: true,
      promptCapabilities: { image: true, audio: true, embeddedContext: true },
      mcpCapabilities: { http: true, sse: true },
      sessionCapabilities: { list: {}, resume: {} },
    },
    {
      agentInfo: { name: 'antigravity-acp', title: 'Google Antigravity', version: '1.4.3' },
      authMethods: [{ id: 'oauth-personal', name: 'Log in with Google' }],
    },
  );

test('Antigravity is a basic harness with its own ACP binary, install guidance and kill switch', () => {
  const info = harnessInfo('acp:antigravity')!;
  assert.ok(Q.ids().includes(ID));
  assert.deepEqual(Q.validate(q()), []);
  assert.equal(info.label, 'Antigravity');
  assert.equal(info.vendor, 'Google');
  assert.equal(info.tier, 'basic');
  assert.equal(info.channel, 'acp');
  assert.deepEqual(info.detect.bins, q().bins);
  assert.equal(DEFAULTS['harness.acp.antigravity.enabled'], true);
  assert.equal(info.resumeCommand('native-id'), null, 'ACP sessions are not agy CLI conversations');
  assert.deepEqual(info.versions.tested, [], 'initialize alone is not an admission or conformance pass');
  // Google's official agy installer and its Homebrew cask, for macOS and Linux; no Windows line
  for (const os of ['darwin', 'linux'])
    assert.deepEqual(
      installLines(info.kind, os, { npm: false, brew: true, npmWritable: null }).map((l) => [l.via, l.command]),
      [
        ['script', 'curl -fsSL https://antigravity.google/cli/install.sh | bash'],
        ['brew', 'brew install --cask antigravity-cli'],
      ],
    );
  assert.deepEqual(installLines(info.kind, 'win32', null), []);
  assert.equal(info.install.docs, 'https://antigravity.google/docs/cli/install');
  assert.deepEqual(ACP_CATALOG.antigravity.appBundles, ['Antigravity.app', 'Antigravity IDE.app']);
});

test('detection accepts the agy CLI, the official server names and a manual path, preferring the CLI', () => {
  const find = (...names: string[]) =>
    resolveBasic(ID, { env: {}, which: (bin: string) => (names.includes(bin) ? `/tools/${bin}` : null), known: [] });
  for (const bin of ['agy_acp_server.par', 'agy_acp_server', 'agy_acp_server.exe', 'agy', 'agy.exe'])
    assert.equal(find(bin), `/tools/${bin}`);
  assert.equal(find('agy', 'agy_acp_server.par'), '/tools/agy');
  assert.equal(find('antigravity'), null);
  assert.equal(resolveBasic(ID, { env: {}, manual: BIN, exists: () => true }), BIN);
});

test('launch preserves the official Linux uid argument and disables startup syslog on every platform', async () => {
  for (const platform of ['darwin', 'linux', 'win32']) {
    assert.deepEqual(await q().launch({ bin: BIN, platform }), {
      args: [...(platform === 'linux' ? ['--uid='] : []), '--nosyslog_on_start'],
    });
  }
  assert.deepEqual(await q().launch({ bin: BIN }), await q().launch({ bin: BIN, platform: process.platform }));
  assert.deepEqual(await q().launch({}), await q().launch({ bin: BIN }), 'no path is the server as before');
  assert.equal(Q.anchorOf(q(), 'unknown-mode'), 'ask');
  // agy 1.5.20's session modes: default, accept-edits, auto and plan; its auto runs rm, rm -rf and curl | sh with no request, so it is Full access
  assert.deepEqual(
    ['default', 'accept-edits', 'auto', 'plan'].map((m) => Q.anchorOf(q(), m)),
    ['ask', 'auto', 'full', 'readOnly'],
  );
  assert.deepEqual(q().plan, { mode: 'plan' });
  // the composer shows them as MoPilot's own permission rows; accept-edits keeps its own name, and no row is Approve for me
  assert.deepEqual(q().permissionModes, { plan: 'read-only', default: 'default', auto: 'full-access' });
  assert.equal(Object.values(q().permissionModes).includes('auto-review'), false);
  assert.equal(q().fullAccess, undefined);
  assert.equal(Q.isolates(ID), false, 'no unverified isolation contract for MoMo');
  assert.equal(q().mcpScope, undefined, 'each chat owns a process until session-scoped MCP is verified');
});

test('the agy CLI runs its acp command with telemetry off, without the server flags it refuses', async () => {
  // agy 1.5.20 answers initialize and session/new over `agy acp`, and quits with its usage on --nosyslog_on_start;
  // its own privacy switch is --disable-telemetry
  for (const bin of ['/Users/me/.local/bin/agy', 'C:\\tools\\agy.exe', 'C:\\npm\\agy.cmd', '/opt/AGY.EXE'])
    for (const platform of ['darwin', 'linux', 'win32'])
      assert.deepEqual(await q().launch({ bin, platform }, async () => '1.5.20'), {
        args: ['acp', '--disable-telemetry', '--process-per-session'],
      });
  for (const bin of ['/tools/agy_acp_server', '/tools/agy-wrapper', '/tools/notagy', '/agy/agy_acp_server.exe'])
    assert.deepEqual((await q().launch({ bin, platform: 'darwin' })).args, ['--nosyslog_on_start'], bin);
});

test('binGroups splits bins by program: every bin in exactly one non-empty group', () => {
  assert.deepEqual(q().binGroups.flat(), q().bins);
  const bad = (binGroups: unknown) => Q.validate({ ...q(), binGroups });
  assert.deepEqual(bad(undefined), []);
  for (const groups of ['agy', [['agy_acp_server.par'], 'agy'], [[], q().bins], [q().bins, ['other']], [['agy']]])
    assert.deepEqual(bad(groups), ['binGroups'], JSON.stringify(groups));
});

test('only the agy CLI has a terminal sign-in (agy acp --login); the standalone server has none', () => {
  for (const bin of ['/Users/me/.local/bin/agy', 'C:\\tools\\agy.exe']) assert.deepEqual(q().loginFor(bin), ['agy', 'acp', '--login']);
  for (const bin of [BIN, '/tools/agy_acp_server', 'C:\\tools\\agy_acp_server.exe']) assert.equal(q().loginFor(bin), null);
  assert.deepEqual(Q.validate({ ...q(), loginFor: 'agy', usable: true }), ['loginFor', 'usable']);
});

test("the admission list offers `agy acp --login` only for the agy it found, never for the standalone server's", () => {
  const login = (bin: string | null) =>
    new Admission({
      ids: [ID],
      file: `${dir}/login-${Math.random()}.json`,
      quirks: Q.quirks,
      resolveBin: () => bin,
      env: () => ({}),
      tools: {},
      dataDir: dir,
    }).list()[0].login;
  assert.deepEqual(login('/Users/me/.local/bin/agy'), ['agy', 'acp', '--login']);
  assert.equal(login(BIN), null);
  assert.equal(login(null), null, 'nothing found, nothing to sign in to');
});

test('agy signs in itself over ACP: Log in with Google is the primary method, the terminal login only a fallback', () => {
  assert.deepEqual(q().signIn, { primary: 'oauth-personal' });
  for (const bad of ['oauth-personal', {}, { primary: '' }, { primary: 3 }])
    assert.deepEqual(Q.validate({ ...q(), signIn: bad }), ['signIn']);
  assert.deepEqual(Q.validate({ ...q(), signIn: null }), []);
  const list = (bin: string | null) =>
    new Admission({
      ids: [ID],
      file: `${dir}/signin-${Math.random()}.json`,
      quirks: Q.quirks,
      resolveBin: () => bin,
      env: () => ({}),
      tools: {},
      dataDir: dir,
    }).list()[0];
  // a binary is found: the row says which method is primary (checking, until the first probe has run)
  assert.deepEqual(list('/Users/me/.local/bin/agy').signIn, { primary: 'oauth-personal' });
  assert.equal('signIn' in list(null), false, 'nothing found, nothing to sign in to');
  assert.equal(
    'signIn' in
      new Admission({
        ids: ['kimi'],
        file: `${dir}/k-${Math.random()}.json`,
        quirks: Q.quirks,
        resolveBin: () => '/x/kimi',
        env: () => ({}),
        tools: {},
        dataDir: dir,
      }).list()[0],
    false,
    'a harness whose quirks name none has none',
  );
});

test('telemetry is off for an agy that takes the flag (1.5.20 on), spelled from its own version; the privacy defaults say so', async () => {
  assert.ok(q().privacyDefaults.some((d: string) => d.startsWith('--disable-telemetry')));
  const args = async (version: string | null, bin = '/x/agy') => (await q().launch({ bin, env: { A: '1' } }, async () => version)).args;
  assert.deepEqual(await args('1.5.20'), ['acp', '--disable-telemetry', '--process-per-session']);
  assert.deepEqual(await args('agy 2.0.1 (abc)'), ['acp', '--disable-telemetry', '--process-per-session']);
  assert.deepEqual(await args('1.5.19'), ['acp'], 'an older agy would quit on a flag it does not know');
  assert.deepEqual(await args('1.5.18'), ['acp']);
  assert.deepEqual(await args(null), ['acp'], 'an unreadable version gets what every agy with acp takes');
  assert.deepEqual(await args('dev'), ['acp']);
  assert.equal((await args('1.5.20', BIN)).includes('--disable-telemetry'), false, 'the standalone server does not take it');
  // the version is asked of the binary that runs, in the chat's environment
  const asked: any[] = [];
  await q().launch({ bin: '/x/agy', env: { A: '1' } }, async (...a: any[]) => (asked.push(a), '1.5.20'));
  assert.deepEqual(asked, [['/x/agy', { env: { A: '1' } }]]);
});

test('an agy before `acp` (below 1.5.18) is not usable; a newer, unreadable or server copy is', () => {
  const usable = (bin: string, version: string | null) => q().usable({ bin, version });
  assert.equal(usable('/x/agy', '1.4.7'), false);
  assert.equal(usable('/x/agy', '1.5.17'), false);
  assert.equal(usable('/x/agy', '1.5.18'), true);
  assert.equal(usable('/x/agy', '1.5.19'), true);
  assert.equal(usable('/x/agy', 'agy 1.5.20 (abc)'), true);
  assert.equal(usable('/x/agy', '1.5.21'), true);
  assert.equal(usable('/x/agy', '2.0.0'), true);
  assert.equal(usable('/x/agy', null), true);
  assert.equal(usable('/x/agy', 'dev'), true);
  assert.equal(usable(BIN, '1.4.3'), true, 'the server numbers its versions apart');
});

test('admission requires ACP v1 and the MoPilot tool handshake; sign-in and failures remain visible', async () => {
  for (const outcome of ['admitted', 'signin', 'no-tools', 'bad-protocol']) {
    const sp = fakeSpawn({
      initialize: () => (outcome === 'bad-protocol' ? { protocolVersion: 2 } : initialize()),
      'session/new': () => {
        if (outcome === 'signin') throw Object.assign(new Error('Authentication required'), { code: -32000 });
        return { sessionId: 'antigravity-session' };
      },
    });
    const ended: string[] = [];
    const result = await probe(ID, {
      quirks: Q.quirks,
      resolveBin: () => BIN,
      env: () => ({}),
      dataDir: dir,
      spawnFn: sp.spawnFn,
      tools: {
        prepare: async () => ({ mcpServers: [{ name: 'sage_0123456789ab', command: '/tools/sage-mcp', args: [], env: [] }] }),
        admission: async () => outcome !== 'no-tools',
        end: (key: string) => ended.push(key),
      },
    });
    assert.deepEqual(sp.calls[0].args, (await q().launch({ bin: BIN })).args);
    assert.equal(ended.length, 1);
    assert.equal(sp.procs[0].stdin.ended, true);
    if (outcome === 'admitted') {
      assert.equal(result.state, 'admitted');
      assert.equal(result.version, '1.4.3');
      assert.equal(result.caps.loadSession, true);
      assert.equal(result.caps.audio, true);
      assert.equal(result.caps.image, true);
    } else if (outcome === 'signin') {
      assert.equal(result.state, 'signin');
      assert.equal(result.authMethods[0].id, 'oauth-personal');
    } else {
      assert.equal(result.state, 'unsupported');
      assert.match(result.reason, outcome === 'no-tools' ? /computer and browser control/ : /ACP v2/);
    }
  }
});

test('two Antigravity chats own separate processes and tool channels; reopening retains native identity', async () => {
  const t = setup({ quirks: Q.quirks, resolveBin: () => BIN, handlers: { initialize } });
  try {
    const a = 'acp:antigravity:chat-a';
    const b = 'acp:antigravity:chat-b';
    const [first, second] = await Promise.all([
      t.host.ensure(a, { cwd: dir, chatId: 'chat-a' }),
      t.host.ensure(b, { cwd: dir, chatId: 'chat-b' }),
    ]);
    assert.notEqual(first.agent, second.agent);
    assert.equal(t.sp.calls.length, 2);
    assert.deepEqual(t.prepared.map((p: any) => p.chatId).sort(), ['chat-a', 'chat-b']);
    assert.equal(await t.host.ensure(a), first);
    assert.equal(t.sp.calls.length, 2);
    for (const proc of t.sp.procs) {
      const opened = proc.received.find((m: any) => m.method === 'session/new');
      assert.equal(opened.params.mcpServers.length, 1);
      assert.equal(opened.params.mcpServers[0].name, 'sage_0123456789ab');
    }
    t.items.append('acp:antigravity:reopened', { t: 'session', sessionId: 'native-retained', cwd: dir });
    await t.host.ensure('acp:antigravity:reopened');
    const loaded = t.sp.procs[2].received.find((m: any) => m.method === 'session/resume');
    assert.equal(loaded.params.sessionId, 'native-retained');
  } finally {
    t.host.closeAll();
  }
});

test('a harness whose sign-in is optional says so: the quirk is checked and the row carries it', () => {
  assert.deepEqual(Q.validate({ ...q(), signInOptional: 'yes' }), ['signInOptional']);
  assert.deepEqual(Q.validate({ ...q(), signInOptional: true }), []);
  assert.deepEqual(Q.validate({ ...q(), providerConnect: 'yes' }), ['providerConnect']);
  assert.deepEqual(Q.validate({ ...q(), providerConnect: true }), []);
  const row = (id: string) =>
    new Admission({
      ids: [id],
      file: `${dir}/opt-${Math.random()}.json`,
      quirks: Q.quirks,
      resolveBin: () => '/x/bin',
      env: () => ({}),
      tools: {},
      dataDir: dir,
    }).list()[0];
  assert.equal(row('opencode').signInOptional, true);
  assert.equal('signInOptional' in row(ID), false, 'only a harness whose quirks say so');
  assert.equal(row('opencode').providerConnect, true);
  assert.equal('providerConnect' in row(ID), false);
});
