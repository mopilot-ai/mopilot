// The MoMo state dot tells a waiting state by shape, and the file view numbers its lines and scrolls sideways.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, click, createElement, createRoot, flush } from './support/phone/component-kit';
import { scripted } from './support/phone/m3';
const partsPath = '../mobile/src/screens/momoPhone/parts';
const reviewPath = '../mobile/src/screens/Review';
const { StateDot } = await import(partsPath);
const { Review } = await import(reviewPath);

async function render(node: any) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(node));
  await flush();
  return host;
}

const look = (el: Element | null) => JSON.parse(el?.getAttribute('data-style') ?? '{}');

test('a waiting dot is a ring and the others are filled, so no state rests on hue alone', async () => {
  const seen: Record<string, any> = {};
  for (const dot of ['green', 'amber', 'red', 'grey'] as const) {
    const host = await render(createElement(StateDot, { dot }));
    seen[dot] = look(host.firstElementChild);
  }
  assert.equal(seen.amber.borderWidth, 1.5);
  assert.equal(seen.amber.backgroundColor, undefined);
  for (const dot of ['green', 'red', 'grey']) assert.ok(seen[dot].backgroundColor && !seen[dot].borderWidth, `${dot} is filled`);
  assert.equal(new Set(Object.values(seen).map((s: any) => s.backgroundColor ?? s.borderColor)).size, 4);
});

test('the diff header opens the file, which shows numbered lines; a new file has no word beside its counts', async () => {
  const { runtime } = scripted((m) => {
    if (m === 'diff.list') return { files: [{ path: 'src/a.ts', status: 'added', binary: false, added: 2, removed: 0 }] };
    if (m === 'diff.get') return { binary: false, rows: [{ k: 'add', t: 'one' }], next: null, total: 1 };
    if (m === 'file.read') return { text: 'one\ntwo\n', size: 8, offset: 0, bytes: 8, truncated: false };
    return undefined;
  });
  const host = await render(createElement(Review, { runtime, chatId: 'c', back: () => undefined }));
  assert.match(host.textContent!, /All changes.*This turn.*Branch/);
  assert.match(host.textContent!, /\+2/);
  assert.doesNotMatch(host.textContent!, /added/);
  await click('View diff');
  await click('Open file');
  await flush();
  assert.match(host.textContent!, /1\n2/);
  assert.match(host.textContent!, /one\ntwo/);
});
