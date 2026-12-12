// The observe-only Linux helper end to end, driven by main's own ComputerHelper over its private socket, with a fake
// /proc and a stand-in runtime: what it serves, that everything else is `unsupported` and never reaches the runtime,
// the deny floor and the launch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isWayland, startBridge } from '../native/linux-helper/bridge.mjs';
import { createOrcaRuntime, RUNTIME_SCRIPT, SYSTEM_PYTHON } from '../native/linux-helper/orcaRuntime.mjs';
import { createService, REQUEST_BUDGET_MS } from '../native/linux-helper/service.mjs';
import { APPS, fakeDesktop, snapshotReply, windowsReply } from './support/linux-helper-kit.ts';

const require = createRequire(import.meta.url);
const { ComputerHelper } = require('../electron/capabilities/computer.cjs');
const BRIDGE = fileURLToPath(new URL('../native/linux-helper/bridge.mjs', import.meta.url));

type Desktop = ReturnType<typeof fakeDesktop>;

function desktop(t: any) {
  const d = fakeDesktop();
  t.after(d.remove);
  d.apps(APPS);
  d.reply('list_windows pid:100', windowsReply(100, 'gedit'));
  d.reply('get_app_state pid:100', snapshotReply(100, 'gedit'));
  return d;
}

/** Main's ComputerHelper on Linux, whose spawn runs the bridge in this process. */
function mainHelper(t: any, d: Desktop, opts: { env?: any; deny?: string[] } = {}) {
  const calls: any[] = [];
  const bridges: Promise<any>[] = [];
  const fakeSpawn = (cmd: string, args: string[], options: any) => {
    calls.push({ cmd, args, options });
    const child: any = new EventEmitter();
    child.pid = process.pid;
    child.stderr = new EventEmitter();
    setImmediate(() => {
      child.emit('spawn');
      bridges.push(
        startBridge({
          configPath: args[2],
          env: opts.env ?? {},
          parentPid: () => process.pid,
          procRoot: d.procRoot,
          python: d.python,
          script: d.script,
        }),
      );
    });
    return child;
  };
  const helper = new ComputerHelper({
    appPath: BRIDGE,
    platform: 'linux',
    linuxHelper: true,
    spawn: fakeSpawn,
    denyBundleIds: opts.deny ?? [],
    expectedDigest: 'a-swift-digest',
  });
  t.after(async () => {
    helper.stop();
    for (const b of bridges) (await b).close('test over');
  });
  return { helper, calls, bridges };
}

const rejects = (p: Promise<unknown>, reason: string, message?: RegExp) =>
  assert.rejects(p, (e: any) => {
    assert.equal(e.reason, reason, e.message);
    if (message) assert.match(e.message, message);
    return true;
  });

test('main launches the bridge as a Node script and gets its hello; no build stamp is expected of it', async (t) => {
  const d = desktop(t);
  const { helper, calls } = mainHelper(t, d);
  const hello = await helper.start();
  assert.equal(hello.platform, 'linux');
  assert.equal(hello.bundleId, 'ai.mopilot.code.computer-use.linux');
  assert.deepEqual(hello.permissions, {});
  assert.equal(helper.installed, true);
  assert.equal(calls[0].cmd, process.execPath);
  assert.deepEqual(calls[0].args.slice(0, 2), [BRIDGE, '--launch']);
  assert.equal(calls[0].options.env.ELECTRON_RUN_AS_NODE, '1');
  assert.equal(fs.statSync(path.join(helper.dir, 'h.sock')).mode & 0o777, 0o600);
  // the config (and its token) was deleted once read
  assert.equal(fs.existsSync(path.join(helper.dir, 'launch.json')), false);
  assert.deepEqual(await helper.permissionStatus(), {});
  assert.deepEqual(await helper.requestPermission('accessibility'), {});
  assert.deepEqual(await helper.openSettings('accessibility'), { opened: false });
  assert.deepEqual(await helper.call('ping'), {});
  assert.ok((await helper.setDeny(['org.example'])).rules > 0);
  await rejects(helper.call('deny.set', { bundleIds: 'x' }), 'invalid_params');
});

