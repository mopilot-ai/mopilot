// The rebuilt composer's attachment strip (plan R6): tiles that are ready, uploading, failed, cancelled or too large, through today's AttachmentStrip props.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from './support/phone/component-kit';

const stripPath = '../mobile/src/components/AttachmentStrip';
const tilesPath = '../mobile/src/ui/composer/Attachments';
const schemaPath = '../shared/remote/schema.mjs';
const phone = mockPhoneUi();
const { AttachmentStrip } = await import(stripPath);
const { attachmentTiles, tileWords } = await import(tilesPath);
const { MAX_FILE_BYTES } = await import(schemaPath);
import { mount, named, tap, item } from './support/phone/composerV2Kit';
import { mockPhoneUi } from './support/phone/phoneUiMock';

phone.set('v2');
after(() => phone.set('classic'));

test('each attachment is a tile with its state: ready, uploading with its percent, failed with its reason, cancelled', () => {
  const tiles = attachmentTiles([
    item({ key: 1 }, { uri: 'file:///a.jpg' }),
    item({ key: 2, state: 'sending', sent: 1, total: 4 }),
    item({ key: 3, state: 'failed', error: 'The Mac said no.' }, { name: 'b.pdf', mime: 'application/pdf' }),
    item({ key: 4, state: 'cancelled' }),
    item({ key: 5, state: 'sending', sent: 9, total: 3 }),
    item({ key: 6, state: 'sending', sent: 0, total: 0 }),
  ]);
  assert.deepEqual(
    tiles.map((t: any) => [t.id, t.kind, t.state, t.percent, t.uri]),
    [
      ['1', 'image', 'ready', 100, 'file:///a.jpg'],
      ['2', 'image', 'uploading', 25, 'data:image/jpeg;base64,QUJD'],
      ['3', 'file', 'failed', 100, undefined],
      ['4', 'image', 'failed', 100, 'data:image/jpeg;base64,QUJD'],
      ['5', 'image', 'uploading', 100, 'data:image/jpeg;base64,QUJD'],
      ['6', 'image', 'uploading', 0, 'data:image/jpeg;base64,QUJD'],
    ],
  );
  assert.deepEqual(tiles.map(tileWords), [
    'photo.jpg, attached',
    'photo.jpg, sending 25%',
    'b.pdf, failed: The Mac said no.',
    'photo.jpg, cancelled',
    'photo.jpg, sending 100%',
    'photo.jpg, sending 0%',
  ]);
});

test('a picture over the Mac’s limit says it is too large and can only be removed; a big file keeps the Mac’s own words', async () => {
  const big = 'A'.repeat(Math.ceil((MAX_FILE_BYTES * 4) / 3) + 8);
  const tiles = attachmentTiles([
    item({ key: 1, state: 'failed', error: 'That file is larger than 20 MB.' }, { base64: big }),
    item({ key: 2, state: 'failed', error: 'That file is larger than 20 MB.' }, { base64: big, name: 'huge.zip', mime: 'application/zip' }),
    item({ key: 3, state: 'failed', error: 'x' }, { base64: 'QUJD' }),
    item({ key: 4, state: 'sending' }, { base64: big }),
  ]);
  assert.deepEqual(
    tiles.map((t: any) => t.tooLarge),
    [true, false, false, false],
    'only a failed picture over the limit; its upload has not failed yet while it sends',
  );
  assert.equal(tileWords(tiles[0]), 'photo.jpg, That picture is too large.');
  const taps: string[] = [];
  const v = await mount(
    createElement(AttachmentStrip, {
      items: [
        item({ key: 1, state: 'failed', error: 'That file is larger than 20 MB.' }, { base64: big }),
        item({ key: 2, state: 'failed', error: 'x' }, { name: 'b.jpg' }),
      ],
      retry: (k: number) => taps.push(`retry ${k}`),
      remove: (k: number) => taps.push(`remove ${k}`),
    }),
  );
  assert.match(v.host.textContent!, /That picture is too large\./);
  assert.equal(named(v.host, 'Try photo.jpg again'), null, 'trying again cannot help');
  assert.ok(named(v.host, 'Try b.jpg again'));
  await tap(named(v.host, 'Remove photo.jpg'));
  await tap(named(v.host, 'Try b.jpg again'));
  assert.deepEqual(taps, ['remove 1', 'retry 2']);
});

