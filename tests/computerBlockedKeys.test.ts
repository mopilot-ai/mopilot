// The shortcuts computer use refuses by default (quit, log out, lock, force quit, ...) and the text it refuses to paste,
// on every path a harness reaches the computer: desktop_key / hold_key / batch, desktop_app_key, computer_key /
// computer_type, the clipboard, and Codex Computer Use's own programs. The tool layers and the policy are real; the
// helper, the cards and the app-server's messages are fakes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { NOTES, P, ToolError, rejects, rig } from './support/desktop-kit.ts';
import { make, ctx } from './support/computer-tools-kit.ts';
import { rig as appRig } from './support/app-scoped-kit.ts';

export const GUARDS = ['electron/capabilities/', 'shared/cuaProgram.mjs'];

const require = createRequire(import.meta.url);
const B = require('../electron/capabilities/contract/desktopBlockedKeys.cjs');
const K = require('../electron/capabilities/contract/desktopKeys.cjs');
const { MAX_PASTE_BYTES, pasteTextProblem } = require('../electron/capabilities/contract/desktopPasteText.cjs');
const { keyVerdict, assertTypeText } = require('../electron/capabilities/tools/appScopedUtil.cjs');
const { NativeDesktopHolds } = require('../electron/capabilities/nativeDesktopHold.cjs');
const { ControlRefusals, refusalText, modelNote } = require('../electron/capabilities/contract/controlRefusals.cjs');
const { cuaKeyPresses } = await import('../shared/cuaProgram.mjs');

/** Every harness that reaches MoPilot's computer tools: Claude's SDK server, Codex and ACP agents through sage-mcp. */
const HARNESSES = ['claude', 'codex', 'acp:gemini'];

/** One row per table entry: [platform, combination, what it would do]. */
const BLOCKED: [string, string, string][] = [
  ['darwin', 'cmd+ctrl+q', 'lock the screen'],
  ['darwin', 'cmd+shift+q', 'log out'],
  ['darwin', 'cmd+alt+shift+q', 'log out'],
  ['darwin', 'cmd+alt+escape', 'force quit an app'],
  ['darwin', 'Command+Option+Shift+Esc', 'force quit an app'],
  ['darwin', 'cmd+shift+backspace', 'empty the Trash'],
  ['darwin', 'cmd+shift+alt+delete', 'empty the Trash'],
  ['darwin', 'cmd+q', 'quit the app'],
  ['darwin', 'META+Q', 'quit the app'],
  ['darwin', 'cmd+alt+q', 'quit the app'],
  ['darwin', 'Super_L+q', 'quit the app'],
  ['darwin', 'fn+cmd+q', 'quit the app'],
  ['win32', 'alt+f4', 'close the app'],
  ['win32', 'win+l', 'lock Windows'],
  ['win32', 'super+shift+l', 'lock Windows'],
  ['win32', 'ctrl+shift+esc', 'open Task Manager'],
  ['win32', 'cmd+shift+escape', 'open Task Manager'],
  // the Mac's names are read on every system
  ['win32', 'super+q', 'quit the app'],
  ['linux', '0x1008ff2a', 'send a raw keycode that computer use cannot check'],
  ['linux', 'u1008FF2A', 'send a raw keycode that computer use cannot check'],
  ['linux', 'XF86PowerOff', 'power off, suspend or log out'],
  ...['powerdown', 'logoff', 'sleep', 'suspend', 'hibernate', 'XF86_Standby'].map(
    (k) => ['linux', k, 'power off, suspend or log out'] as [string, string, string],
  ),
  ['linux', 'XF86ScreenSaver', 'lock the screen'],
  ...Array.from(
    { length: 12 },
    (_, i) => ['linux', `Switch_VT_${i + 1}`, 'switch to another virtual terminal'] as [string, string, string],
  ),
  ['linux', 'Terminate_Server', 'end the X session'],
  ['linux', 'ctrl+alt+delete', 'open the log out dialog'],
  ['linux', 'ctrl+alt+forwarddelete', 'open the log out dialog'],
  ['linux', 'ctrl+meta+backspace', 'end the X session'],
  ...Array.from(
    { length: 12 },
    (_, i) => ['linux', `ctrl+alt+f${i + 1}`, 'switch to another virtual terminal'] as [string, string, string],
  ),
  ['linux', 'ctrl+alt+L1', 'switch to another virtual terminal'],
  ['linux', 'ctrl+alt+l', 'lock the screen'],
  ['linux', 'super+l', 'lock the screen'],
  ['linux', 'cmd+l', 'lock the screen'],
  ['linux', 'alt+f4', 'close the window'],
  ['linux', 'ctrl+q', 'quit the app'],
  ['linux', 'cmd+shift+backspace', 'empty the Trash'],
];

