// The share extension's Swift, run for real: ShareInbox.swift (Foundation only) is compiled with a driver on a Mac, what it writes is read by the app's own parser, and the whole extension is type-checked against the iOS SDK. Skipped where there is no Swift compiler or SDK.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import './support/phone/register.ts';
import { SWIFT_STEP_TIMEOUT_MS, SWIFT_TEST_TIMEOUT_MS } from './support/swift-build-timeouts.ts';

const { mergeTargets, ownerKey, parseItem, targetsText } = await import(new URL('../mobile/src/share/contract.ts', import.meta.url).href);
const require = createRequire(new URL('../mobile/package.json', import.meta.url));
const files = require('./plugins/shareFiles.js');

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

const dir = mkdtempSync(join(tmpdir(), 'share-swift-'));
after(() => rmSync(dir, { recursive: true, force: true }));
const sources = new URL('../mobile/plugins/Share/', import.meta.url).pathname;
const limits = join(dir, 'ShareLimits.swift');
writeFileSync(limits, files.limitsSwift());

test('an item the extension writes is the item the app reads, and the limits and cleanup hold', {
  skip: hasSwift ? false : 'needs swiftc on macOS',
  timeout: SWIFT_TEST_TIMEOUT_MS,
}, () => {
  const owner = ownerKey('user-1');
  const targets = mergeTargets(null, { owner, pairId: 'pair-1', chats: [{ id: 'claude:abc', title: 'Fix login', at: 5 }] }, [
    { pairId: 'pair-1', name: 'Studio' },
  ]);
  writeFileSync(join(dir, 'targets.json'), targetsText(targets));
  copyFileSync(new URL('./fixtures/mobile/ShareInboxDriver.swift', import.meta.url).pathname, join(dir, 'main.swift'));
  execFileSync('swiftc', ['-o', join(dir, 'drv'), join(sources, 'ShareInbox.swift'), limits, join(dir, 'main.swift')], {
    stdio: 'pipe',
    timeout: SWIFT_STEP_TIMEOUT_MS,
  });
  const out = JSON.parse(execFileSync(join(dir, 'drv'), [dir], { encoding: 'utf8' }));
  assert.deepEqual(out.chats, ['Fix login']);
  assert.equal(out.computer, 'Studio');
  assert.equal(out.unknownComputer, 'Computer');
  assert.equal(out.badTargets, true);
  const read = (id: string) => parseItem(readFileSync(join(dir, 'share', 'inbox', id, 'item.json'), 'utf8'), id);
  assert.deepEqual(read('aaaaaaaa-0000-4000-8000-000000000001'), {
    id: 'aaaaaaaa-0000-4000-8000-000000000001',
    at: 1_800_000_000,
    owner,
    pairId: 'pair-1',
    chatId: 'claude:abc',
    text: 'Look\n\nhttps://example.com/x',
    files: [{ file: 'f0', name: 'a-b.txt', mime: 'text/plain', size: 5 }],
  });
  assert.equal(read('aaaaaaaa-0000-4000-8000-000000000002')?.chatId, undefined);
  assert.deepEqual(out.steps, [
    [0, 1],
    [1, 1],
  ]);
  assert.equal(out.empty, 'Nothing to send.');
  assert.equal(out.blank, 'blank.txt is empty.');
  assert.equal(out.many, 'A message holds at most 10 files.');
  assert.equal(out.big, 'movie.mov is larger than 20 MB.');
  assert.equal(out.long, 'The message is too long.');
  assert.match(out.storage, /Couldn't save it/);
  assert.equal(out.failed, true);
  assert.equal(out.leftBehind, false);
  assert.deepEqual([out.freshKept, out.oldGone, out.itemKept], [true, true, true]);
  assert.equal(out.emptyName, 'file');
  assert.ok(out.longName.length <= 200 && out.longName.endsWith('.png'));
});

test('the whole share extension type-checks against the iOS SDK as an app extension', {
  skip: hasSdk ? false : 'needs the iOS simulator SDK',
  timeout: SWIFT_TEST_TIMEOUT_MS,
}, () => {
  const all = readdirSync(sources).map((name) => join(sources, name));
  execFileSync(
    'xcrun',
    [
      '--sdk',
      'iphonesimulator',
      'swiftc',
      '-typecheck',
      '-swift-version',
      '5',
      '-application-extension',
      '-target',
      'arm64-apple-ios16.4-simulator',
      ...all,
      limits,
    ],
    { stdio: 'pipe', timeout: SWIFT_STEP_TIMEOUT_MS },
  );
});
