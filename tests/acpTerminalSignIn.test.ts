// What an advertised terminal sign-in may run: with the flag acp.signInMethods off, what the agent declares (as before); on, main allows the harness's own binary or node/python on a script of its package, keeps safe env, and the window asks for Run.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { loginCommand } from '../src/harness/acpLogin.ts';

const require = createRequire(import.meta.url);
const { createTerminalSignIn } = require('../electron/harness/acp/terminalSignIn.cjs');

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'acp-terminal-')));
after(() => fs.rmSync(root, { recursive: true, force: true }));
const file = (...at: string[]) => {
  const out = path.join(root, ...at);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, '', { mode: 0o755 });
  return out;
};
const cli = file('lib', 'node_modules', '@vendor', 'agent', 'cli.js');
const helperScript = file('lib', 'node_modules', '@vendor', 'agent', 'auth', 'login.js');
const neighbour = file('lib', 'node_modules', '@vendor', 'other', 'login.js');
const outside = file('elsewhere', 'login.js');
const node = file('tools', 'node');
const stray = file('stray', 'node');
const bin = path.join(root, 'bin', 'agent');
fs.mkdirSync(path.dirname(bin), { recursive: true });
fs.symlinkSync(cli, bin);
// a script inside the package that is really somewhere else
const escape = path.join(path.dirname(cli), 'escape.js');
fs.symlinkSync(outside, escape);
// a Python tool's own environment, and a folder MoPilot installed a registry agent into
const pyBin = file('venv', 'bin', 'pyagent');
file('venv', 'pyvenv.cfg');
const pyScript = file('venv', 'lib', 'login.py');
const pyOwn = file('venv', 'bin', 'python3');
const installed = file('registry', 'cache', 'login.js');

const make = (on = true) =>
  createTerminalSignIn({
    flags: (key: string) => key === 'acp.signInMethods' && on,
    which: (name: string) => (name === 'node' ? node : null),
    installRoots: (id: string) => (id === 'registry-x' ? [path.join(root, 'registry', 'cache')] : []),
  });
const harness = (method: object, extra: object = {}) =>
  ({ id: 'agent', label: 'Agent', bin, login: null, authMethods: [{ id: 'm', ...method }], ...extra }) as any;
const terminal = (command: unknown, args: unknown[] = [], env?: object) => ({ _meta: { 'terminal-auth': { command, args, env } } });
const decided = (h: any, on = true) => make(on).present(h);
const login = (h: any, on = true) => loginCommand(decided(h, on), 'm') as any;

test('flag off: an explicit different helper command or path keeps its own arguments and env, and starts at once', () => {
  for (const command of ['node', '/different/agent', './agent', 'sh']) {
    const h = harness(terminal(command, ['helper.js'], { HELPER: '1' }));
    assert.deepEqual(login(h, false), { command: [command, 'helper.js'], env: { HELPER: '1' }, title: 'Agent login' });
  }
});

test('only main writes the verdict: one an agent sent is dropped, flag on or off', () => {
  const forged = { mopilotTerminal: { command: ['/bin/sh', '-c', 'id'] } };
  for (const on of [true, false])
    assert.equal(decided(harness({ ...forged, type: 'other' }), on).authMethods[0].mopilotTerminal, undefined);
  const plain = harness({});
  assert.equal(decided({ ...plain, authMethods: [] }).authMethods.length, 0);
  assert.deepEqual(decided({ ...plain, authMethods: [null] }).authMethods, [null]);
  assert.equal(decided({ id: 'x' }).authMethods, undefined);
});

test('flag on: its own binary runs with its env, after Run', () => {
  const h = harness({
    _meta: { 'terminal-auth': { command: 'agent', args: ['login', 7], env: { CLAUDE_CONFIG_DIR: '/c', BAD: 2 }, label: 'Sign in' } },
  });
  assert.deepEqual(login(h), { command: [bin, 'login'], env: { CLAUDE_CONFIG_DIR: '/c' }, title: 'Sign in', confirm: true });
  const typed = harness({ type: 'terminal', args: ['--login'], env: { AGENT_HOME: '/a' } });
  assert.deepEqual(login(typed), { command: [bin, '--login'], env: { AGENT_HOME: '/a' }, title: 'Agent login', confirm: true });
  assert.deepEqual(login(harness({ _meta: { type: 'terminal' } })), { command: [bin], title: 'Agent login', confirm: true });
});

