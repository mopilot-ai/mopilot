// The widget files on disk (mobile/src/platform/widgetStore.ts) and the app's wiring of them (mobile/src/widgets/production.ts): the layout the Swift reads, the gate removed first, writes through the App Group module, and nothing at all in a build without the target.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import './support/phone/register.ts';

const fsKit = new URL('./support/phone/group-fs.ts', import.meta.url).href;
const parts = new URL('./support/phone/entry-widget-parts.ts', import.meta.url).href;
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'expo-file-system') return { url: fsKit, shortCircuit: true };
    const from = context.parentURL?.endsWith('/mobile/src/widgets/production.ts');
    if (from && ['expo-constants', '../platform/crypto', '../push/production'].includes(specifier))
      return { url: parts, shortCircuit: true };
    return next(specifier, context);
  },
});
const { containers, Directory } = await import(fsKit);
const { createWidgetStore } = await import(new URL('../mobile/src/platform/widgetStore.ts', import.meta.url).href);
const { createProductionWidgets } = await import(new URL('../mobile/src/widgets/production.ts', import.meta.url).href);
const { openSealedTitle } = await import(new URL('../mobile/src/push/sealedTitle.ts', import.meta.url).href);
const { computerTitlesSaved } = await import(new URL('../mobile/src/widgets/signals.ts', import.meta.url).href);
const { world } = await import(parts);

const root = mkdtempSync(join(tmpdir(), 'widget-group-'));
after(() => rmSync(root, { recursive: true, force: true }));
containers['group.test'] = new Directory(root);

const calls: string[] = [];
const native = {
  async writeShared(relative: string, text: string) {
    calls.push(`write ${relative}`);
    mkdirSync(dirname(join(root, relative)), { recursive: true });
    writeFileSync(join(root, relative), text);
  },
  async excludeFromBackup(relative: string) {
    calls.push(`exclude ${relative}`);
  },
  async reloadWidgets() {
    calls.push('reload');
  },
};

test('there is no store without an App Group, its container or the native module', () => {
  assert.equal(createWidgetStore(undefined, native), null);
  assert.equal(createWidgetStore('group.other', native), null);
  assert.equal(createWidgetStore('group.test', null), null);
  assert.equal(createWidgetStore('group.test'), null);
  (globalThis as any).expo = { modules: { MoPilotAppGroup: native } };
  assert.ok(createWidgetStore('group.test'));
  delete (globalThis as any).expo;
});

test('files are written under widgets/, listed by folder, and wiped whole', async () => {
  const store = createWidgetStore('group.test', native)!;
  assert.deepEqual(await store.list('computers'), []);
  assert.equal(await store.read('gate.json'), null);
  await store.wipe();
  await store.write('gate.json', 'g');
  await store.write('computers/a.json', 'a');
  writeFileSync(join(root, 'widgets', 'computers', 'a.json.tmp'), 'x');
  mkdirSync(join(root, 'widgets', 'computers', 'folder.json'));
  assert.deepEqual(await store.list('computers'), [{ name: 'computers/a.json', text: 'a' }]);
  assert.equal(await store.read('gate.json'), 'g');
  await store.remove('computers/a.json');
  await store.remove('computers/gone.json');
  assert.deepEqual(await store.list('computers'), []);
  await store.reload();
  assert.deepEqual(calls, ['exclude widgets', 'write widgets/gate.json', 'write widgets/computers/a.json', 'reload']);
  await store.wipe();
  assert.equal(existsSync(join(root, 'widgets')), false);
});

test('a build without the widgets target, or without the App Group, keeps none', () => {
  const runtime = {} as any;
  assert.equal(createProductionWidgets(runtime, undefined, {}), null);
  assert.equal(createProductionWidgets(runtime, undefined, { phoneTargets: { share: true } }), null);
  assert.equal(createProductionWidgets(runtime, undefined, { phoneTargets: { widgets: true }, appGroup: 'group.test' }), null);
  assert.equal(createProductionWidgets(runtime, undefined), null);
  // the shortcuts alone keep the files too: "What needs me" answers from them
  (globalThis as any).expo = { modules: { MoPilotAppGroup: native } };
  assert.ok(createProductionWidgets(runtime, undefined, { phoneTargets: { shortcuts: true }, appGroup: 'group.test' }));
  delete (globalThis as any).expo;
});

test('with the target, the app seals its titles under the computer’s key and follows the phone’s choice', async () => {
  (globalThis as any).expo = { modules: { MoPilotAppGroup: native } };
  const listeners = new Set<() => void>();
  const runtime = {
    snapshot: () => ({ phase: 'online', user: { id: 'u' }, selectedPair: 'pair-1', generation: 1, pairs: [{ pairId: 'pair-1' }] }),
    subscribe: () => () => {},
    onEvent: () => () => {},
    request: async (method: string) => {
      if (method === 'chats.recent') return { chats: [{ id: 'c', state: 'waiting', title: 'Secret plan' }] };
      if (method === 'push.settings.get') return { titlesInPush: true };
      throw new Error('no usage');
    },
  };
  const choice = { titles: true as boolean | null };
  const push = {
    titlesChoice: () => choice.titles,
    subscribe: (fn: () => void) => (listeners.add(fn), () => listeners.delete(fn)),
  };
  world.extra = { phoneTargets: { widgets: true }, appGroup: 'group.test' };
  const widgets = createProductionWidgets(runtime, push)!;
  const stop = widgets.start();
  await widgets.settled();
  await new Promise((resolve) => setTimeout(resolve, 10));
  await widgets.settled();
  const store = createWidgetStore('group.test')!;
  const [file] = await store.list('computers');
  const row = JSON.parse(file.text).needs[0];
  assert.equal(openSealedTitle({ sealed: row.st, ref: row.ref, keys: [world.key], open: world.prim.aeadOpen }), 'Secret plan');
  assert.doesNotMatch(file.text, /Secret/);
  // no key for the computer: the row keeps no title
  world.key = null;
  computerTitlesSaved('pair-1', true);
  await new Promise((resolve) => setTimeout(resolve, 10));
  await widgets.settled();
  assert.doesNotMatch((await store.list('computers'))[0].text, /"st"/);
  stop();
  assert.equal(listeners.size, 0);
  // a build with no push controller: titles stay unknown, so none are kept
  const bare = createProductionWidgets(runtime, undefined)!;
  bare.start()();
  await bare.settled();
  assert.equal(JSON.parse((await store.read('gate.json'))!).titles, false);
  delete (globalThis as any).expo;
});
