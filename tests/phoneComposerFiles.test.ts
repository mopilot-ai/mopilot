// Files on their way into a message (usePicking and the composer's lines about it): one picker at a time, what is being got ready, why something was left out, a way to stop, and nothing added to a page that is gone.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, click, flush } from './support/phone/component-kit';
import { mountComposer, unmountComposers } from './support/phone/composer-kit';
import { fakeMedia } from './support/phone/m3';
import { deferred } from './support/async-scenarios';

const pickingPath = '../mobile/src/remote/usePicking';
const deniedPath = '../mobile/src/platform/accessDenied';
const { hint } = await import(pickingPath);
const { AccessDenied } = await import(deniedPath);
afterEach(unmountComposers);

type Mounted = Awaited<ReturnType<typeof mountComposer>>;
/** Opens the menu and taps one of its rows. */
const pick = async (row: string) => {
  await click('Add to session');
  await click(row);
};
const names = (v: Mounted) => v.added.map((file) => file.name);
const clip = (name: string) => ({ name, mime: 'video/mp4', base64: 'QUJD' });
const still = (name: string) => ({ name, mime: 'image/png', base64: 'QUJD', uri: `file:///${name}` });

test('Photos asks the system picker for as many items as the message has room for, and adds them in the order chosen', async () => {
  const m = fakeMedia({ library: [still('a.png'), clip('b.mp4'), still('c.png')] });
  const v = await mountComposer({ media: m.media, held: 3 });
  await pick('Photos');
  assert.deepEqual(m.rooms, [7], 'ten files a message, three already in it');
  assert.deepEqual(names(v), ['a.png', 'b.mp4', 'c.png']);
  assert.equal(v.host.querySelector('[role="menuitem"]'), null, 'the menu leaves as a row is tapped');
  assert.doesNotMatch(v.text(), /Getting your selection/);
});

test('Camera and Files add what they give; a cancel adds nothing and says nothing', async () => {
  const some = fakeMedia({ files: [{ name: 'a.pdf', mime: 'application/pdf', base64: 'QQ==' }] });
  const v = await mountComposer({ media: some.media });
  await pick('Camera');
  await pick('Files');
  assert.deepEqual(names(v), ['photo.jpg', 'a.pdf']);
  await v.done();
  const none = await mountComposer({ media: fakeMedia({ library: null, camera: null, files: [] }).media });
  for (const row of ['Photos', 'Camera', 'Files']) await pick(row);
  assert.deepEqual(names(none), []);
  assert.equal(none.text().includes('Files'), false, 'no menu and no line is left');
});

test('what the message has no room for, and what cannot be read, is left out and said', async () => {
  const cases: [string, any, number, string[], RegExp][] = [
    [
      'more than there is room for',
      [still('a.png'), still('b.png'), still('c.png')],
      8,
      ['a.png', 'b.png'],
      /^Up to ten files per message; the rest were left out\.$/,
    ],
    [
      'one that cannot be read, by its reason',
      { picked: [still('a.png')], refused: ['That photo could not be read.'] },
      0,
      ['a.png'],
      /^That photo could not be read\.$/,
    ],
    ['several, by their number', { picked: [], refused: ['one', 'two'] }, 0, [], /^2 files could not be added\.$/],
    [
      'both',
      { picked: [still('a.png'), still('b.png')], refused: ['That photo could not be read.'] },
      9,
      ['a.png'],
      /the rest were left out\. That photo could not be read\.$/,
    ],
  ];
  for (const [name, library, held, added, said] of cases) {
    const v = await mountComposer({ media: fakeMedia({ library }).media, held });
    await pick('Photos');
    assert.deepEqual(names(v), added, name);
    assert.match(v.host.querySelector('[aria-live="polite"]')?.textContent ?? '', said, name);
    await click('Dismiss');
    assert.equal(v.host.querySelector('[aria-live="polite"]'), null, `${name}: the line can be put away`);
    await v.done();
  }
});

test('one picker at a time: a second tap, on the same row or another, waits for nobody and opens nothing', async () => {
  const gate = deferred<any>();
  const calls: string[] = [];
  const m = fakeMedia();
  m.media.library = () => (calls.push('library'), gate.promise);
  m.media.camera = async () => (calls.push('camera'), null);
  const v = await mountComposer({ media: m.media });
  await pick('Photos');
  assert.match(v.text(), /Getting your selection…/, 'said from the tap on: true while the picker is open and while the choice is read');
  await pick('Photos');
  await pick('Camera');
  assert.deepEqual(calls, ['library']);
  await act(async () => gate.resolve({ picked: [still('a.png')], refused: [] }));
  await flush();
  assert.deepEqual(names(v), ['a.png']);
  await pick('Camera');
  assert.deepEqual(calls, ['library', 'camera'], 'free again');
});