test('blocked keys: every entry of every platform is named with what it would do', () => {
  for (const [platform, combo, effect] of BLOCKED)
    assert.deepEqual(B.blockedCombo(combo, platform), { combo, effect }, `${platform} ${combo}`);
});

test('blocked keys: ordinary combinations, look-alikes and empty input pass', () => {
  for (const platform of ['darwin', 'win32', 'linux'])
    for (const combo of ['cmd+c', 'q', 'a+q', 'shift+q', 'escape', 'cmd+delete', 'alt+tab', 'f4', 'l', '1', '+', '', null, 'constructor'])
      assert.equal(B.blockedCombo(combo, platform), null, `${platform} ${combo}`);
  // on Windows cmd is Ctrl, so win+l is the lock and cmd+l is not
  assert.equal(B.blockedCombo('cmd+l', 'win32'), null);
  assert.equal(B.blockedCombo('ctrl+q', 'darwin'), null);
  // no platform given: this system's rules, then the Mac's
  assert.equal(B.blockedCombo('cmd+shift+q').effect.length > 0, true);
});

test('blocked keys: a key text is read combination by combination, spaces around + included', () => {
  assert.deepEqual(B.writtenCombos(' cmd + a   Return '), ['cmd+a', 'Return']);
  assert.deepEqual(B.writtenCombos(undefined), []);
  assert.deepEqual(B.blockedInText('cmd+a cmd + q', 'darwin'), {
    combo: 'cmd+q',
    effect: 'quit the app',
  });
  assert.equal(B.blockedInText('cmd+a Return', 'darwin'), null);
  assert.equal(B.blockedInText(null), null);
});

test('system combinations include every blocked one, and say why they are refused', () => {
  assert.equal(P.isSystemCombo('cmd+alt+shift+escape'), true, 'extra modifiers');
  assert.equal(P.isSystemCombo('cmd+shift+delete'), true, 'empty the Trash');
  assert.match(K.systemRefusal('cmd+q'), /^cmd\+q would quit the app, so computer use refuses it by default\..*systemKeyCombos: true\.$/);
  assert.match(K.systemRefusal('cmd+tab'), /^cmd\+tab acts on the whole Mac; it needs systemKeyCombos/);
  assert.match(K.neverPressed('cmd+a Command + Q'), /^Command\+Q would quit the app, so this tool never presses it\./);
  assert.match(K.neverPressed('cmd+space'), /^cmd\+space acts on the whole Mac, so this tool never presses it\./);
  assert.equal(K.neverPressed('cmd+a Return'), null);
  assert.equal(K.neverPressed(undefined), null);
});

for (const harness of HARNESSES)
  test(`desktop_key, hold_key and batch on ${harness}: refused without the grant, nothing sent; pressed with it`, async () => {
    const r = rig();
    r.cu.harness = () => harness;
    await r.ready([NOTES]);
    for (const text of ['cmd+q', 'cmd+alt+escape', 'cmd+ctrl+q', 'cmd+shift+q', 'cmd+alt+shift+escape', 'cmd+shift+backspace']) {
      await rejects(r.call('desktop_key', { text }), 'denied', /would .*, so computer use refuses it by default/);
      await rejects(r.call('desktop_hold_key', { text, duration: 1 }), 'denied', /refuses it by default/);
      const batch = await r.call('desktop_batch', {
        actions: [{ action: 'key', text }],
      });
      assert.match(JSON.stringify(batch), /refuses it by default/);
      // hidden in a sequence after an allowed combination: the whole call is refused
      await rejects(r.call('desktop_key', { text: `cmd+a ${text}` }), 'denied', /refuses it by default/);
    }
    assert.deepEqual(r.callsOf('key'), []);
    assert.deepEqual(r.callsOf('call'), []);
    // the model recovers with an ordinary combination in the same chat
    await r.call('desktop_key', { text: 'cmd+s' });
    assert.equal(r.callsOf('key').at(-1).args[0], 'cmd+s');
    // the user's grant is the explicit allow
    r.d.session('c1').systemKeyCombos = true;
    await r.call('desktop_key', { text: 'cmd+q' });
    assert.equal(r.callsOf('key').at(-1).args[0], 'cmd+q');
  });