test('apps and windows are listed through the floor; frontmost and window states it cannot read are null', async (t) => {
  const d = desktop(t);
  const { helper } = mainHelper(t, d);
  assert.deepEqual((await helper.listApps()).apps, [
    { pid: 100, bundleId: 'gedit', name: 'gedit', frontmost: null, hidden: null },
    { pid: 400, bundleId: 'gnome-tweaks', name: 'Tweaks', frontmost: null, hidden: null },
  ]);
  const { apps } = await helper.resolveApps(['gedit', 'tweaks', '/usr/bin/gedit', 'KeePassXC', 'mopilot', 'Mystery', 'nothing']);
  assert.equal(apps[0].app.bundleId, 'gedit');
  assert.equal(apps[0].viewOnly, true);
  assert.equal(apps[1].app.bundleId, 'gnome-tweaks');
  assert.equal(apps[2].app.pid, 100);
  assert.deepEqual(apps[3], { query: 'KeePassXC', app: null, refused: 'a password manager' });
  assert.deepEqual(apps[4], { query: 'mopilot', app: null, refused: 'MoPilot' });
  assert.deepEqual(apps[5], { query: 'Mystery', app: null, refused: 'an app that cannot be identified' });
  assert.match(apps[6].reason, /only running apps/);
  await rejects(helper.resolveApps('gedit'), 'invalid_params');

  const r = await helper.call('app.windows', { pid: 100, bundleIds: ['GEDIT'] });
  assert.deepEqual(r.app, { pid: 100, bundleId: 'gedit', name: 'gedit', frontmost: null });
  assert.deepEqual(r.windows[0], {
    window_id: 0,
    title: 'Notes.txt',
    is_main: null,
    is_minimized: null,
    is_hidden: false,
    is_off_space: null,
    bounds: { x: 10, y: 20, width: 800, height: 600 },
  });
  assert.equal(r.windows[1].is_hidden, true);
  d.reply('list_windows pid:100', { ok: true, app: { name: 'gedit', pid: 100 } });
  assert.deepEqual((await helper.call('app.windows', { pid: 100 })).windows, []);
});

test('a window’s tree: AX roles and ids, no secure value, no selected text, frames in screen points', async (t) => {
  const d = desktop(t);
  const { helper } = mainHelper(t, d);
  const tree = await helper.axSnapshot({ pid: 100, windowId: 2 });
  assert.deepEqual(tree.app, { pid: 100, bundleId: 'gedit', name: 'gedit' });
  assert.equal(tree.truncated, false);
  const window = tree.root.children[0];
  assert.deepEqual(window, {
    id: '0.0',
    role: 'AXWindow',
    title: 'Notes.txt',
    frame: { x: 101, y: 202, w: 3, h: 4 },
    children: window.children,
  });
  const [save, key, field, tab] = window.children;
  assert.deepEqual([save.id, save.role, save.enabled], ['0.0.1.0', 'AXButton', false]);
  assert.deepEqual(
    [key.subrole, key.value, field.subrole, field.value, field.frame],
    ['AXSecureTextField', undefined, 'AXSecureTextField', undefined, undefined],
  );
  assert.deepEqual([tab.value, tab.selected, tab.children[0].role], ['one', true, 'AXGroup']);
  assert.doesNotMatch(JSON.stringify(tree), /hunter2|selected secret/);
  const asked = d.operations().find((o) => o.tool === 'get_app_state');
  assert.deepEqual(asked, {
    flag: '-I',
    mode: 0o600,
    tool: 'get_app_state',
    app: 'pid:100',
    windowIndex: 2,
    noScreenshot: true,
    restoreWindow: false,
  });

  assert.equal((await helper.axSnapshot({ pid: 100, maxNodes: 2 })).truncated, true);
  const shallow = await helper.axSnapshot({ pid: 100, maxDepth: 1 });
  assert.deepEqual([shallow.truncated, shallow.root.children.length, shallow.root.children[0].children], [true, 1, undefined]);
});

