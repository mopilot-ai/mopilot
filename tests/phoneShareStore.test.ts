// The share inbox on disk (mobile/src/platform/shareStore.ts): the layout the extension writes, removal that leaves no half item, and the chat list written through the protected writer.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import './support/phone/register.ts';

const fsKit = new URL('./support/phone/group-fs.ts', import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) => (specifier === 'expo-file-system' ? { url: fsKit, shortCircuit: true } : next(specifier, context)),
});
const { containers, Directory } = await import(fsKit);
const { createShareStore, ROOT } = await import(new URL('../mobile/src/platform/shareStore.ts', import.meta.url).href);

const root = mkdtempSync(join(tmpdir(), 'share-group-'));
after(() => rmSync(root, { recursive: true, force: true }));
containers['group.test'] = new Directory(root);

const calls: string[] = [];
const native = {
  async writeProtected(relative: string, text: string) {
    calls.push(`write ${relative}`);
    mkdirSync(join(root, ROOT), { recursive: true });
    writeFileSync(join(root, relative), text);
  },
  async excludeFromBackup(relative: string) {
    calls.push(`exclude ${relative}`);
  },
};

test('there is no store without an App Group, its container or the native module', () => {
  assert.equal(createShareStore(undefined, native), null);
  assert.equal(createShareStore('group.other', native), null);
  assert.equal(createShareStore('group.test', null), null);
  assert.equal(createShareStore('group.test'), null);
  (globalThis as any).expo = { modules: { MoPilotAppGroup: native } };
  assert.ok(createShareStore('group.test'));
  delete (globalThis as any).expo;
});

test('items, their files and states are read from share/inbox; removal and wipe leave nothing', async () => {
  const store = createShareStore('group.test', native)!;
  assert.deepEqual(await store.items(), []);
  assert.equal(await store.readTargets(), null);
  await store.wipe();
  const folder = join(root, 'share', 'inbox', 'item-one');
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'item.json'), '{"v":1}');
  writeFileSync(join(folder, 'f0'), 'hi');
  mkdirSync(join(root, 'share', 'inbox', 'half'));
  writeFileSync(join(root, 'share', 'inbox', 'stray'), 'x');
  const items = (await store.items()).sort((a, b) => a.folder.localeCompare(b.folder));
  assert.deepEqual(items, [
    { folder: 'half', item: null, state: null },
    { folder: 'item-one', item: '{"v":1}', state: null },
  ]);
  assert.equal(await store.readFile('item-one', 'f0'), 'aGk=');
  await store.writeState('item-one', '{"attempted":true}');
  assert.equal(readFileSync(join(folder, 'state.json'), 'utf8'), '{"attempted":true}');
  await store.remove('item-one');
  await store.remove('half');
  await store.remove('gone');
  await store.writeState('item-one', '{}');
  assert.equal(existsSync(folder), false);
  await store.writeTargets('{"t":1}');
  assert.deepEqual(calls, ['exclude share', 'write share/targets.json']);
  assert.equal(await store.readTargets(), '{"t":1}');
  await store.wipe();
  assert.equal(existsSync(join(root, 'share')), false);
});