test('desktop_app_key never sends a blocked combination to an app in the background', () => {
  assert.match(
    keyVerdict('cmd+q').message,
    /^unsupported\(system_combo\): cmd\+q would quit the app, so an app in the background never gets it/,
  );
  assert.match(keyVerdict('cmd+alt+shift+escape').message, /force quit an app/);
  // a whole-Mac combination that ends nothing still points at the granted display tool
  assert.match(keyVerdict('cmd+tab').message, /acts on the whole Mac.*display-scope desktop_key/);
});

for (const harness of HARNESSES)
  test(`computer_key on ${harness}: system shortcuts are refused before the user is asked or a key is sent`, async () => {
    const { by, cu, calls, asked } = make({ grants: [] });
    cu.harness = () => harness;
    for (const key of ['cmd+q', 'Super+Q', 'cmd + alt + esc', 'cmd+a cmd+shift+q', 'cmd+tab']) {
      await assert.rejects(
        by.computer_key({ key }, ctx),
        (e: any) => e instanceof ToolError && e.code === 'refused' && /never presses it/.test(e.message),
        key,
      );
    }
    assert.deepEqual(asked, []);
    assert.deepEqual(calls, []);
    const ok = make();
    ok.cu.harness = () => harness;
    await ok.by.computer_key({ key: 'cmd+a' }, ctx);
    assert.equal(ok.calls.find((c) => c[0] === 'key')[1], 'cmd+a');
  });

test('paste text: a string within 16 MB, measured in UTF-8', () => {
  assert.equal(pasteTextProblem(''), null);
  assert.equal(pasteTextProblem('hello'), null);
  assert.equal(pasteTextProblem('a'.repeat(MAX_PASTE_BYTES)), null);
  assert.match(pasteTextProblem('a'.repeat(MAX_PASTE_BYTES + 1)), /too large to paste/);
  // fewer characters than the limit, more bytes
  assert.match(pasteTextProblem('é'.repeat(MAX_PASTE_BYTES / 2 + 1)), /too large to paste/);
  // long enough to measure, small enough to pass
  assert.equal(pasteTextProblem('a'.repeat(MAX_PASTE_BYTES / 2)), null);
  for (const bad of [undefined, null, 5, { a: 1 }, ['x']]) assert.equal(pasteTextProblem(bad), 'text must be a string');
});

test('the clipboard and typing refuse what is not text or too large, and write nothing', async () => {
  const r = rig();
  await r.ready([NOTES]);
  r.d.session('c1').clipboardWrite = true;
  const huge = 'a'.repeat(MAX_PASTE_BYTES + 1);
  await rejects(r.call('desktop_write_clipboard', { text: { a: 1 } }), 'bad_args', /text must be a string/);
  await rejects(r.call('desktop_write_clipboard', { text: huge }), 'bad_args', /too large to paste/);
  await rejects(r.call('desktop_type', { text: huge }), 'bad_args', /too large to paste/);
  await rejects(r.call('desktop_type', { text: 7 }), 'bad_args', /text must be a string/);
  assert.match(
    JSON.stringify(
      await r.call('desktop_batch', {
        actions: [{ action: 'type', text: huge }],
      }),
    ),
    /too large to paste/,
  );
  assert.equal(r.clip(), 'copied');
  assert.deepEqual(r.callsOf('paste'), []);
  assert.deepEqual(r.callsOf('type'), []);
  await r.call('desktop_write_clipboard', {});
  assert.equal(r.clip(), '');
  await r.call('desktop_write_clipboard', { text: 'ok' });
  assert.equal(r.clip(), 'ok');
  const c = make();
  await assert.rejects(c.by.computer_type({ text: huge }, ctx), /too large to paste/);
  assert.deepEqual(c.calls, []);
});