test('on Wayland no position is claimed, and an empty or truncated snapshot says what it is', async (t) => {
  const d = desktop(t);
  const { helper } = mainHelper(t, d, { env: { XDG_SESSION_TYPE: 'Wayland' } });
  assert.deepEqual((await helper.call('app.windows', { pid: 100 })).windows[0].bounds, { x: null, y: null, width: 800, height: 600 });
  assert.equal((await helper.axSnapshot({ pid: 100 })).root.children[0].frame, undefined);
  d.reply('get_app_state pid:100', { ok: true, snapshot: { app: { name: 'gedit', pid: 100 }, truncation: { truncated: true } } });
  assert.deepEqual(await helper.axSnapshot({ pid: 100 }), {
    app: { pid: 100, bundleId: 'gedit', name: 'gedit' },
    root: { id: '0', role: 'AXApplication', title: 'gedit' },
    truncated: true,
  });
  assert.equal(isWayland({}), false);
  assert.equal(isWayland({ XDG_SESSION_TYPE: 'x11', SWAYSOCK: '/s' }), true);
});

test('a read is refused for an app the floor hides, an ungranted one, or an answer about another app', async (t) => {
  const d = desktop(t);
  const { helper } = mainHelper(t, d, { deny: ['gnome-tweaks'] });
  for (const method of ['app.windows', 'ax.snapshot']) {
    for (const pid of [200, 300, 400, 500]) await rejects(helper.call(method, { pid }), 'target_refused');
    await rejects(helper.call(method, { pid: 999 }), 'no_windows');
    await rejects(helper.call(method, { pid: 100, bundleIds: ['kate'] }), 'target_refused', /not approved/);
    await rejects(helper.call(method, { pid: 100, bundleIds: 'gedit' }), 'target_refused');
    await rejects(helper.call(method, {}), 'unsupported', /which app or window is in front/);
  }
  // no hidden app was ever read
  assert.deepEqual([...new Set(d.operations().map((o) => o.tool))], ['handshake', 'list_apps']);
  d.reply('list_windows pid:100', windowsReply(100, 'MoPilot'));
  await rejects(helper.call('app.windows', { pid: 100 }), 'target_refused', /MoPilot/);
  d.reply('list_windows pid:100', windowsReply(101, 'gedit'));
  await rejects(helper.call('app.windows', { pid: 100 }), 'target_refused', /not the app/);
  d.reply('get_app_state pid:100', { ok: true });
  await rejects(helper.axSnapshot({ pid: 100 }), 'target_refused', /not the app/);
});

