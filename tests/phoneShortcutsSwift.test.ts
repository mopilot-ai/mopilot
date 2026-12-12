// The shortcuts' Swift, run for real: ShortcutLogic.swift and ShortcutTitle.swift are compiled with a driver on a Mac over files the app's TypeScript wrote (the share sheet's chat list, the widget files, titles sealed by the app), the item "Send to chat" writes is delivered by the app's own share queue, and the app target's new sources are type-checked against the iOS SDK. Skipped where there is no Swift compiler or SDK.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import './support/phone/register.ts';
import { createNodePrimitives } from '../shared/remote/nodePrimitives.mjs';
import { memoryStore, tick } from './support/phone/share-kit.ts';
import { SWIFT_STEP_TIMEOUT_MS, SWIFT_TEST_TIMEOUT_MS } from './support/swift-build-timeouts.ts';

const load = (path: string) => import(new URL(`../mobile/src/${path}`, import.meta.url).href);
const widgets = await load('widgets/contract.ts');
const share = await load('share/contract.ts');
const { createShareQueue } = await load('share/queue.ts');
const { sealTitle } = await load('push/sealedTitle.ts');
const files = createRequire(new URL('../mobile/package.json', import.meta.url))('./plugins/shareFiles.js');
const withShortcuts = createRequire(new URL('../mobile/package.json', import.meta.url))('./plugins/withShortcuts.js');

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

const dir = mkdtempSync(join(tmpdir(), 'shortcut-swift-'));
after(() => rmSync(dir, { recursive: true, force: true }));
// the app target's sources exactly as the plugin writes them
const sources = join(dir, 'ios');
withShortcuts.writeShortcutFiles(sources);
const written = (name: string) => join(sources, withShortcuts.DIR, name);

const NOW = 1_800_000_000;
const ITEM = 'AAAAAAAA-0000-4000-8000-000000000001';

