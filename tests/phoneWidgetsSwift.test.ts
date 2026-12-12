// The widgets' Swift, run for real: WidgetStore.swift and WidgetDigest.swift (Foundation only) are compiled with a driver on a Mac over files the app's own TypeScript wrote, and the widget target and the notification extension (with MOPILOT_WIDGETS) are type-checked against the iOS SDK with a stand-in for the Sodium pod. Skipped where there is no Swift compiler or SDK.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import './support/phone/register.ts';
import { SWIFT_STEP_TIMEOUT_MS, SWIFT_TEST_TIMEOUT_MS } from './support/swift-build-timeouts.ts';

const contract = await import(new URL('../mobile/src/widgets/contract.ts', import.meta.url).href);

const works = (command: string, args: string[]) => {
  try {
    execFileSync(command, args, { stdio: 'ignore', timeout: SWIFT_STEP_TIMEOUT_MS });
    return true;
  } catch {
    return false;
  }
};
const mac = process.platform === 'darwin';
const hasSwift = mac && works('swiftc', ['--version']);
const hasSdk = mac && works('xcrun', ['--sdk', 'iphonesimulator', '--show-sdk-path']);

const dir = mkdtempSync(join(tmpdir(), 'widget-swift-'));
after(() => rmSync(dir, { recursive: true, force: true }));
const plugin = (path: string) => new URL(`../mobile/plugins/${path}`, import.meta.url).pathname;
const fixture = (name: string) => new URL(`./fixtures/mobile/${name}`, import.meta.url).pathname;

// 2027-01-15 08:00:00 UTC
const NOW = 1_800_000_000;
const chats = [
  { id: 'claude:a', title: 'Fix login', state: 'waiting', at: (NOW - 60) * 1000 },
  { id: 'thread-b', title: 'Ship it', state: 'waiting', at: (NOW - 30) * 1000 },
  { id: 'thread-c', title: 'Idle', state: 'idle', at: NOW * 1000 },
];

function appFiles(group: string) {
  const owner = 'owner-1';
  const write = (name: string, text: string) => {
    mkdirSync(dirname(join(group, 'widgets', name)), { recursive: true });
    writeFileSync(join(group, 'widgets', name), text);
  };
  const read = contract.needsFrom('pair-1', chats, NOW, (ref: string) => `sealed(pair-1,${ref},1)`);
  write('gate.json', contract.gateText({ owner, titles: true, pairs: ['pair-1', 'pair-2'] }));
  const window = (label: string, left: number, resetsAt: number | null) => ({ label, left, resetsAt, at: NOW, stale: false });
  write(
    contract.computerFile('pair-1'),
    contract.snapshotText({
      owner,
      pair: 'pair-1',
      at: NOW,
      ...read,
      usage: [
        { harness: 'claude', windows: [window('5-hour', 20, NOW + 3600), window('Weekly', 70, NOW + 200_000)] },
        { harness: 'codex', windows: [window('5-hour', 5, NOW + 3600)] },
      ],
    }),
  );
  // another account's file, and a computer that is no longer paired: neither is ever shown
  const other = { at: NOW, needs: [{ ref: 'x', since: NOW }], seen: [], usage: [] };
  write('computers/other.json', contract.snapshotText({ ...other, owner: 'someone', pair: 'pair-1' }));
  write('computers/removed.json', contract.snapshotText({ ...other, owner, pair: 'pair-9' }));
  write('pushes/removed.json', contract.pushText({ owner, ref: 'removed', needs: true, at: NOW, pair: 'pair-9' }));
  write('computers/broken.json', '{');
  return read;
}

