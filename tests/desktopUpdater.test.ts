// Windows and Linux installs that stage their update download, verify and restart into it as macOS does, and others keep the browser offer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calls, setPlatform, make, responses, feedBody, mock, Updater, ENDPOINTS, app } from './support/updater/fixture.ts';
import { createRequire } from 'node:module';

const { readUpdateFeed } = createRequire(import.meta.url)('../electron/updates/feed.cjs');

const SHA = 'b'.repeat(64);
const linuxFeed = () =>
  feedBody({
    schema: 1,
    releases: [],
    linuxReleases: [
      {
        version: '2.0.0',
        platform: 'linux',
        arch: process.arch,
        rolloutPct: 100,
        url: 'https://example.com/MoPilot-2.0.0.deb',
        notes: 'n',
        pub_date: '2026-11-01T00:00:00Z',
        sha256: SHA,
        size: 7,
      },
    ],
  });

function stagedInstaller() {
  const stage = { ready: () => true, commit: mock.fn(async (_restart: boolean) => {}), cancel: mock.fn() };
  const installer = { restartOnly: true, prepare: mock.fn(async (..._args: unknown[]) => stage) };
  return { stage, installer };
}

test('a Linux install that stages its update downloads the checked package and restarts into it through the exit gate', async () => {
  setPlatform('linux');
  responses.fetchImpl = async () => linuxFeed();
  const { stage, installer } = stagedInstaller();
  const gate = mock.fn(async () => true);
  const activationAttempt = mock.fn();
  const { u } = make({ desktopInstaller: installer, gate, activationAttempt });
  assert.equal(u.manual, false);
  assert.equal(u.state.manual, undefined);
  await u.check();
  await u.downloadWork;
  assert.equal(u.state.status, 'ready');
  assert.equal(u.state.available.version, '2.0.0');
  const [file, version, , , update] = installer.prepare.mock.calls[0].arguments as any[];
  assert.equal(file, '/tmp/update.zip');
  assert.equal(version, '2.0.0');
  // the stable manifest's checksum reaches the installer, which refuses a package without one
  assert.deepEqual([update.sha256, update.size], [SHA, 7]);

  // a plain Quit leaves the install alone: only a restart shows that the new version starts
  assert.equal(u.installOnQuit(), undefined);
  assert.equal(stage.commit.mock.callCount(), 0);

  assert.equal(await u.install(), true);
  assert.equal(gate.mock.callCount(), 1);
  assert.deepEqual(stage.commit.mock.calls[0].arguments, [true]);
  assert.deepEqual(activationAttempt.mock.calls[0].arguments, ['2.0.0', 'stable']);
  assert.deepEqual(calls.at(-1), ['quit']);
  assert.equal(
    calls.some((call) => call[0] === 'open'),
    false,
  );
  u.dispose();
});

test('a Windows staged install reads the restricted feed checksum and refreshes to a newer version before the restart', async () => {
  setPlatform('win32');
  let name = '2.0.0';
  responses.fetchImpl = async () => feedBody({ url: 'https://example.com/MoPilot-Setup.exe', name, notes: '', sha256: SHA, size: 9 });
  const { installer } = stagedInstaller();
  const { u } = make({ desktopInstaller: installer, token: async () => 'tok' });
  u.configure({ auto: false, channel: 'beta' });
  await u.check();
  await u.downloadWork;
  assert.equal(u.state.status, 'ready');
  const update = installer.prepare.mock.calls[0].arguments[4] as any;
  assert.deepEqual([update.sha256, update.size, update.rollback], [SHA, 9, undefined]);

  name = '2.1.0';
  await u.check();
  await u.downloadWork;
  assert.equal(installer.prepare.mock.callCount(), 2);
  assert.equal(u.state.available.version, '2.1.0');
  u.dispose();
});

test('a Windows or Linux copy that cannot stage its update keeps the package download in the browser', async () => {
  for (const platform of ['win32', 'linux']) {
    setPlatform(platform);
    // the fixture's executable is no per-user NSIS install and no unpacked .tar.gz
    const u = new Updater({ installId: 'iid', broadcast() {}, endpoints: ENDPOINTS });
    assert.equal(u.installer, null);
    assert.equal(u.manual, true);
    assert.equal(u.state.manual, true);
    u.dispose();
  }
  setPlatform('linux');
  const { u } = make({ desktopInstaller: undefined });
  assert.equal(u.manual, true);
  u.dispose();
  assert.equal(app.isPackaged, true);
});

