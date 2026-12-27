// A reply's blocks as the phone draws them: code with its Copy button, a table without a box, lists and tasks, headings close to what they head, and the fade where more follows to the right.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot } from './support/phone/component-kit';

const markdownPath = '../mobile/src/components/Markdown';
const codePath = '../mobile/src/useCopied';
const { Markdown } = await import(markdownPath);
const { COPIED_MS } = await import(codePath);
const g = globalThis as any;
const button = (label: string) => document.querySelector<HTMLElement>(`button[aria-label="${label}"]`);

async function draw(text: string, props: Record<string, unknown> = { reply: true }) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(createElement(Markdown, { text, ...props })));
  return {
    host,
    done: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}
const style = (el: Element | null | undefined) => JSON.parse(el?.getAttribute('data-style') ?? '{}');
const words = (host: HTMLElement, text: string) => [...host.querySelectorAll('span')].filter((n) => n.textContent === text).at(-1);
const fades = (host: HTMLElement) => host.querySelectorAll('[testid="side-fade"]').length;

test('a reply is set in the system face at 17 on 24; inline code is the system’s mono face, two points smaller, with no box and no line height of its own', async () => {
  const v = await draw('Run `npm test` in **the `mobile` folder**.');
  const body = style([...v.host.querySelectorAll('span')].find((n) => n.textContent!.startsWith('Run')));
  assert.deepEqual([body.fontSize, body.lineHeight, body.fontFamily], [17, 24, undefined]);
  assert.deepEqual(style(words(v.host, 'npm test')), { fontFamily: 'ui-monospace', fontSize: 15, fontWeight: '500' });
  assert.equal(style(words(v.host, 'mobile')).fontWeight, '600', 'code inside bold words is as heavy as they are');
  await v.done();
});

test('Copy puts the code on the clipboard, says so for a moment, and is Copy again', async () => {
  const code = 'npm ci\nnpm test';
  const v = await draw('```sh\n' + code + '\n```');
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    await act(async () => button('Copy code')!.click());
    assert.equal(g.__clipboard, code);
    assert.ok(button('Copied'), 'the button says it copied');
    // copied again just before the first notice ends: the notice starts over
    await act(async () => mock.timers.tick(COPIED_MS - 1));
    await act(async () => button('Copied')!.click());
    await act(async () => mock.timers.tick(COPIED_MS - 1));
    assert.ok(button('Copied'));
    await act(async () => mock.timers.tick(1));
    assert.ok(button('Copy code'));
  } finally {
    mock.timers.reset();
    await v.done();
  }
});

test('a clipboard that refuses says nothing was copied', async () => {
  const v = await draw('```\nnpm test\n```');
  g.__clipboardFails = true;
  try {
    await act(async () => button('Copy code')!.click());
    assert.ok(button('Copy code'));
    assert.equal(button('Copied'), null);
  } finally {
    g.__clipboardFails = false;
    await v.done();
  }
});

test('a long press on code is the reply’s own menu for it', async () => {
  const asked: unknown[] = [];
  const v = await draw('```\nx = 1\n```', { reply: true, onBlock: (kind: string, text: string) => asked.push([kind, text]) });
  const press = [...v.host.querySelectorAll('button')].find((b: any) => b.__press?.onLongPress) as any;
  await act(async () => press.__press.onLongPress());
  assert.deepEqual(asked, [['code', 'x = 1']]);
  await v.done();
});

test('the right edge fades only while more follows it', async () => {
  const v = await draw('```\n' + 'long '.repeat(80) + '\n```');
  const at = (x: number) => ({ nativeEvent: { contentOffset: { x } } });
  const scroll = g.__scrollEvents;
  assert.equal(fades(v.host), 0, 'nothing is known yet');
  await act(async () => {
    scroll.onLayout({ nativeEvent: { layout: { width: 300 } } });
    scroll.onContentSizeChange(300);
  });
  assert.equal(fades(v.host), 0, 'it fits');
  await act(async () => scroll.onContentSizeChange(900));
  assert.equal(fades(v.host), 1);
  await act(async () => scroll.onScroll(at(599.5)));
  assert.equal(fades(v.host), 0, 'at its end');
  await act(async () => scroll.onScroll(at(200)));
  assert.equal(fades(v.host), 1);
  await v.done();
});

test('a table has a hairline under every row but the last, no box and no fill, and its columns grow to the page', async () => {
  const v = await draw('| Cart | After |\n|---|---:|\n| 3 items | $42.00 |\n| 5 items | $88.20 |');
  const grid = v.host.querySelector('[role="grid"]')!;
  assert.equal(grid.getAttribute('data-style'), null, 'nothing is drawn around it');
  const rows = [...grid.children].map(style);
  assert.ok(rows[0].borderBottomWidth > 0 && rows[1].borderBottomWidth > 0);
  assert.equal(rows[2].borderBottomWidth, 0);
  assert.ok(rows.every((row) => row.backgroundColor === undefined));
  const [first, last] = [...grid.children[1].children].map(style);
  assert.deepEqual([first.fontSize, first.lineHeight], [15, 20]);
  assert.equal(first.flexGrow, first.width, 'each takes its share of what is left');
  assert.ok(first.paddingRight > 0);
  assert.equal(last.paddingRight, 0, 'the last column ends at the page’s edge');
  await v.done();
});

test('a list’s marks stand in a column of their own, a longer number in a wider one, a task’s box in place of its brackets', async () => {
  const v = await draw('9. nine\n10. ten\n\n- [x] done\n- [ ] open\n- plain');
  const width = (mark: string) => style(words(v.host, mark)).width;
  assert.ok(width('•') < width('9.') && width('9.') < width('10.'));
  assert.match(v.host.textContent!, /☑\uFE0Edone☐open•plain/);
  assert.ok(!v.host.textContent!.includes('['));
  await v.done();
});

test('a block under a heading stands closer to it, in a reply and in a card', async () => {
  for (const reply of [true, false]) {
    const v = await draw('Before\n\n## Title\n\nUnder it\n\nAfter', { reply });
    const blocks = [...v.host.firstElementChild!.children].map(style);
    assert.deepEqual(
      blocks.map((b) => (b.marginTop ?? 0) < 0),
      [false, false, true, false],
      `reply ${reply}`,
    );
    await v.done();
  }
});

test('a rule and a quote are quiet lines', async () => {
  const v = await draw('> said\n\n---');
  const [quote] = [...v.host.firstElementChild!.children].map((el) => style(el.firstElementChild));
  const rule = [...v.host.querySelectorAll('[data-style]')].map(style).find((s) => s.borderTopWidth)!;
  assert.ok(quote.borderLeftWidth > 0 && quote.paddingLeft > 0);
  assert.ok(rule.borderTopWidth > 0 && rule.borderTopWidth < 1);
  await v.done();
});
