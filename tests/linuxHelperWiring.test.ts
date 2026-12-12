// Main's side of the Linux helper: its default-off switch (off, Linux is as before), where it is, the tools offered
// while it can only list apps and windows, what sessions are told, briefs that need computer use, and how the access
// card and the lists read answers that say "can't tell".
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';
import * as DK from './support/desktop-kit.ts';
import * as AK from './support/app-scoped-kit.ts';

const require = createRequire(import.meta.url);
const platforms = require('../electron/capabilities/computerPlatforms.cjs');
const launch = require('../electron/capabilities/computerLaunch.cjs');
const { helperAppPath } = require('../electron/capabilities/computerContract.cjs');
const { ComputerHelper } = require('../electron/capabilities/computer.cjs');
const { computerHealth } = require('../electron/capabilities/capabilityHealth.cjs');
const { isToolHidden, hiddenToolMessage, ToolVisibility } = require('../electron/capabilities/visibility.cjs');
const { surfaceNote } = require('../electron/capabilities/contract/surfaceNote.cjs');
const { harnessLacks } = require('../electron/app/orchestration.cjs');
const flags = require('../electron/platform/flags.cjs');
const { SPECS: DESKTOP_SPECS } = require('../electron/capabilities/tools/desktopSpecs.cjs');
const { SPECS: APP_SPECS } = require('../electron/capabilities/tools/appScopedSpecs.cjs');
const { FLAG_DEFS } = await import('../shared/flagDefs.mjs');

const { LINUX_HELPER_FLAG, LINUX_TOOLS, computerSupport, computerLimits, assertComputerSupport } = platforms;

test('the switch ships off, as a dated toggle, and with it off Linux is as before', () => {
  const def: any = FLAG_DEFS.find((d: any) => d.key === LINUX_HELPER_FLAG);
  assert.deepEqual([def.default, def.mode, def.remove === 'permanent'], [false, 'toggle', false]);
  const off = computerSupport('linux');
  assert.deepEqual(
    [off.supported, off.reasonCode, off.reason],
    [false, 'computer.platform', "MoPilot's computer use is unavailable on Linux."],
  );
  assert.throws(() => assertComputerSupport('linux'), /unavailable on Linux/);
  assert.equal(computerLimits('linux'), null);
  assert.equal(helperAppPath({ platform: 'linux', repoRoot: '/r' }), path.join('/r', 'native/helper/build', 'MoPilot.app'));
  assert.equal(new ComputerHelper({ platform: 'linux', appPath: import.meta.filename }).installed, false);
});

test('switched on, Linux has a helper that can do only part of computer use; other systems are unchanged', () => {
  assert.equal(computerSupport('linux', undefined, true).supported, true);
  assert.match(computerLimits('linux', true), /only list running apps and their windows/);
  assert.doesNotThrow(() => assertComputerSupport('linux', undefined, true));
  assert.deepEqual(computerSupport('darwin', undefined, true), { supported: true });
  assert.deepEqual(computerSupport('win32', true, true), { supported: true });
  assert.equal(computerLimits('darwin', true), null);
  assert.equal(computerLimits('freebsd', true), null);
});

test('its entry is the checkout’s source, or the packaged resources (not shipped yet)', () => {
  assert.equal(helperAppPath({ platform: 'linux', repoRoot: '/r', linuxHelper: true }), path.join('/r', 'native/linux-helper/bridge.mjs'));
  assert.equal(
    helperAppPath({ platform: 'linux', repoRoot: '/r', packaged: true, resourcesPath: '/res', linuxHelper: true }),
    path.join('/res', 'computer-use', 'linux-helper', 'bridge.mjs'),
  );
  assert.equal(launch.linuxHelperPath({ repoRoot: '/r' }), path.join('/r', 'native/linux-helper/bridge.mjs'));
  assert.equal(launch.buildHint('linux'), 'run git checkout -- native/linux-helper');
  const health = computerHealth({
    enabled: true,
    helper: { path: '/r/x', installed: true, packaged: false, platform: 'linux', running: true, version: '0.1.0', error: null },
    permissions: {},
  });
  assert.equal(health.state, 'ready');
});