test('a copy that finds it cannot install updates itself is offered the package in the browser from then on', async () => {
  setPlatform('win32');
  responses.fetchImpl = async () => feedBody({ url: 'https://example.com/MoPilot-Setup.exe', name: '2.0.0', notes: 'n' });
  const unsigned = Object.assign(new Error('This copy of MoPilot is not signed'), { offerPackage: true });
  const installer = { restartOnly: true, prepare: mock.fn(async () => Promise.reject(unsigned)) };
  const { u } = make({ desktopInstaller: installer, token: async () => 'tok' });
  u.configure({ auto: false, channel: 'beta' });
  await u.check();
  await u.downloadWork;
  assert.deepEqual(
    [u.state.status, u.state.manual, u.state.error, u.state.available.url],
    ['ready', true, null, 'https://example.com/MoPilot-Setup.exe'],
  );
  assert.equal(u.manual, true);
  assert.equal(u.installer, null);
  assert.equal(await u.install(), true);
  assert.deepEqual(calls.at(-1), ['open', 'https://example.com/MoPilot-Setup.exe']);
  u.dispose();

  // any other failure stays an error the next check retries
  const broken = { restartOnly: true, prepare: mock.fn(async () => Promise.reject(new Error('did not match its published checksum'))) };
  const second = make({ desktopInstaller: broken, token: async () => 'tok' }).u;
  second.configure({ auto: false, channel: 'beta' });
  await second.check();
  await second.downloadWork;
  assert.deepEqual([second.state.status, second.manual], ['error', false]);
  assert.match(second.state.error, /did not match/);
  second.dispose();
});

test('a package offer for a check the channel switch retired changes nothing', async () => {
  setPlatform('linux');
  responses.fetchImpl = async () => linuxFeed();
  let release: (value: unknown) => void = () => {};
  const unsigned = Object.assign(new Error('no checksum'), { offerPackage: true });
  const installer = {
    restartOnly: true,
    prepare: mock.fn(() => new Promise((resolve) => (release = resolve)).then(() => Promise.reject(unsigned))),
  };
  const { u } = make({ desktopInstaller: installer, token: async () => null });
  await u.check();
  while (installer.prepare.mock.callCount() === 0) await new Promise((resolve) => setTimeout(resolve, 1));
  u.configure({ auto: false, channel: 'beta' });
  release(undefined);
  await u.downloadWork;
  assert.equal(u.manual, false);
  assert.notEqual(u.state.status, 'ready');
  u.dispose();
});

test('a package offer replaces a stage it supersedes, and one for a retired check changes nothing', async () => {
  const { offerPackage } = createRequire(import.meta.url)('../electron/updates/windows.cjs');
  const cancel = mock.fn();
  const set = mock.fn();
  const updater: any = { current: () => true, set, installer: {}, manual: false, stagedArtifact: { stage: { cancel } } };
  offerPackage(updater, {}, { url: 'https://example.com/p.exe', name: '2.0.0', notes: '' });
  assert.equal(cancel.mock.callCount(), 1);
  assert.deepEqual([updater.stagedArtifact, updater.installer, updater.manual], [null, null, true]);
  assert.equal((set.mock.calls[0].arguments[0] as any).available.url, 'https://example.com/p.exe');
  const retired: any = { current: () => false, set, installer: {}, manual: false, stagedArtifact: null };
  offerPackage(retired, {}, { url: 'https://example.com/p.exe', name: '2.0.0', notes: '' });
  assert.equal(set.mock.callCount(), 1);
  assert.equal(retired.manual, false);
});

test('a version the helper rolled back is not staged again by a scheduled check, only by Check for updates', async () => {
  setPlatform('linux');
  responses.fetchImpl = async () => linuxFeed();
  const { installer } = stagedInstaller();
  const { u } = make({ desktopInstaller: installer, rolledBack: () => '2.0.0' });
  await u.check();
  assert.equal(u.state.status, 'idle');
  assert.equal(installer.prepare.mock.callCount(), 0);
  await u.check({ manual: true });
  await u.downloadWork;
  assert.equal(installer.prepare.mock.callCount(), 1);
  assert.equal(u.state.status, 'ready');
  u.dispose();
});

test('an explicit rollback offer is never skipped as the rolled-back version', async () => {
  const intent = { fromVersion: '2.0.0', channel: 'beta', requestId: '11111111-2222-4333-8444-555555555555' };
  const body = {
    url: 'https://example.com/MoPilot-1.9.0.deb',
    name: '1.9.0',
    notes: '',
    rollback: intent,
    sha256: 'c'.repeat(64),
    size: 3,
  };
  const read = (skip: string) =>
    readUpdateFeed({
      skip,
      url: 'https://example.com/feed',
      channel: 'beta',
      version: '2.0.0',
      platform: 'linux',
      arch: 'x64',
      installId: 'i',
      headers: {},
      fetch: async () => feedBody(body),
    });
  assert.equal((await read('1.9.0')).name, '1.9.0');
  body.rollback = undefined as any;
  body.name = '2.1.0';
  assert.equal(await read('2.1.0'), null);
  assert.equal((await read('2.2.0')).name, '2.1.0');
});
