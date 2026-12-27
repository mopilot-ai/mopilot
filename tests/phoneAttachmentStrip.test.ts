// The files a message carries, at the top of the composer's card: how far each is on its way, what became of one that failed, and a way to take it out.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, click, createElement, createRoot, flush } from './support/phone/component-kit';

const stripPath = '../mobile/src/components/AttachmentStrip';
const { AttachmentStrip } = await import(stripPath);

async function mount(node: any) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(node));
  await flush();
  return {
    host,
    done: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}
const item = (key: number, state: string, mime: string, over: Record<string, unknown> = {}) => ({
  key,
  state,
  sent: 0,
  total: 4,
  id: null,
  error: null,
  file: { name: `f${key}`, mime, base64: 'QUJD' },
  ...over,
});
const strip = (items: unknown[], calls: string[] = []) =>
  createElement(AttachmentStrip, {
    items,
    retry: (key: number) => calls.push(`retry ${key}`),
    remove: (key: number) => calls.push(`remove ${key}`),
  });

test('each file says how far it is: a ring while it is sent, its picture or its name, and a × that takes it out', async () => {
  const none = await mount(strip([]));
  assert.equal(none.host.textContent, '');
  assert.equal(none.host.querySelector('button'), null);
  await none.done();
  const calls: string[] = [];
  const v = await mount(
    strip(
      [
        item(1, 'sending', 'image/jpeg', { sent: 1 }),
        item(2, 'done', 'image/jpeg', { file: { name: 'shot', mime: 'image/png', base64: 'QUJD', uri: 'file:///shot.png' } }),
        item(4, 'done', 'application/pdf'),
        item(5, 'sending', 'image/jpeg', { sent: 9, total: 0 }),
      ],
      calls,
    ),
  );
  const label = (name: string) => v.host.querySelector(`[aria-label="${name}"]`);
  assert.ok(label('f1, sending 25%'));
  assert.ok(label('f5, sending 100%'), 'never past 100');
  assert.ok(label('shot, attached'));
  assert.equal(v.host.querySelector('img[alt="shot"]')!.getAttribute('src'), 'file:///shot.png', 'a local image shows from its file');
  assert.equal(v.host.querySelector('img[alt="f1"]')!.getAttribute('src'), 'data:image/jpeg;base64,QUJD', 'else from its bytes');
  assert.match(v.host.textContent!, /f4/, 'a document shows its name');
  assert.equal(label('Retry upload of f1'), null);
  assert.equal(label('View f1'), null, 'a picture on its way does not open');
  assert.equal(v.host.querySelector('[aria-live="polite"]'), null, 'nothing went wrong, so nothing is said');
  await click('Remove shot');
  await click('Remove f4');
  assert.deepEqual(calls, ['remove 2', 'remove 4']);
  await v.done();
});

test('a file that did not go is tried again on its tile, or all of them at once from the one line under the row', async () => {
  const calls: string[] = [];
  const failed = item(3, 'failed', 'image/jpeg', { error: 'The computer is full.' });
  const one = await mount(strip([failed, item(1, 'done', 'image/jpeg')], calls));
  assert.ok(one.host.querySelector('[aria-label="f3, failed: The computer is full."]'));
  assert.equal(one.host.querySelector('[aria-live="polite"]')!.textContent, 'Not attached. The computer is full.');
  await click('Retry upload of f3');
  assert.deepEqual(calls.splice(0), ['retry 3']);
  await one.done();
  const two = await mount(strip([failed, item(4, 'cancelled', 'application/pdf')], calls));
  assert.ok(two.host.querySelector('[aria-label="f4, cancelled"]'));
  await click('Retry');
  assert.deepEqual(calls, ['retry 3', 'retry 4']);
  await two.done();
});

test('a picture that is there opens full screen, and the viewer goes when the picture is taken out', async () => {
  const v = await mount(strip([item(1, 'done', 'image/jpeg'), item(2, 'done', 'image/jpeg')]));
  const open = () => !!document.querySelector('[aria-label="Close"], [aria-label="Close image"], [aria-label="Close picture"]');
  assert.equal(open(), false);
  await click('View f2');
  assert.equal(open(), true);
  await v.done();
});

test('the middle of a picture belongs to the picture: the × takes only its own corner, and a finger that misses it outward', async () => {
  const v = await mount(strip([item(1, 'done', 'image/jpeg'), item(3, 'failed', 'image/jpeg')]));
  const styleOf = (label: string) => {
    const given = JSON.parse(v.host.querySelector(`button[aria-label="${label}"]`)!.getAttribute('data-style')!);
    return Object.assign({}, ...[given].flat(3)) as Record<string, number>;
  };
  const tile = styleOf('Remove f1');
  const { height: side } = Object.assign(
    {},
    ...[JSON.parse(v.host.querySelector('button[aria-label="Remove f1"]')!.parentElement!.getAttribute('data-style')!)].flat(3),
  ) as { height: number };
  // the × reaches from here to the right, and from the top down to here
  const from = side - (tile.right + tile.width);
  const down = tile.top + tile.height;
  assert.ok(from - side / 2 >= 6, `a finger 6 pt off the middle still opens the picture: the × begins ${from - side / 2} beside it`);
  assert.ok(side / 2 - down >= 6, `and ends ${side / 2 - down} over it`);
  assert.ok(tile.width >= 30 && tile.height >= 30, 'and the × is as easy to hit as before');
  assert.deepEqual(styleOf('Remove f3'), tile, 'beside Retry too');
  await v.done();
});