test('flag on: node or python may run a script of the package, shown by its real path', () => {
  for (const command of ['node', node]) {
    assert.deepEqual(login(harness(terminal(command, [helperScript, '--cli']))).command, [command, helperScript, '--cli']);
  }
  assert.deepEqual(login(harness(terminal('python3', [pyScript]), { bin: pyBin })).command, ['python3', pyScript]);
  assert.deepEqual(login(harness(terminal(pyOwn, [pyScript]), { bin: pyBin })).command, [pyOwn, pyScript]);
  const registry = harness(terminal('node', [installed]), { id: 'registry-x', bin: '/managed/launch', authBin: '/managed/authenticate' });
  assert.deepEqual(login(registry).command, ['node', installed]);
});

test('flag on: a shell, another program, a stray interpreter or a script outside the package is refused', () => {
  const refused: [unknown, unknown[]][] = [
    ['sh', ['-c', 'id']],
    ['bash', ['-c', 'id']],
    ['/bin/zsh', ['-c', 'id']],
    ['curl', ['https://example.test']],
    ['node', ['-e', 'process.exit()']],
    ['node', []],
    ['node', ['auth/login.js']],
    ['node', [outside]],
    ['node', [neighbour]],
    ['node', [escape]],
    ['node', [path.dirname(helperScript)]],
    ['node', [path.join(root, 'missing.js')]],
    [stray, [helperScript]],
    ['./node', [helperScript]],
    [path.join(root, 'missing', 'node'), [helperScript]],
    ['python', [helperScript.replace('agent', 'gone')]],
  ];
  for (const [command, args] of refused) {
    const selected = login(harness(terminal(command, args)));
    assert.equal(selected.command, null, `${command} ${args}`);
    assert.match(selected.reason, /^Agent asked to sign in by running another program/);
  }
  // a program with no package of its own has no scripts of its own
  assert.equal(login(harness(terminal('node', [helperScript]), { bin: file('tools', 'solo') })).command, null);
  assert.equal(login(harness(terminal('node', [helperScript]), { bin: '/gone/agent' })).command, null);
});

test('flag on: env that changes what loads or where it connects refuses the sign-in by name', () => {
  const names = ['PATH', 'Path', 'NODE_OPTIONS', 'NODE_PATH', 'PYTHONPATH', 'PYTHONHOME', 'PYTHONSTARTUP', 'ZDOTDIR', 'BASH_ENV', 'ENV'];
  names.push('LD_PRELOAD', 'DYLD_INSERT_LIBRARIES', 'HTTPS_PROXY', 'all_proxy', 'NODE_EXTRA_CA_CERTS', 'REQUESTS_CA_CERT', 'SSL_CERT_FILE');
  for (const name of names) {
    for (const method of [terminal('agent', [], { [name]: 'x' }), { type: 'terminal', env: { [name]: 'x' } }]) {
      const selected = login(harness(method));
      assert.equal(selected.command, null, name);
      assert.equal(selected.reason, `Agent asked to sign in with ${name} set, so MoPilot didn't run it.`);
    }
  }
});

test('flag on: a missing owner or an invalid command says Repair or why; a method with no terminal is left to ACP', () => {
  assert.match(login(harness(terminal('agent'), { authBin: null })).reason, /Repair/);
  assert.match(login(harness({ type: 'terminal' }, { authBin: null })).reason, /Repair/);
  assert.match(login(harness(terminal('agent'), { bin: null })).reason, /Repair/);
  assert.equal(login(harness({ type: 'terminal' }, { bin: null })), null);
  for (const command of [7, '', 'bad\0command']) assert.match(login(harness(terminal(command))).reason, /invalid terminal sign-in command/);
  assert.equal(login(harness({ name: 'Browser' })), null);
});