test('a picker that fails says why, and the next try starts clean', async () => {
  const m = fakeMedia({ cameraError: 'The camera is not available.' });
  const v = await mountComposer({ media: m.media });
  await pick('Camera');
  assert.match(v.text(), /The camera is not available\./);
  assert.equal(v.button('Open Settings'), null, 'nothing to change in Settings');
  await pick('Photos');
  assert.doesNotMatch(v.text(), /not available/);
  assert.deepEqual(names(v), ['photo.jpg']);
});

test('a refused camera leads to the app’s page in Settings', async () => {
  const m = fakeMedia();
  m.media.camera = async () => {
    throw new AccessDenied('camera', 'Allow camera access in Settings to take a photo.');
  };
  const v = await mountComposer({ media: m.media });
  await pick('Camera');
  assert.match(v.text(), /Allow camera access in Settings to take a photo\./);
  (globalThis as any).__phoneOpenedSettings = false;
  await click('Open Settings');
  assert.equal((globalThis as any).__phoneOpenedSettings, true);
});

test('while a video is made smaller the line says which one and how far, and Cancel stops it and keeps what was ready', async () => {
  const late = deferred<any>();
  let hooks: any = null;
  const m = fakeMedia();
  m.media.library = ((_room: number, given: any) => ((hooks = given), late.promise)) as any;
  const v = await mountComposer({ media: m.media });
  await pick('Photos');
  assert.equal(v.button('Cancel'), null, 'nothing to cancel before a video is being made smaller');
  const step = (prep: object) => act(async () => hooks.progress(prep));
  await step({ index: 2, count: 3, fraction: 0.43 });
  assert.match(v.text(), /Making video 2 of 3 smaller… 43%/);
  const line = v.host.querySelector('[aria-label="Making video 2 of 3 smaller…"]')!;
  assert.equal(line.getAttribute('aria-live'), 'polite', 'a screen reader hears what is done, and has the percent as its value');
  await step({ index: 1, count: 1, fraction: 0.1 });
  assert.match(v.text(), /Making the video smaller… 10%/);
  await step({ index: 1, count: 1, fraction: 0.2, retry: true });
  assert.match(v.text(), /Trying a smaller size for the video… 20%/);
  await step({ index: 2, count: 3, fraction: 0.5, retry: true });
  assert.match(v.text(), /Trying a smaller size for video 2 of 3… 50%/);
  await click('Cancel');
  assert.equal(hooks.signal.aborted, true);
  await act(async () => late.resolve({ picked: [clip('ready.mp4')], refused: ['not told'], cancelled: true }));
  await flush();
  assert.deepEqual(names(v), ['ready.mp4']);
  assert.doesNotMatch(v.text(), /Making|not told|Getting/);
});

test('a page that is gone stops the video and is given nothing', async () => {
  const late = deferred<any>();
  let hooks: any = null;
  const m = fakeMedia();
  m.media.library = ((_room: number, given: any) => ((hooks = given), late.promise)) as any;
  const v = await mountComposer({ media: m.media });
  await pick('Photos');
  assert.equal(hooks.signal.aborted, false);
  await v.done();
  assert.equal(hooks.signal.aborted, true, 'the export is told to stop');
  await act(async () => late.resolve({ picked: [still('a.png')], refused: [] }));
  await flush();
  assert.deepEqual(names(v), []);
});

test('"long videos take a while" is said only once a pick with a video in it has been read for long, and gives way to real progress', async () => {
  const late = deferred<any>();
  let hooks: any = null;
  const m = fakeMedia();
  m.media.library = ((_room: number, given: any) => ((hooks = given), late.promise)) as any;
  const before = hint.after;
  hint.after = 20;
  const wait = () => act(async () => new Promise<void>((resolve) => setTimeout(resolve, 60)));
  try {
    const v = await mountComposer({ media: m.media });
    await pick('Photos');
    await wait();
    assert.doesNotMatch(v.text(), /long videos/, 'the person is still in the picker');
    await act(async () => hooks.handed({ videos: 0 }));
    await wait();
    assert.doesNotMatch(v.text(), /long videos/, 'photos only');
    await act(async () => hooks.handed({ videos: 2 }));
    assert.doesNotMatch(v.text(), /long videos/, 'not at once');
    await wait();
    assert.match(v.text(), /Getting your selection… long videos take a while\./);
    await act(async () => hooks.progress({ index: 1, count: 2, fraction: 0.1 }));
    assert.doesNotMatch(v.text(), /long videos/);
    await act(async () => late.resolve({ picked: [], refused: [] }));
    await flush();
    assert.doesNotMatch(v.text(), /Getting your selection/);
  } finally {
    hint.after = before;
  }
});