test('what needs me and send to chat, over the app’s own files', {
  skip: hasSwift ? false : 'needs swiftc on macOS',
  timeout: SWIFT_TEST_TIMEOUT_MS,
}, async () => {
  const group = join(dir, 'group');
  const write = (name: string, text: string) => {
    mkdirSync(dirname(join(group, name)), { recursive: true });
    writeFileSync(join(group, name), text);
  };
  const prim = createNodePrimitives();
  const key = new Uint8Array(32).fill(7);
  const seal = (ref: string, title: string) => sealTitle({ key, ref, title, nonce: prim.randomBytes(24), seal: prim.aeadSeal });
  const owner = share.ownerKey('user-1');
  const targets = share.mergeTargets(null, { owner, pairId: 'pair-1', chats: [{ id: 'claude:abc', title: 'Fix login', at: 5 }] }, [
    { pairId: 'pair-1', name: 'Studio' },
  ]);
  // a chat of a computer that is no longer paired is not offered
  targets.chats.push({ pairId: 'pair-9', chatId: 'claude:z', title: 'Gone', at: 1 });
  write('share/targets.json', share.targetsText(targets));
  const read = widgets.needsFrom(
    'pair-1',
    [
      { id: 'claude:abc', title: 'Fix login 中文', state: 'waiting', at: NOW * 1000 },
      { id: 'claude:def', state: 'waiting', at: (NOW - 9) * 1000 },
    ],
    NOW,
    seal,
  );
  write('widgets/gate.json', widgets.gateText({ owner, titles: true, pairs: ['pair-1', 'pair-2'] }));
  write(`widgets/${widgets.computerFile('pair-1')}`, widgets.snapshotText({ owner, pair: 'pair-1', at: NOW, ...read, usage: [] }));
  copyFileSync(new URL('./fixtures/mobile/ShortcutDriver.swift', import.meta.url).pathname, join(dir, 'main.swift'));
  const compiled = withShortcuts.SOURCES.filter((name: string) => name !== 'MoPilotShortcuts.swift').map(written);
  execFileSync('swiftc', ['-o', join(dir, 'drv'), ...compiled, join(dir, 'main.swift')], { stdio: 'pipe', timeout: SWIFT_STEP_TIMEOUT_MS });
  const row = read.needs[0];
  const out = JSON.parse(
    execFileSync(join(dir, 'drv'), [group, String(NOW), Buffer.from(key).toString('hex'), row.st, row.ref, ITEM], { encoding: 'utf8' }),
  );
  // draft-irtf-cfrg-xchacha 2.2.1
  assert.equal(out.subkey, '82413b4227b27bfed30e42508a877d73a0f9e4d58a74a853c12ec41326d3ecdc');
  assert.deepEqual(out.badHex, [true, true]);
  assert.deepEqual([out.title, out.wrongRef, out.wrongKey, out.garbage], ['Fix login 中文', 'nil', 'nil', 'nil']);
  assert.deepEqual(out.choices, [['pair-1\nclaude:abc', 'Fix login', 'Studio']]);
  assert.equal(out.sent, 'saved');
  assert.equal(out.empty, 'Nothing to send.');
  assert.equal(out.long, 'The message is too long.');
  assert.match(out.gone, /isn't in MoPilot's recent chats/);
  assert.equal(out.folders, 1);
  assert.equal(out.answer, '2 chats need you: Fix login 中文. As of 08:00. 1 computer not read.');
  assert.equal(out.noKey, '2 chats need you. As of 08:00. 1 computer not read.');
  assert.equal(out.titlesOff, out.noKey);
  assert.equal(out.openedWhenOff, 0);
  // removed while offline, or a list another account left: nothing is offered or written
  assert.match(out.removed, /isn't in MoPilot's recent chats/);
  assert.equal(out.removedChoices, 0);
  assert.equal(out.otherAccount, 'Open MoPilot and connect your computer first.');
  assert.equal(out.foldersAfter, 1);
  assert.equal(out.stale, 'No recent data. Open MoPilot to update.');
  assert.equal(out.noData, 'No data yet. Open MoPilot.');
  assert.deepEqual([out.signedOut, out.signedOutChoices], ['Open MoPilot and connect your computer first.', 0]);

  // the item is the share extension's contract, and the app's queue delivers it under its own id
  const item = share.parseItem(out.item, ITEM);
  assert.deepEqual(item, { id: ITEM, at: NOW, owner, pairId: 'pair-1', chatId: 'claude:abc', text: 'Run the tests', files: [] });
  const memory = memoryStore();
  await memory.store.writeState(ITEM, '');
  const sent: any[] = [];
  const queue = createShareQueue({
    store: { ...memory.store, items: async () => (sent.length ? [] : [{ folder: ITEM, item: out.item, state: null }]) },
    now: () => NOW * 1000,
    account: () => ({ userId: 'user-1', online: 'pair-1', pairs: ['pair-1'] }),
    idempotent: async () => true,
    upload: async () => assert.fail('no files'),
    send: async (params: unknown) => void sent.push(params),
    lost: () => false,
    onChange: () => {},
  });
  await queue.drain();
  await tick();
  assert.deepEqual(
    sent.map((p) => [p.chatId, p.text, p.sendId]),
    [['claude:abc', 'Run the tests', ITEM]],
  );
});

test('the app target’s new sources type-check against the iOS SDK', {
  skip: hasSdk ? false : 'needs the iOS simulator SDK',
  timeout: SWIFT_TEST_TIMEOUT_MS,
}, () => {
  execFileSync(
    'xcrun',
    [
      '--sdk',
      'iphonesimulator',
      'swiftc',
      '-typecheck',
      '-parse-as-library',
      '-swift-version',
      '5',
      '-target',
      'arm64-apple-ios16.4-simulator',
      ...withShortcuts.SOURCES.map(written),
    ],
    { stdio: 'pipe', timeout: SWIFT_STEP_TIMEOUT_MS },
  );
  assert.equal(files.limitsSwift().includes('ShareLimits'), true);
});