const COMPUTER_TOOLS = [...DESKTOP_SPECS, ...APP_SPECS]
  .map((s: any) => s.name)
  .concat('computer_screenshot', 'computer_elements', 'computer_click');
const LIMITS = computerLimits('linux', true);

test('only the tools the helper can serve are shown; the rest say why', () => {
  const shown = COMPUTER_TOOLS.filter((n) => !isToolHidden(n, { computerLimits: LIMITS }));
  assert.deepEqual([...shown].sort(), [...LINUX_TOOLS].sort());
  assert.equal(isToolHidden('list_sidebar', { computerLimits: LIMITS }), false);
  for (const name of ['desktop_screenshot', 'desktop_write_clipboard', 'desktop_app_script', 'computer_screenshot'])
    assert.match(hiddenToolMessage(name, { computerLimits: LIMITS }), new RegExp(`^${name} is unavailable: .*only list running apps`));
  assert.doesNotMatch(hiddenToolMessage('desktop_screenshot', { computerLimits: LIMITS, computerUnavailable: 'Gone.' }), /only list/);
  assert.doesNotMatch(hiddenToolMessage('desktop_screenshot', { computerLimits: LIMITS, nativeComputer: true }), /only list/);
  assert.doesNotMatch(hiddenToolMessage('desktop_app_release', { computerLimits: LIMITS }), /only list/);
});

test('the app’s visibility reads this system’s limits', () => {
  const registry = { has: () => true };
  const limited = new ToolVisibility({ registry, isEnabled: () => true, computerLimits: () => LIMITS });
  assert.equal(limited.facts().computerLimits, LIMITS);
  assert.equal(limited.hides('desktop_screenshot'), true);
  assert.equal(limited.managedComputer(), false);
  // by default from computerPlatforms.cjs: nothing is limited while the switch is off
  assert.equal('computerLimits' in new ToolVisibility({ registry, isEnabled: () => true }).facts(), false);
});

test('the live helper decides, not the switch and platform alone: a connected fake is never guessed as the real one', () => {
  const { helperLimits } = platforms;
  const registry = { has: () => true };
  // the switch is on, but a helper already listening (connectTo: the e2e fake, or SAGE_CU_FAKE_HELPER in a
  // checkout) is judged on what it reports, so nothing of the Linux rule hides its tools
  const connected = new ToolVisibility({
    registry,
    isEnabled: () => true,
    computerLimits: () => helperLimits({ platform: 'linux', connectTo: '/tmp/fake.sock' }, true),
  });
  assert.equal(connected.hides('desktop_click'), false);
  assert.equal('computerLimits' in connected.facts(), false);
  // the real Linux observe helper (no connectTo) is limited while its switch is on
  const real = new ToolVisibility({
    registry,
    isEnabled: () => true,
    computerLimits: () => helperLimits({ platform: 'linux', connectTo: null }, true),
  });
  assert.equal(real.hides('desktop_click'), true);
  assert.equal(real.hides('desktop_app_list_windows'), false);
  // no helper known yet (computer use not set up): nothing hidden for it
  assert.equal(
    new ToolVisibility({ registry, isEnabled: () => true, computerLimits: () => helperLimits(null, true) }).hides('desktop_click'),
    false,
  );
});

test('sessions are told computer use here only lists', () => {
  const note = surfaceNote([...LINUX_TOOLS], { yourChrome: false });
  assert.match(note, /can only list running apps and their windows/);
  assert.match(note, /desktop_request_access.*desktop_app_list_windows/);
  assert.doesNotMatch(note, /take over the screen/);
  assert.match(surfaceNote([...LINUX_TOOLS, 'desktop_screenshot'], { yourChrome: false }), /take over the screen/);
});

test('a brief that needs computer use is not given to a harness while the helper can only list', (t) => {
  const m = mock.method(flags, 'isEnabled', () => true);
  t.after(() => m.mock.restore());
  assert.equal(harnessLacks(() => true, 'linux')('claude', 'computer_use'), true);
  assert.equal(harnessLacks(() => true, 'darwin')('claude', 'computer_use'), false);
});