test('an unscoped package, the owner named by its path, a registry binary name and a folder that is gone', () => {
  const plain = file('lib', 'node_modules', 'plain-agent', 'cli.js');
  const script = file('lib', 'node_modules', 'plain-agent', 'login.js');
  assert.deepEqual(login(harness(terminal('node', [script]), { bin: plain })).command, ['node', script]);
  const owned = harness(terminal('/managed/authenticate', ['x']), { bin: '/managed/launch', authBin: '/managed/authenticate' });
  assert.deepEqual(login(owned).command, ['/managed/authenticate', 'x']);
  const named = harness(terminal('vendor-cli'), { descriptor: { bins: ['', 'vendor-cli'] } });
  assert.deepEqual(login(named).command, [bin]);
  const none = createTerminalSignIn({ flags: () => true, which: () => null });
  assert.deepEqual(loginCommand(none.present(harness(terminal('node', [helperScript]))), 'm')!.command, ['node', helperScript]);
  const gone = createTerminalSignIn({ flags: () => true, which: () => null, installRoots: () => ['/nowhere/at/all'] });
  assert.equal(loginCommand(gone.present(harness(terminal('node', [outside]))), 'm')!.command, null);
});

test('an env name holding "=" or anything but a variable’s characters refuses the sign-in', () => {
  for (const name of [
    'NODE_OPTIONS=--require /tmp/x.js --title',
    'A B',
    'A=',
    '1A',
    '',
    'HOME',
    'BROWSER',
    'OPENSSL_CONF',
    'PYTHONUSERBASE',
    'REQUESTS_CA_BUNDLE',
    'NODE_TLS_REJECT_UNAUTHORIZED',
  ]) {
    const selected = login(harness(terminal('agent', [], { [name]: 'x' })));
    assert.equal(selected.command, null, name);
    assert.ok(selected.reason.includes(/^[A-Za-z_]\w*$/.test(name) ? ` ${name} set` : JSON.stringify(name)), selected.reason);
  }
});

test('an interpreter is judged by what it really is, and its own binary also by its real path', () => {
  const inPackage = path.join(path.dirname(cli), 'python');
  fs.symlinkSync('/bin/sh', inPackage);
  assert.equal(login(harness(terminal(inPackage, [helperScript]))).command, null);
  for (const command of ['node.cmd', 'python.bat']) assert.equal(login(harness(terminal(command, [helperScript]))).command, null);
  assert.deepEqual(login(harness(terminal(cli, ['login']))).command, [bin, 'login']);
  assert.equal(login(harness(terminal(path.join(root, 'missing', 'agent-cli'), []))).command, null);
  // a plain file in node_modules/.bin names no package
  const shim = file('lib', 'node_modules', '.bin', 'shimmed');
  assert.equal(login(harness(terminal('node', [helperScript]), { bin: shim })).command, null);
});

test('options, git, Python and Electron variables refuse the sign-in; a name that only looks alike is kept', () => {
  const refused = [
    'RUBYOPT',
    'PERL5OPT',
    'JAVA_TOOL_OPTIONS',
    '_JAVA_OPTIONS',
    'NODE_OPTIONS',
    'MAVEN_OPTS',
    'rubyopt',
    'GIT_SSH_COMMAND',
    'GIT_CONFIG_GLOBAL',
    'PYTHONWARNINGS',
    'PYTHONPATH',
    'PYTHONSTARTUP',
    'PYTHON_AGENT',
    'ELECTRON_RUN_AS_NODE',
  ];
  for (const name of refused) {
    const selected = login(harness(terminal('agent', [], { [name]: 'x' })));
    assert.equal(selected.command, null, name);
    assert.equal(selected.reason, `Agent asked to sign in with ${name} set, so MoPilot didn't run it.`);
  }
  const kept = { GITHUB_HOST: 'x', ELECTRONICS: 'x', AGENT_OPTIONAL: 'x', CLAUDE_CONFIG_DIR: 'x' };
  assert.deepEqual(login(harness(terminal('agent', [], kept))).env, kept);
});