test('invisible and non-ASCII characters in key names are refused on every path, grant or not', async () => {
  const sneaky = ['cmd\u200b+q', '\u200bcmd+q', 'cmd+\u00a0shift+q', 'cmd+q\u0000'];
  const r = rig();
  await r.ready([NOTES]);
  r.d.session('c1').systemKeyCombos = true;
  const c = make();
  for (const text of sneaky) {
    await rejects(r.call('desktop_key', { text }), 'bad_args', /plain ASCII/);
    await rejects(r.call('desktop_hold_key', { text, duration: 1 }), 'bad_args', /plain ASCII/);
    await assert.rejects(c.by.computer_key({ key: text }, ctx), /plain ASCII/);
    assert.equal(keyVerdict(text).code, 'bad_args');
  }
  assert.deepEqual(r.callsOf('key'), []);
  assert.deepEqual(c.calls, []);
  // tabs and line breaks are ordinary white space
  assert.equal(B.unreadableKeys('cmd+a\t\r\nReturn'), false);
  assert.equal(B.unreadableKeys(undefined), false);
});

test('menu items that quit, lock, log out or power off are named; ordinary ones pass', () => {
  const cases: [string[], string | null][] = [
    [['TextEdit', 'Quit TextEdit'], 'quit the app'],
    [['TextEdit', 'Quit and Keep Windows'], 'quit the app'],
    [['Apple', 'Force Quit\u2026'], 'force quit an app'],
    [['Apple', 'Log Out Du\u2026'], 'log out'],
    [['Apple', 'Lock Screen'], 'lock the screen'],
    [['Apple', 'Shut Down\u2026'], 'shut down or restart the Mac'],
    [['\uf8ff', 'Restart\u2026'], 'shut down or restart the Mac'],
    [['Debug', 'Restart'], null],
    // only the Apple menu's Log Out ends the session; an app's own signs out of its account
    [['Slack', 'Log Out'], null],
    // look-alike spellings the helper would still match
    [['TextEdit', '\u200bQuit TextEdit'], 'quit the app'],
    [['TextEdit', '\u0085Quit TextEdit'], 'quit the app'],
    [['Apple', 'Loc\u212A Screen'], 'lock the screen'],
    [['Apple', '\u200bLog Out Du\u2026'], 'log out'],
    [['\u200bApple', 'Shut Down\u2026'], 'shut down or restart the Mac'],
    [['File', 'New'], null],
    [['Insert', 'Quitclaim'], null],
    [[], null],
  ];
  for (const [path, effect] of cases) assert.equal(B.blockedMenuItem(path), effect, path.join(' > '));
});

test('desktop_app_menu never presses a menu item that quits or ends the session', async () => {
  const a = appRig();
  await assert.rejects(
    a.call('desktop_app_menu', { app: 'Notes', path: ['Notes', 'Quit Notes'] }),
    /would quit the app, so desktop_app_menu never presses it/,
  );
  assert.deepEqual(a.callsOf('app.menu'), []);
});

test('desktop_app_type refuses what is not text', () => {
  assert.throws(() => assertTypeText({ text: { a: 1 } }, 10), /text must be a string/);
  assert.doesNotThrow(() => assertTypeText({ text: 'ok' }, 10));
  // no text at all clears a field only with replace
  assert.doesNotThrow(() => assertTypeText({ mode: 'replace' }, 10));
  assert.throws(() => assertTypeText({}, 10), /text is empty/);
});

/* -- Codex Computer Use (Sky) ------------------------------------ */
test("a program's key presses are read from its source", () => {
  assert.deepEqual(
    cuaKeyPresses(`await app.pressKey("super+q"); await sky.press_key({ app: pick("Notes"), key: 'cmd+a' }); // app.pressKey("cmd+q")`),
    ['super+q', 'Notes', 'cmd+a'],
  );
  assert.deepEqual(cuaKeyPresses('await app.keypress(`Return`); await app.hotkey("ctrl+c"'), ['Return', 'ctrl+c']);
  // computed and optional calls, and keys given one by one
  assert.deepEqual(cuaKeyPresses(`app["pressKey"]("cmd+q"); app.pressKey?.('cmd+w'); app["typeText"]("cmd+q")`), ['cmd+q', 'cmd+w']);
  assert.deepEqual(cuaKeyPresses('await app.hotkey("cmd", "q")'), ['cmd', 'q', 'cmd+q']);
  // escapes are decoded; one past the last code point stays as written
  assert.deepEqual(cuaKeyPresses(String.raw`a.pressKey("super+\x71"); a.pressKey("super+\u0071"); a.pressKey("super+\u{71}")`), [
    'super+q',
    'super+q',
    'super+q',
  ]);
  assert.deepEqual(cuaKeyPresses(String.raw`a.pressKey("\u{ffffff}")`), ['u{ffffff}']);
  assert.deepEqual(cuaKeyPresses(String.raw`a.pressKey("x\ny\"z")`), ['x\ny"z']);
  assert.deepEqual(cuaKeyPresses('await app.typeText("press cmd+q")'), []);
  assert.deepEqual(cuaKeyPresses(undefined), []);
});