test('every input, clipboard, control, screenshot and script method answers unsupported; the runtime only ever reads', async (t) => {
  const d = desktop(t);
  const { helper } = mainHelper(t, d);
  await helper.start();
  const acting = [
    () => helper.click(1, 1),
    () => helper.type('x'),
    () => helper.key('cmd+q'),
    () => helper.scroll(1, 1, 0, 1),
    () => helper.move(1, 1),
    () => helper.drag(1, 1, 2, 2),
    () => helper.button('left', true),
    () => helper.releaseInput({ keys: ['a'] }),
    () => helper.axPress(100, '0.0'),
    () => helper.axFocus(100, '0.0'),
    () => helper.insertText('x'),
    () => helper.paste(),
    () => helper.focusedText(),
    () => helper.openApp('gedit'),
    () => helper.hideOthers([]),
    () => helper.restoreApps([1]),
    () => helper.saveClipboard(),
    () => helper.restoreClipboard(),
    () => helper.acquireControl('chat'),
    () => helper.resumeControl(),
    () => helper.glowStart(100),
    () => helper.glowStop(),
    () => helper.screenshot(),
    () => helper.screenshot({ pid: 100 }),
    () => helper.targetInfo(),
    () => helper.listDisplays(),
    () => helper.cursor(),
    () => helper.idleSeconds(),
    () => helper.ocrElements(),
    () => helper.speechStatus('en'),
    ...[
      'app.screenshot',
      'app.zoom',
      'app.click',
      'app.type',
      'app.key',
      'app.menu',
      'app.script',
      'shortcuts.run',
      'record.start',
      'screen.settle',
      'input.escape',
      'pasteboard.save',
      'toString',
      '__proto__',
      'launch_app',
    ].map((m) => () => helper.call(m, { app: 'gedit', text: 'x', tool: 'click', restoreWindow: true })),
  ];
  for (const act of acting) await rejects(act(), 'unsupported');
  await rejects(helper.screenshot(), 'unsupported', /cannot be checked|can't|screenshots are off/);
  // giving back what was never held only reports so
  const idle = { controlling: false, paused: null, tapInstalled: false };
  assert.deepEqual(await helper.releaseControl(), idle);
  assert.deepEqual(await helper.call('control.state'), idle);
  assert.deepEqual(await helper.call('turn.revoke', { chat: 'c', turn: 1 }), { released: false });
  await helper.listApps();
  await helper.call('app.windows', { pid: 100, restoreWindow: true });
  await helper.call('ax.snapshot', { pid: 100, restoreWindow: true, noScreenshot: false, tool: 'type_text' });
  for (const o of d.operations()) {
    assert.ok(['handshake', 'list_apps', 'list_windows', 'get_app_state'].includes(o.tool), o.tool);
    assert.notEqual(o.restoreWindow, true);
    if (o.tool === 'get_app_state') assert.equal(o.noScreenshot, true);
  }
});

test('a runtime that cannot start fails the launch with its reason', async (t) => {
  const d = desktop(t);
  d.reply('handshake', { ok: false, error: 'unsupported_capability: no accessibility bus' });
  await assert.rejects(mainHelper(t, d).helper.start(), /no accessibility bus/);
  d.reply('handshake', { ok: true, capabilities: { platform: 'windows', protocolVersion: 1 } });
  await assert.rejects(mainHelper(t, d).helper.start(), /speaks another protocol/);
  d.reply('handshake', { ok: true, capabilities: { platform: 'linux', protocolVersion: 2 } });
  await assert.rejects(mainHelper(t, d).helper.start(), /speaks another protocol/);
});

test('the runtime runner: its errors keep app names to itself, and a hung, broken or stopped one fails', async (t) => {
  const d = desktop(t);
  const runtime = createOrcaRuntime({ dir: d.root, python: d.python, script: d.script });
  const failing = async (reply: unknown, reason: string, message: RegExp) => {
    d.reply('list_apps', reply);
    await rejects(runtime.listApps(), reason, message);
  };
  await failing({ ok: false, error: 'appBlocked("1Password")' }, 'target_refused', /^refused: target is a password manager$/);
  await failing({ ok: false, error: 'appNotFound("x")' }, 'no_windows', /no window/);
  await failing({ ok: false, error: 'No top-level AT-SPI window is available for x' }, 'no_windows', /no window/);
  await failing({ ok: false, error: 'windowNotFound("9")' }, 'invalid_params', /no window with that index/);
  await failing({ ok: false }, 'internal', /^the accessibility runtime failed$/);
  await failing(
    { ok: false, error: 'Linux computer use requires an active desktop session; missing DISPLAY' },
    'internal',
    /missing DISPLAY$/,
  );
  await failing({ ok: false, error: 'unsupported_capability: no bus\nmore' }, 'internal', /no bus$/);
  await failing(
    { raw: 'not json', stderr: 'PyGObject unavailable in interpreter: /x', code: 1 },
    'internal',
    /unavailable to the system python3$/,
  );
  await failing({ raw: '', code: 1 }, 'internal', /^the accessibility runtime failed$/);
  const absent = createOrcaRuntime({ dir: d.root, python: `${d.root}/none`, script: d.script });
  await rejects(absent.listApps(), 'internal', /python3 was not found$/);
  await rejects(runtime.listApps(Date.now() - 1), 'internal', /timed out/);
  d.reply('list_apps', { ok: true });
  assert.deepEqual(await runtime.listApps(), []);
  // the operation files are removed
  assert.deepEqual(
    fs.readdirSync(d.root).filter((f) => f.startsWith('op-')),
    [],
  );

  d.reply('list_apps', { hang: true });
  await rejects(createOrcaRuntime({ dir: d.root, python: d.python, script: d.script, timeoutMs: 300 }).listApps(), 'internal', /timed out/);
  const running = runtime.listApps();
  const queued = runtime.listApps();
  const first = rejects(running, 'internal', /runtime failed/);
  await new Promise((r) => setTimeout(r, 200));
  runtime.stop();
  await first;
  await rejects(queued, 'internal', /stopping/);
  createOrcaRuntime({ dir: d.root }).stop();
  assert.equal(SYSTEM_PYTHON, '/usr/bin/python3');
  assert.ok(fs.existsSync(RUNTIME_SCRIPT));
});

test('the service answers with its own pid unless told another', async () => {
  const runtime: any = { handshake: async () => ({ platform: 'linux', protocolVersion: 1 }) };
  const handle = createService({ floor: {} as any, runtime, wayland: false });
  assert.equal(((await handle('hello', {})) as any).pid, process.pid);
  assert.deepEqual(await handle('shutdown', {}), {});
});

test('a secure element’s whole subtree is dropped', async (t) => {
  const d = desktop(t);
  const { helper } = mainHelper(t, d);
  const reply = snapshotReply(100, 'gedit');
  const base = reply.snapshot.elements[0];
  const at = (runtimeId: number[], controlType: string, extra = {}) => ({ ...base, runtimeId, controlType, name: '', ...extra });
  reply.snapshot.elements = [
    base,
    at([0, 1], 'entry', { name: 'Verification code', value: '[redacted]' }),
    at([0, 1, 0], 'static', { name: '493021', value: '493021' }),
    at([0, 1, 0, 0], 'static', { name: '493022' }),
    at([0, 2], 'password text'),
    at([0, 2, 3, 4], 'static', { name: 'hunter2' }),
    at([0, 3], 'static', { name: 'after' }),
  ];
  d.reply('get_app_state pid:100', reply);
  for (const params of [{ pid: 100 }, { pid: 100, maxNodes: 2 }]) {
    const tree = await helper.axSnapshot(params);
    assert.doesNotMatch(JSON.stringify(tree), /49302|hunter2/);
  }
  const children = (await helper.axSnapshot({ pid: 100 })).root.children[0].children;
  assert.deepEqual(
    children.map((c: any) => [c.id, c.children]),
    [
      ['0.0.1', undefined],
      ['0.0.2', undefined],
      ['0.0.3', undefined],
    ],
  );
});

test('an id main denies reads as blocked, not as a built-in rule', async (t) => {
  const d = desktop(t);
  const { helper } = mainHelper(t, d, { deny: ['gedit'] });
  assert.deepEqual((await helper.resolveApps(['gedit', 'KeePassXC'])).apps, [
    { query: 'gedit', app: null, refused: 'blocked in Settings', blocked: true },
    { query: 'KeePassXC', app: null, refused: 'a password manager' },
  ]);
  // asked by name, refused for the executable's id
  d.apps([{ pid: 100, name: 'Text Editor', exe: '/usr/bin/gedit' }]);
  assert.equal((await helper.resolveApps(['text editor'])).apps[0].blocked, true);
});

test('errors never carry the runtime’s stderr, traceback or exception text', async (t) => {
  const d = desktop(t);
  const { helper } = mainHelper(t, d);
  await helper.start();
  const trace = 'Traceback (most recent call last):\n  File "/home/u/secret.py", line 1\nKeyError: private';
  for (const reply of [
    { raw: '', stderr: trace, code: 1 },
    { raw: 'junk', stderr: trace },
    { ok: false, error: trace },
  ]) {
    d.reply('list_apps', reply);
    await assert.rejects(
      helper.listApps(),
      (e: any) => !/Traceback|secret|private|KeyError/.test(e.message) && /accessibility runtime failed/.test(e.message),
    );
  }
  d.reply('list_apps', { ok: true, apps: [null] });
  await rejects(helper.listApps(), 'internal', /^the Linux helper failed$/);
});

test('a request that needs two reads answers before main gives up on it', async (t) => {
  const d = desktop(t);
  const runtime = createOrcaRuntime({ dir: d.root, python: d.python, script: d.script });
  const floor: any = { check: () => ({ ok: true, id: 'gedit', path: '/usr/bin/gedit' }), ruleFor: () => null };
  const handle = createService({ floor, runtime, wayland: false, budgetMs: 900 });
  d.reply('list_apps', { ok: true, apps: [{ name: 'gedit', pid: 100 }], delayMs: 500 });
  d.reply('list_windows pid:100', { ...windowsReply(100, 'gedit'), delayMs: 5000 });
  const timed = async (p: Promise<unknown>) => {
    const from = Date.now();
    await rejects(p, 'internal', /timed out/);
    return Date.now() - from;
  };
  const first = timed(handle('app.windows', { pid: 100 }));
  // queued behind it: its own time runs while it waits
  const second = timed(handle('app.windows', { pid: 100 }));
  for (const ms of await Promise.all([first, second])) assert.ok(ms < 2000, String(ms));
  assert.ok(REQUEST_BUDGET_MS < 30_000);
  runtime.stop();
});

test('only an input drops what is below it: a window or panel that merely names a password keeps its controls', async (t) => {
  const d = desktop(t);
  const { helper } = mainHelper(t, d);
  const reply = snapshotReply(100, 'gedit');
  const base = reply.snapshot.elements[0];
  const at = (runtimeId: number[], controlType: string, name: string, value = '') => ({ ...base, runtimeId, controlType, name, value });
  reply.snapshot.elements = [
    at([0], 'frame', 'Reset your password - Firefox', '[redacted]'),
    at([0, 0], 'push button', 'Cancel'),
    at([0, 1], 'panel', 'Secret santa', 'leaked-value'),
    at([0, 1, 0], 'push button', 'Join'),
    ...['entry', 'text', 'combo box', 'spin button', 'text box'].flatMap((role, i) => [
      at([0, 2 + i], role, 'PIN', '[redacted]'),
      at([0, 2 + i, 0], 'static', 'code-4930'),
    ]),
    // protected by the toolkit, whatever its name and role
    at([0, 9], 'panel', 'Field', '[redacted]'),
    at([0, 9, 0], 'static', 'code-4931'),
  ];
  d.reply('get_app_state pid:100', reply);
  const tree = await helper.axSnapshot({ pid: 100 });
  const window = tree.root.children[0];
  assert.deepEqual([window.title, window.value, window.subrole], ['Reset your password - Firefox', undefined, undefined]);
  assert.equal(window.children[0].title, 'Cancel');
  assert.deepEqual([window.children[1].value, window.children[1].children[0].title], [undefined, 'Join']);
  assert.deepEqual(
    window.children.slice(2).map((c: any) => [c.subrole, c.value, c.children]),
    Array(6).fill(['AXSecureTextField', undefined, undefined]),
  );
  assert.doesNotMatch(JSON.stringify(tree), /redacted|leaked-value|code-493/);
});