test('the strip draws thumbnails and file tiles, Remove on each, Retry on a failed one, and a picture opens full screen', async () => {
  const taps: string[] = [];
  const items = [
    item({ key: 1 }, { uri: 'file:///a.jpg' }),
    item({ key: 2, state: 'sending', sent: 1, total: 2 }, { name: 'c.jpg' }),
    item({ key: 3 }, { name: 'notes.pdf', mime: 'application/pdf' }),
    item({ key: 4, state: 'cancelled' }, { name: 'd.jpg' }),
  ];
  const el = (list: any[]) =>
    createElement(AttachmentStrip, {
      items: list,
      retry: (k: number) => taps.push(`retry ${k}`),
      remove: (k: number) => taps.push(`remove ${k}`),
    });
  const v = await mount(el(items));
  assert.ok(v.host.querySelector('[aria-label="photo.jpg, attached"]'));
  assert.ok(v.host.querySelector('[aria-label="c.jpg, sending 50%"]'));
  assert.match(v.host.textContent!, /50%/);
  assert.match(v.host.textContent!, /notes\.pdf/);
  assert.ok(v.host.querySelector('img[src="file:///a.jpg"]'));
  assert.equal(named(v.host, 'View c.jpg'), null, 'not while it uploads');
  assert.equal(named(v.host, 'View notes.pdf'), null, 'a file is not opened as a picture');
  await tap(named(v.host, 'Remove notes.pdf'));
  await tap(named(v.host, 'Try d.jpg again'));
  assert.deepEqual(taps, ['remove 3', 'retry 4']);
  await tap(named(v.host, 'View photo.jpg'));
  assert.ok(document.querySelector('[role="dialog"] img[src="file:///a.jpg"]'), 'the picture is shown full screen');
  await tap(named(document.body, 'Close image'));
  assert.equal(document.querySelector('[role="dialog"]'), null);
  // a swipe moves through the pictures that are ready, from the one opened
  await v.render(el([...items, item({ key: 5 }, { name: 'e.jpg', uri: 'file:///e.jpg' })]));
  await tap(named(v.host, 'View photo.jpg'));
  assert.match(document.body.textContent!, /1 \/ 4/, 'every picked picture is a page, one still uploading too');
  const pager = (globalThis as any).__scrollViews['image-pager'];
  await act(async () => pager.onMomentumScrollEnd({ nativeEvent: { contentOffset: { x: 390 } } }));
  assert.match(document.body.textContent!, /2 \/ 4/);
  await tap(named(document.body, 'Close image'));
  await v.render(el(items));
  await tap(named(v.host, 'View photo.jpg'));
  await tap(named(document.body, 'Close image'));
  // a picture removed while it is open closes with its tile
  await tap(named(v.host, 'View photo.jpg'));
  await v.render(el(items.slice(1)));
  assert.equal(document.querySelector('[role="dialog"]'), null);
  const none = await mount(el([]));
  assert.equal(none.host.textContent, '');
});

test('classic mode keeps today’s strip', async () => {
  phone.set('classic');
  try {
    const v = await mount(createElement(AttachmentStrip, { items: [item()], retry: () => {}, remove: () => {} }));
    assert.ok(named(v.host, 'Remove photo.jpg'));
    assert.equal(named(v.host, 'Try photo.jpg again'), null);
  } finally {
    phone.set('v2');
  }
});

/** The voice note on a Mac that transcribes; `over` changes what it answers. */