const GEDIT = { bundleId: 'gedit', name: 'gedit', pid: 100 };

test('access on a view-only helper: view tier, no input extras, refusals and unknown apps said as they are', async () => {
  const r = DK.rig();
  r.helper.resolved.set('gedit', { query: 'gedit', app: { ...GEDIT, running: true }, viewOnly: true });
  r.helper.resolved.set('keepassxc', { query: 'keepassxc', app: null, refused: 'a password manager' });
  r.helper.resolved.set('mopilot', { query: 'mopilot', app: null, refused: 'MoPilot' });
  r.helper.resolved.set('kate', { query: 'kate', app: null, reason: 'no running app by that name' });
  r.helper.perms = {};
  const out = JSON.parse(
    (
      await r.call('desktop_request_access', { apps: ['gedit', 'keepassxc', 'mopilot', 'kate'], clipboardWrite: true, screenControl: true })
    )[0].text,
  );
  assert.deepEqual(out.granted, [{ app: 'gedit', bundleId: 'gedit', tier: 'read' }]);
  assert.deepEqual(
    out.denied.map((x: any) => x.reason),
    ['MoPilot never controls a password manager', 'MoPilot never controls MoPilot', 'no running app by that name'],
  );
  assert.deepEqual([out.clipboardWrite, out.screenControl, out.next], [false, false, undefined]);
  assert.match(out.tiers, /desktop_app_list_windows/);
  const card = r.asks.find((a: any) => a.kind === 'computerAccessSet') as any;
  const params = card.params ?? card;
  assert.deepEqual([params.clipboardWrite, params.screenControl], [false, false]);

  r.helper.apps = [{ ...GEDIT, frontmost: null }];
  const listed = JSON.parse((await r.call('desktop_list_granted_applications'))[0].text);
  assert.deepEqual([listed.apps[0].running, listed.apps[0].frontmost], [true, null]);
  r.helper.apps = [{ ...GEDIT, frontmost: true }];
  assert.equal(JSON.parse((await r.call('desktop_list_granted_applications'))[0].text).apps[0].frontmost, true);
});

test('what the helper cannot tell about windows stays null', async () => {
  const r = AK.rig();
  r.helper.call = async () => ({
    app: { frontmost: null },
    windows: [{ window_id: 0, title: 't', is_main: null, is_minimized: null, is_hidden: true, is_off_space: undefined }],
  });
  const out = JSON.parse((await r.call('desktop_app_list_windows', { app: 'Notes' }))[0].text);
  assert.equal(out.frontmost, null);
  assert.deepEqual(
    [out.windows[0].is_main, out.windows[0].is_minimized, out.windows[0].is_hidden, out.windows[0].is_off_space],
    [null, null, true, false],
  );
});

test('an app the user blocked reads and is noted as blocked, whatever the helper says of it', async () => {
  const r = DK.rig({ deny: ['gedit', 'org.kde.kate'] });
  r.helper.resolved.set('Text Editor', { query: 'Text Editor', app: null, refused: 'blocked in Settings', blocked: true });
  r.helper.resolved.set('Kate', { query: 'Kate', app: { bundleId: 'org.kde.kate', name: 'Kate' }, refused: 'blocked by the user' });
  const noted: any[] = [];
  const { guarded } = require('../electron/capabilities/contract/actionGuard.cjs');
  const out = await guarded({ onNoGo: (x: any) => noted.push(x) }, async () =>
    JSON.parse((await r.call('desktop_request_access', { apps: ['Text Editor', 'Kate'] }))[0].text),
  );
  assert.deepEqual(
    out.denied.map((x: any) => x.reason),
    ['blocked in Settings → Computer use', 'blocked in Settings → Computer use'],
  );
  assert.doesNotMatch(JSON.stringify(out), /never controls/);
  assert.deepEqual(noted, [
    { reason: 'blocked', app: 'Text Editor', name: 'Text Editor' },
    { reason: 'blocked', app: 'Kate', name: 'Kate' },
  ]);
});
