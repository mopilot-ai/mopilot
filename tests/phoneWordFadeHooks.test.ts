// The fade of a streamed reply as the Markdown draws it (#6332): steps that say the same are one list, words fade and then stop, a block is compared by its slice unless a definition can reach it, and the keys of rows without an identity are made once.
import assert from 'node:assert/strict';
import { afterEach, mock, test } from 'node:test';
import { act, createElement, createRoot } from './support/phone/component-kit';

const markdownPath = '../mobile/src/components/Markdown';
const threadPath = '../mobile/src/presentation/thread';
const { Markdown } = await import(markdownPath);
const { keyedRows } = await import(threadPath);

afterEach(() => {
  mock.timers.reset();
  document.body.replaceChildren();
});

async function mount(node: unknown) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(node as never));
  return { host, root, render: (next: unknown) => act(async () => root.render(next as never)) };
}
const faded = (host: HTMLElement) => [...host.querySelectorAll('span')].filter((n) => /rgba\(/.test(n.getAttribute('data-style') ?? ''));

test('A: words fade from the step that revealed them, and are opaque again once the last has faded, with no render loop of the reply’s own', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 5_000_000 });
  const steps = [{ at: 0, time: Date.now() }];
  const v = await mount(createElement(Markdown, { text: 'Hello there world.', fade: true, steps }));
  assert.ok(faded(v.host).length > 0, 'the words of a fresh step are mid-fade');
  await act(async () => mock.timers.tick(1000));
  assert.equal(faded(v.host).length, 0, 'every word is opaque after the fade');
  assert.match(v.host.textContent!, /Hello there world\./);
});

test('A: steps whose fade is already over start nothing, and a list that says the same as the one held is not a new step', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 6_000_000 });
  const old = [{ at: 0, time: Date.now() - 10_000 }];
  const v = await mount(createElement(Markdown, { text: 'Already shown.', fade: true, steps: old }));
  assert.equal(faded(v.host).length, 0, 'a step older than its fade is opaque at once');
  // the same step in a new array: still the one fade, and still opaque (no state change loop)
  await v.render(createElement(Markdown, { text: 'Already shown.', fade: true, steps: [{ ...old[0] }] }));
  assert.equal(faded(v.host).length, 0);
  // a longer list is a new step: its words fade again, from the new step
  const fresh = [...old, { at: 8, time: Date.now() }];
  await v.render(createElement(Markdown, { text: 'Already shown. More words.', fade: true, steps: fresh }));
  assert.ok(faded(v.host).length > 0, 'the new step fades after the old list had finished');
  await act(async () => mock.timers.tick(1000));
  assert.equal(faded(v.host).length, 0);
});

test('A: blocks are compared by their slice, and by all they hold only where a definition or footnote (also in a quote) can reach them', async () => {
  const real = JSON.stringify;
  const nodesSerialised = (text: string) => {
    let calls = 0;
    JSON.stringify = ((...args: Parameters<typeof JSON.stringify>) => {
      const out = real(...args);
      if (typeof out === 'string' && out.includes('"position"')) calls += 1;
      return out;
    }) as typeof JSON.stringify;
    try {
      return mount(createElement(Markdown, { text })).then((v) => {
        v.root.unmount();
        return calls;
      });
    } finally {
      // restored after the mount below
    }
  };
  try {
    assert.equal(await nodesSerialised('Same block.\n\nSecond.'), 0, 'plain text: no node is serialised');
    assert.ok((await nodesSerialised('[foo]\n\n> [foo]: /url')) > 0, 'a definition inside a quote');
    assert.ok((await nodesSerialised('A note[^1].\n\n[^1]: text')) > 0, 'a footnote');
  } finally {
    JSON.stringify = real;
  }
  const w = await mount(createElement(Markdown, { text: 'Same block.\n\nSecond.' }));
  await w.render(createElement(Markdown, { text: 'Same block.\n\nSecond. More.' }));
  assert.match(w.host.textContent!, /Second\. More\./, 'a block that grew is drawn again');
});

test('A: the key of a row without an identity is made once per row object and occurrence, and repeated messages still get their own', () => {
  const a = { role: 'user', text: 'Same' };
  const b = { role: 'user', text: 'Same' };
  const rows = [a, b, { role: 'assistant', text: 'Reply' }];
  const first = keyedRows(rows).map((r: { key: string }) => r.key);
  assert.equal(new Set(first).size, 3, 'a repeated message keeps its own key');
  const real = JSON.stringify;
  let calls = 0;
  JSON.stringify = ((...args: Parameters<typeof JSON.stringify>) => ((calls += 1), real(...args))) as typeof JSON.stringify;
  try {
    const again = keyedRows(rows).map((r: { key: string }) => r.key);
    assert.deepEqual(again, first, 'the same rows give the same keys');
    assert.equal(calls, 0, 'nothing is serialised again for rows already keyed');
  } finally {
    JSON.stringify = real;
  }
  assert.deepEqual(
    keyedRows([{ role: 'liveUser', text: 'Same' }]).map((r: { key: string }) => r.key),
    keyedRows([{ role: 'user', text: 'Same' }]).map((r: { key: string }) => r.key),
    'a live message and its record are one key',
  );
});
