// The row above a chat's first message: a quiet centred line, always as tall, that loads, says it loads, or says that it did not and offers it again; empty at the chat's start.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot } from './support/phone/component-kit';

const rowPath = '../mobile/src/components/EarlierRow';
const { EarlierRow } = await import(rowPath);
const styleOf = (el: Element | null | undefined) => JSON.parse(el?.getAttribute('data-style') ?? '{}');

async function mount(props: Record<string, unknown>) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () =>
    root.render(createElement(EarlierRow, { more: true, omitted: false, busy: false, error: null, load: () => {}, ...props })),
  );
  return {
    host,
    done: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

test('Load earlier messages is a quiet centred line, 44 pt tall, with no box of its own', async () => {
  let loads = 0;
  const v = await mount({ load: () => loads++ });
  const button = v.host.querySelector('button[aria-label="Load earlier messages"]') as HTMLButtonElement;
  const row = styleOf(button);
  assert.equal(row.minHeight, 44);
  assert.equal(row.backgroundColor, undefined, 'no filled button');
  const text = [...v.host.querySelectorAll('span')].find((n) => n.textContent === 'Load earlier messages');
  assert.equal(styleOf(text).textAlign, 'center');
  await act(async () => button.click());
  assert.equal(loads, 1);
  await v.done();
});

test('while a page loads the row says so, is disabled and reads busy, whatever failed before', async () => {
  const v = await mount({ busy: true, error: 'Could not load.' });
  const button = v.host.querySelector('button[aria-label="Loading earlier messages"]') as HTMLButtonElement;
  assert.equal(button.disabled, true);
  assert.equal(button.getAttribute('aria-busy'), 'true');
  assert.equal(v.host.textContent, 'Loading earlier messages');
  await v.done();
});

test('a page that did not come is offered again in the same line, at the same height', async () => {
  let loads = 0;
  const v = await mount({ error: 'Request timed out', load: () => loads++ });
  const button = v.host.querySelector('button') as HTMLButtonElement;
  assert.equal(button.getAttribute('aria-label'), 'Couldn’t load earlier messages. Retry');
  assert.equal(v.host.textContent, 'Couldn’t load earlier messages  Retry');
  assert.equal(styleOf(button).minHeight, 44);
  await act(async () => button.click());
  assert.equal(loads, 1);
  await v.done();
});

test('at the start of the chat the row is empty and keeps its height; what only the computer keeps is said', async () => {
  const start = await mount({ more: false });
  assert.equal(start.host.querySelector('button'), null);
  assert.equal(start.host.textContent, '');
  assert.equal(styleOf(start.host.querySelector('[data-style]')).minHeight, 44);
  await start.done();
  const kept = await mount({ more: false, omitted: true });
  assert.match(kept.host.textContent!, /Earlier messages are only in MoPilot on your computer\./);
  await kept.done();
});