function holdsRig() {
  const busy: any[] = [];
  const cu: any = {
    controlling: null,
    app: null,
    closed: false,
    liveHolder: () => cu.controlling,
    onActivity: () => {},
    holder: (c: string) => c,
    epoch: () => 0,
    release: async () => {
      cu.controlling = null;
    },
    helper: { acquireControl: async () => ({}) },
  };
  const holds = new NativeDesktopHolds({
    cu,
    isNativeThread: () => true,
    chatOf: () => 'chat',
    onBusy: (...a: any[]) => busy.push(a),
  });
  const run = (turnId: string, code: string) =>
    holds.observe({
      method: 'item/started',
      params: {
        threadId: 'nat',
        turnId,
        item: {
          type: 'mcpToolCall',
          server: 'cua_repl',
          tool: 'js',
          id: turnId,
          arguments: { code },
        },
      },
    });
  return { run, busy };
}

test('Codex Computer Use: a program that presses a blocked shortcut stops its turn, with what the model is told', () => {
  const r = holdsRig();
  r.run('t1', 'let a = await cua.getApp("com.apple.TextEdit"); await a.pressKey("cmd+s");');
  assert.deepEqual(r.busy, []);
  r.run('t2', 'await a.pressKey("super+n"); await a.pressKey("super+q");');
  const refusal = { reason: 'keys', combo: 'super+q', effect: 'quit the app' };
  assert.deepEqual(r.busy, [['nat', 't2', 'chat', null, 'super+q would quit the app, which computer use refuses by default', refusal]]);
  // once per turn
  r.run('t2', 'await a.pressKey("super+q");');
  assert.equal(r.busy.length, 1);
  // an invisible character in the name does not hide it
  r.run('t3', 'await a.pressKey("cmd\u200b+q");');
  assert.equal((r.busy as any[])[1][5].combo, 'cmd+q');
  assert.equal(refusalText(refusal), "Computer use stopped: it won't press super+q (quit the app).");
  assert.match(modelNote(refusal), /super\+q would quit the app.*Do not press it again/);
});

test('a refused shortcut leaves a chat note that names no app', () => {
  let meta: any = {};
  const refusals = new ControlRefusals({
    chats: {
      get: () => ({}),
      record: () => ({ meta }),
      patchMeta: (_: string, p: any) => ((meta = { ...meta, ...p }), true),
    },
    turnOf: () => 't',
    changed: () => {},
    now: () => 1,
  });
  assert.equal(
    refusals.note('c', {
      reason: 'keys',
      combo: 'cmd+q',
      effect: 'quit the app',
    }),
    true,
  );
  assert.equal(meta.notes[0].text, "Computer use stopped: it won't press cmd+q (quit the app).");
  assert.equal('refused' in meta.notes[0], false);
  // a refused app is still named
  refusals.note('c', { reason: 'blocked', app: 'Notes', name: 'Notes' });
  assert.deepEqual(meta.notes[1].refused, { app: 'Notes', name: 'Notes' });
});

test('the ported table keeps its notice', () => {
  const notice = fs.readFileSync(new URL('../electron/capabilities/contract/desktopBlockedKeys.NOTICE', import.meta.url), 'utf8');
  assert.match(notice, /MIT License/);
  assert.match(notice, /Copyright \(c\) 2026 Lovecast Inc\./);
  assert.match(notice, /175cc6785d17d9c84c7d4eb908a2c77c85078c34/);
});

test('the glow is left alone while the helper is not running', () => {
  const c = make({ helper: { running: false } });
  c.cu.glow(true, { pid: 5 });
  assert.deepEqual(c.calls, []);
});