test('what the app writes is what the widgets say: counts per computer, age, resets, pushes and sign-out', {
  skip: hasSwift ? false : 'needs swiftc on macOS',
  timeout: SWIFT_TEST_TIMEOUT_MS,
}, () => {
  const group = join(dir, 'group');
  const read = appFiles(group);
  const [newer, older] = read.needs.map((row: any) => row.ref);
  copyFileSync(fixture('WidgetDriver.swift'), join(dir, 'main.swift'));
  execFileSync(
    'swiftc',
    ['-o', join(dir, 'drv'), plugin('Widgets/WidgetStore.swift'), plugin('Widgets/WidgetDigest.swift'), join(dir, 'main.swift')],
    { stdio: 'pipe', timeout: SWIFT_STEP_TIMEOUT_MS },
  );
  const out = JSON.parse(execFileSync(join(dir, 'drv'), [group, String(NOW), 'newref', older], { encoding: 'utf8' }));
  const titles = [`T:sealed(pair-1,${newer},1)`, `T:sealed(pair-1,${older},1)`];
  // pair-2 has never been read: said, not counted as nothing
  assert.deepEqual(out.first, {
    headline: '2 chats need you',
    count: 2,
    lines: titles,
    old: true,
    unread: 1,
    note: 'as of 08:00 · 1 computer not read',
    opened: 2,
  });
  assert.equal(out.old.note, 'as of 08:00 · 1 computer not read');
  assert.deepEqual([out.gone.headline, out.gone.count, out.gone.note], ['Open MoPilot to update', 0, '']);
  assert.deepEqual(out.usage, [
    { name: 'Claude', value: '20% left', detail: '5-hour' },
    { name: 'Codex', value: '5% left', detail: '5-hour' },
  ]);
  assert.equal(out.usageOld[0].detail, '5-hour · as of 08:00');
  // past its reset a window gives no percentage; another window of the login still does, under its own name
  assert.deepEqual(out.usageReset, [
    { name: 'Claude', value: '70% left', detail: 'Weekly · as of 08:00' },
    { name: 'Codex', value: 'Reset', detail: 'Open to refresh' },
  ]);
  assert.deepEqual(out.changes.slice(0, 3), [600, 900, 3600]);
  assert.deepEqual(out.refused, [false, false, false]);
  assert.equal(out.took, true);
  const pushed = contract.parsePush(out.pushFile);
  assert.deepEqual(pushed, { owner: 'owner-1', ref: 'newref', needs: true, at: NOW + 1, pair: 'pair-2', st: 'sealed(pair-2,newref,1)' });
  assert.deepEqual([out.pushed.count, out.pushed.lines[0]], [3, 'T:sealed(pair-2,newref,1)']);
  assert.equal(out.done, true);
  assert.deepEqual(out.afterDone.lines, ['T:sealed(pair-2,newref,1)', titles[0]]);
  assert.deepEqual(contract.parsePush(out.clearedFile), { owner: 'owner-1', ref: 'newref', needs: false, at: NOW + 5, pair: 'pair-2' });
  assert.equal(out.cleared.count, 1);
  assert.deepEqual(contract.parsePush(out.mergedFile), { owner: 'owner-1', ref: 'merged', needs: true, at: NOW + 7 });
  assert.equal(contract.parsePush(out.quietFile).st, undefined);
  assert.equal(out.titlesOff.opened, 0);
  assert.deepEqual(out.titlesOff.lines, ['A chat needs you', 'A chat needs you']);
  assert.deepEqual([out.late, out.recreated, out.signedOut.headline], [false, false, 'Open MoPilot']);
});

test('the widget target, and the notification extension with the widgets’ record, type-check against the iOS SDK', {
  skip: hasSdk ? false : 'needs the iOS simulator SDK',
  timeout: SWIFT_TEST_TIMEOUT_MS,
}, () => {
  const modules = join(dir, 'modules');
  mkdirSync(modules, { recursive: true });
  const xcrun = (args: string[]) =>
    execFileSync('xcrun', ['--sdk', 'iphonesimulator', 'swiftc', '-swift-version', '5', ...args], {
      stdio: 'pipe',
      timeout: SWIFT_STEP_TIMEOUT_MS,
    });
  const target = ['-target', 'arm64-apple-ios16.4-simulator'];
  xcrun([
    ...target,
    '-emit-module',
    '-parse-as-library',
    '-module-name',
    'Sodium',
    '-emit-module-path',
    join(modules, 'Sodium.swiftmodule'),
    fixture('SodiumStub.swift'),
  ]);
  const check = (sources: string[], more: string[] = []) =>
    xcrun([...target, '-typecheck', '-parse-as-library', '-application-extension', '-I', modules, ...more, ...sources.map(plugin)]);
  const names = ['StatusWidgets', 'WidgetStore', 'WidgetDigest', 'WidgetKeys'].map((name) => `Widgets/${name}.swift`);
  check([...names, 'Shared/SealedTitle.swift']);
  const service = ['NotificationService.swift', 'Shared/SealedTitle.swift'];
  check([...service, ...['WidgetStore', 'WidgetKeys', 'WidgetPush'].map((name) => `Widgets/${name}.swift`)], ['-D', 'MOPILOT_WIDGETS']);
  // without the condition the extension needs none of the widgets' files
  check(service);
  assert.ok(readFileSync(plugin('NotificationService.swift'), 'utf8').includes('#if MOPILOT_WIDGETS'));
});
