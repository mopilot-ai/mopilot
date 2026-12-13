// The rebuilt reply renderer's own additions (R7): native runs, the link menu, the reply menu on blocks, deferred highlighting, the app's wiring and code colours that read in both themes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot, flush } from './support/phone/component-kit';
import { draw, links, RENDER_STRINGS, style, theme } from './support/phone/markdown-kit';

const base = '../mobile/src/ui/render/';
const { groupRuns, plainProse } = await import(`${base}runs`);
const { Diff } = await import(`${base}Diff`);
const { parseGrowingMobileMarkdownTree } = await import(String('../mobile/vendor/orca/render/markdown/growing-tree'));
const { parseMobileMarkdownTree } = await import(String('../mobile/vendor/orca/render/markdown/tree'));
const { findProseUrlEnd, splitAtProseUrlTerminators } = await import(String('../mobile/vendor/orca/render/markdown/prose-url-boundary'));
const { themes } = await import(String('../mobile/src/theme'));
const { MarkdownV2 } = await import(String('../mobile/src/components/MarkdownV2'));
const { Markdown: ClassicOrV2 } = await import(String('../mobile/src/components/Markdown'));
const { ChatLinkContext } = await import(String('../mobile/src/chatLinks'));
const { bindChatFlag } = await import(String('../mobile/src/ui/chatFlag'));
const { closeActionMenu, shownActionMenu } = await import(String('../mobile/src/components/ActionMenu'));
const g = globalThis as any;

const root = (source: string) => parseMobileMarkdownTree(source, false).children;
const press = (el: Element) => (el as any).__press;
const holders = (host: HTMLElement) => [...host.querySelectorAll('button')].filter((b: any) => b.__press?.onLongPress);

test('runs group the blocks that fit; formulas, footnote numbers and task boxes keep their React views', () => {
  const blocks = root('One\n\nTwo\n\n$x$ here\n\n- [x] done\n\nNote[^1]\n\n```\ncode\n```\n\nThree\n\n[^1]: n');
  const groups = groupRuns(blocks, (node: { type: string }) => node.type !== 'code');
  assert.deepEqual(
    groups.map((group: any) => (group.run ? `run:${group.at}:${group.run.length}` : `alone:${group.at}:${group.block.type}`)),
    ['run:0:2', 'alone:2:paragraph', 'alone:3:list', 'alone:4:paragraph', 'alone:5:code', 'run:6:2'],
  );
  assert.equal(plainProse({ type: 'paragraph', children: [{ type: 'inlineMath' }] }), false);
  assert.equal(plainProse({ type: 'paragraph', children: [{ type: 'text' }] }), true);
});

test('a reply’s own menu: prose is not selectable whole, the first block carries VoiceOver actions, code and tables answer a long press', async () => {
  const blocks: string[] = [];
  const a11y = { accessibilityActions: [{ name: 'copy', label: 'Copy' }], onAccessibilityAction: () => undefined };
  const { host } = await draw('First\n\nSecond\n\n```js\nconst a = 1\n```\n\n| a |\n|---|\n| 1 |', {
    selectable: false,
    a11y,
    onBlock: (kind: string, node: { type: string }) => blocks.push(`${kind}:${node.type}`),
  });
  const carriers = [...host.querySelectorAll('span')].filter((el: any) => el.__onAccessibilityAction);
  assert.deepEqual(
    carriers.map((el) => el.textContent),
    ['First'],
  );
  for (const holder of holders(host)) await act(async () => press(holder).onLongPress());
  // the code block answers on its header and on its code
  assert.deepEqual(blocks.sort(), ['code:code', 'code:code', 'table:table']);
});

test('with a link menu a held link opens it, and a link that cannot be opened is still a link to copy', async () => {
  const held: string[] = [];
  const { host, calls } = await draw('[web](https://a.example) and [file](src/a.ts)', {
    actions: { openLink: () => undefined, linkMenu: (url: string) => held.push(url) },
  });
  assert.equal(links(host).length, 2);
  for (const link of links(host)) await act(async () => (link as any).__longPress?.());
  assert.deepEqual(held, ['https://a.example', 'src/a.ts']);
  assert.deepEqual(calls.links, []);
});

test('a code fence still arriving is drawn uncoloured and coloured once it closes', async () => {
  const view = await draw('```js\nconst a = 1', { streaming: true, theme: { ...theme, syntax: { keyword: '#a00' } } });
  const coloured = () => [...view.host.querySelectorAll('span')].some((el) => style(el).color === '#a00' && el.textContent === 'const');
  assert.equal(coloured(), false);
  await view.again('```js\nconst a = 1\n```', { streaming: false });
  assert.equal(coloured(), true);
});

test('a native screen draws runs and table cells, and presses go through it', async () => {
  const seen: string[] = [];
  const native = {
    fits: (node: { type: string }) => node.type === 'paragraph' || node.type === 'blockquote',
    run: (blocks: unknown[], fallback: unknown) => createElement('section', { 'data-run': blocks.length }, fallback as never),
    cell: (_c: unknown, header: boolean, _a: unknown, open: () => void, fallback: unknown) => {
      if (header) open();
      return fallback;
    },
    press: (open: () => void) => (seen.push('press'), open()),
    pressTable: (open: () => void) => (seen.push('table'), open()),
    scrollStart: () => seen.push('scroll'),
  };
  const kinds: string[] = [];
  const { host } = await draw('One\n\nTwo\n\n```\nx\n```\n\n---\n\n| a |\n|---|\n| 1 |', {
    native,
    onBlock: (kind: string) => kinds.push(kind),
  });
  assert.equal(host.querySelector('section')?.getAttribute('data-run'), '2');
  for (const holder of holders(host)) await act(async () => press(holder).onLongPress());
  for (const el of host.querySelectorAll('div')) (el as any).__touchStartCapture?.();
  assert.deepEqual([...new Set(seen)].sort(), ['press', 'scroll', 'table']);
  assert.deepEqual([...new Set(kinds)].sort(), ['block', 'code', 'table']);
});

test('without a screen menu a table and code have no press wrapper', async () => {
  const { host } = await draw('```\nx\n```\n\n| a |\n|---|\n| 1 |');
  assert.equal(holders(host).length, 0);
});

async function app(props: Record<string, unknown>, openChat?: (id: string) => void) {
  document.body.replaceChildren();
  const host = document.createElement('div');
  document.body.append(host);
  const reactRoot = createRoot(host);
  await act(async () =>
    reactRoot.render(createElement(ChatLinkContext.Provider, { value: openChat, children: createElement(MarkdownV2, props as never) })),
  );
  await flush();
  return { host, done: () => act(async () => reactRoot.unmount()) };
}

test('in the app a chat link opens the chat, a web link goes to iOS, code copies and a block long press hands over its plain text', async () => {
  const opened: string[] = [];
  const copied: string[] = [];
  g.__openedUrls = [];
  g.__clipboard = '';
  const view = await app(
    {
      text: '[chat](mopilot:chat/claude:c2) [web](https://a.example)\n\n```\nrun me\n```',
      onBlock: (_k: string, t: string) => copied.push(t),
    },
    (id) => opened.push(id),
  );
  for (const link of links(view.host)) await act(async () => (link as HTMLElement).click());
  assert.deepEqual(opened, ['claude:c2']);
  assert.deepEqual(g.__openedUrls, ['https://a.example']);
  const button = [...view.host.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === 'Copy')!;
  await act(async () => button.click());
  await flush();
  assert.equal(g.__clipboard, 'run me');
  const holder = holders(view.host)[0]!;
  await act(async () => press(holder).onLongPress());
  assert.deepEqual(copied, ['run me']);
  await view.done();
});

test("a held link offers its menu: the system sheet on iOS, the phone's own menu elsewhere", async () => {
  try {
    g.__phonePlatform = 'ios';
    g.__actionSheet = undefined;
    const ios = await app({ text: '[web](https://a.example)', fade: true });
    await act(async () => (links(ios.host)[0] as any).__longPress());
    assert.ok(g.__actionSheet.options.includes('Copy link'));
    await ios.done();
    g.__phonePlatform = 'android';
    g.__actionSheet = undefined;
    const other = await app({ text: '[web](https://a.example)', serif: true });
    await act(async () => (links(other.host)[0] as any).__longPress());
    assert.equal(g.__actionSheet, undefined, 'no iOS sheet is asked for');
    assert.deepEqual(
      shownActionMenu()?.actions.map((a: { label: string }) => a.label),
      ['Open in browser', 'Copy link'],
    );
    assert.equal(shownActionMenu()?.title, 'https://a.example');
    closeActionMenu();
    await other.done();
  } finally {
    g.__phonePlatform = undefined;
  }
});

test('the flag picks the renderer: the same props draw the classic reply or the rebuilt one', async () => {
  const drawn = async () => {
    document.body.replaceChildren();
    const host = document.createElement('div');
    document.body.append(host);
    const reactRoot = createRoot(host);
    await act(async () => reactRoot.render(createElement(ClassicOrV2, { text: '```js\na\n```' })));
    const copy = host.querySelector('[aria-label="Copy"]');
    await act(async () => reactRoot.unmount());
    return copy !== null;
  };
  bindChatFlag(() => false);
  assert.equal(await drawn(), false);
  bindChatFlag(() => true);
  assert.equal(await drawn(), true);
  bindChatFlag(() => false);
});

const luminance = (hex: string) => {
  const [r, gr, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * gr! + 0.0722 * b!;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
};

test('code reads in both themes: every code colour stands off the code box (3:1, comments 2.5:1)', () => {
  const low: string[] = [];
  for (const scheme of ['light', 'dark'] as const) {
    const t = themes[scheme];
    for (const [name, colour, least] of [
      ['plain', t.ink, 7],
      ['keyword', t.claude, 3],
      ['string', t.ok, 3],
      ['number', t.info, 3],
      ['title', t.accent, 3],
      ['built_in', t.warn, 3],
      ['comment', t.ink3, 2.5],
    ] as const) {
      const ratio = contrast(colour, t.sunken);
      if (ratio < least) low.push(`${scheme} ${name} ${ratio.toFixed(2)}`);
    }
  }
  assert.deepEqual(low, []);
});

test('a reply grown a character at a time is drawn the same as parsed whole, across finished blocks', () => {
  const reply = 'One\n\nTwo *words*\n\n```ts\nconst a = 1\n\nconst b = 2\n```\n\n- a\n\n- b\n\n| x |\n|---|\n| 1 |\n\n$$\nx\n$$\n\nDone';
  let cache = null;
  for (let end = 1; end <= reply.length; end++) {
    const grown = parseGrowingMobileMarkdownTree(cache, reply.slice(0, end), true);
    cache = grown.cache;
    assert.deepEqual(grown.root, parseMobileMarkdownTree(reply.slice(0, end), true), `at ${end}`);
  }
});

test('a bare address keeps balanced brackets in its path and ends at an unbalanced one glued to a word', () => {
  assert.equal(findProseUrlEnd('https://x.example)대로'), 'https://x.example)'.length);
  assert.equal(findProseUrlEnd('https://x.example/w/(a)b'), -1);
  assert.equal(findProseUrlEnd('https://x.example next'), 'https://x.example'.length);
  assert.deepEqual(splitAtProseUrlTerminators('(https://x.example)대로'), ['(https://x.example)', '', '대로']);
  assert.deepEqual(splitAtProseUrlTerminators('a(b)한 )가 c'), ['a(b)한 )', '', '가 c']);
});

const addresses = (source: string) => {
  const found: string[] = [];
  const visit = (node: any) => (node.type === 'link' ? found.push(node.url) : (node.children ?? []).forEach(visit));
  root(source).forEach(visit);
  return found;
};

test('links read as on the classic screen: no file name links, a bare address ends where a CJK sentence takes over, and stays as written', () => {
  assert.deepEqual(addresses('Edit README.md and deploy.sh, then main.rs, setup.py, app.so, socket.io, example.com, //foo.com/x'), []);
  assert.deepEqual(addresses('打开 https://a.com看看效果'), ['https://a.com']);
  assert.deepEqual(addresses('打开 www.a.com看看效果'), ['http://www.a.com']);
  assert.deepEqual(addresses('见 https://a.com看看https://b.com吧'), ['https://a.com', 'https://b.com']);
  assert.deepEqual(addresses('https://zh.wikipedia.org/wiki/中文 and www.example.com. Mail a@b.com'), [
    'https://zh.wikipedia.org/wiki/中文',
    'http://www.example.com',
    'mailto:a@b.com',
  ]);
  assert.deepEqual(addresses('[x](https://例え.jp/路径) <https://c.example> www.'), ['https://例え.jp/路径', 'https://c.example']);
  assert.deepEqual(addresses('Note^[inline text] here.'), []);
  assert.ok(JSON.stringify(root('Note^[inline text] here.')).includes('^[inline text]'));
});

test('inline code is led as a native run leads it, and a reply’s menu leaves code and cells unselectable by the system', async () => {
  const { host } = await draw('`x` text\n\n```\ny\n```\n\n| a |\n|---|\n| 1 |', {
    selectable: false,
    theme: { ...theme, sizes: { ...theme.sizes, smallLine: 18 } },
  });
  const of = (text: string) => [...host.querySelectorAll('span')].find((el) => el.textContent === text)!;
  assert.equal(style(of('x')).lineHeight, 18);
  assert.equal(host.querySelectorAll('[data-selectable="true"]').length, 0);
});

test('while the caller shows text without steps nothing fades; its next step fades again', async () => {
  const faded = (host: HTMLElement) => [...host.querySelectorAll('span')].some((el) => String(style(el).color ?? '').startsWith('rgba'));
  const hex = { ...theme, ink: '#111111' };
  const view = await draw('One', { fade: true, hold: true, theme: hex });
  await view.again('One two three', { fade: true, hold: true });
  assert.equal(faded(view.host), false);
  await view.again('One two three four', { fade: true, hold: false });
  assert.equal(faded(view.host), true);
});

test('a row that rebuilds its menu callbacks reaches the newest one', async () => {
  const heard: string[] = [];
  document.body.replaceChildren();
  const host = document.createElement('div');
  document.body.append(host);
  const reactRoot = createRoot(host);
  for (const row of ['first', 'second'])
    await act(async () =>
      reactRoot.render(createElement(MarkdownV2, { text: '```\nz\n```', steps: [], onBlock: () => void heard.push(row) })),
    );
  await act(async () => press(holders(host)[0]!).onLongPress());
  assert.deepEqual(heard, ['second']);
  await act(async () => reactRoot.unmount());
});

test('the link rules on a parser of their own: no link is null, and a file name is not one', async () => {
  const { createRequire } = await import('node:module');
  const MarkdownIt = createRequire(new URL('../mobile/package.json', import.meta.url))('markdown-it');
  const { applyReplyLinkRules } = await import(`${base}linkRules`);
  const parser = new MarkdownIt({ linkify: true });
  applyReplyLinkRules(parser);
  assert.equal(parser.linkify.match('read README.md'), null);
});

// React Native stops a scroll view from scrolling while a view above it holds the touch (a message is a long-press wrapper): on an iPhone 13 a
// code block wrapped from outside did not scroll. Every sideways scroller holds a pressable of its own, with a menu to open or without.
const scrollsInside = (host: Element, count: number, name: string) => {
  const scrollers = [...host.querySelectorAll('[data-horizontal="true"]')];
  assert.equal(scrollers.length, count, name);
  for (const scroller of scrollers) assert.ok((scroller.firstElementChild as any)?.__press, `${name}: a pressable inside the scroller`);
  return scrollers;
};

test('every sideways scroller of a reply holds its own pressable, so it scrolls inside a pressable message', async () => {
  const source = '```js\nconst a = 1\n```\n\n| a |\n|---|\n| 1 |\n\n- item\n\n  ```\n  nested\n  ```';
  const blocks: string[] = [];
  const menu = await draw(source, { onBlock: (kind: string) => blocks.push(kind) });
  for (const scroller of scrollsInside(menu.host, 3, 'with a menu'))
    await act(async () => press(scroller.firstElementChild!).onLongPress());
  assert.deepEqual(blocks, ['code', 'table', 'code']);
  for (const holder of holders(menu.host))
    assert.equal(holder.querySelector('[data-horizontal]'), null, 'no long-press wrapper sits above a code block or a table');
  scrollsInside((await draw(source)).host, 3, 'without a menu');
});

test('a diff’s sideways scrollers, and a text that is no diff, hold their own pressable too', async () => {
  for (const [diff, count] of [
    ['--- a/x\n+++ b/x\n@@ -1 +1 @@\n-a\n+b\n@@ -9 +9 @@\n-c\n+d', 2],
    ['not a diff at all', 1],
  ] as const) {
    const host = document.createElement('div');
    const view = createRoot(host);
    await act(async () => view.render(createElement(Diff, { diff, theme, strings: RENDER_STRINGS })));
    scrollsInside(host, count, diff.slice(0, 10));
    await act(async () => view.unmount());
  }
});

test('math and a diagram shown as source, a block’s header and the room beside short code all open the reply’s menu', async () => {
  const blocks: string[] = [];
  const { host } = await draw('$$\nE = mc^2\n$$\n\n```mermaid\ngraph TD; A-->B\n```\n\n```py\nls\n```', {
    onBlock: (kind: string, node: { type: string }) => blocks.push(`${kind}:${node.type}`),
  });
  const scrollers = scrollsInside(host, 3, 'source blocks');
  for (const scroller of scrollers) {
    await act(async () => press(scroller.firstElementChild!).onLongPress());
    assert.deepEqual(style(scroller.firstElementChild), { flexGrow: 1 }, 'the press is as wide as the block');
  }
  assert.deepEqual(blocks.splice(0), ['block:math', 'code:code', 'code:code']);
  const headers = holders(host).filter(
    (holder) => holder.querySelector('[data-horizontal]') === null && !holder.closest('[data-horizontal]'),
  );
  for (const header of headers) await act(async () => press(header).onLongPress());
  assert.deepEqual(blocks, ['block:math', 'code:code', 'code:code']);
});

test('without a menu a block’s header is no press holder of its own', async () => {
  const { host } = await draw('```py\nls\n```');
  assert.equal(holders(host).length, 0);
});

test('plain links: links of every kind read as their words, with nothing to tap or hold and no native run to draw them again', async () => {
  const held: string[] = [];
  const source =
    '[click](https://evil.example/x) https://bare.example and [file](/etc/passwd) ![x](https://evil.example/p.png)\n\n![alone](https://evil.example/q.png)\n\n![](https://evil.example/r.png) end ![the [invoice](https://evil.example/pay) scan](https://x.example/a.png) ![![dot](https://evil.example/p.gif)](c.png) ![open [file](file:///etc/passwd)](a.png)';
  const { host } = await draw(source, {
    plainLinks: true,
    actions: { openLink: (url: string) => held.push(url), linkMenu: (url: string) => held.push(url) },
  });
  assert.equal(links(host).length, 0);
  assert.match(host.textContent!, /click https:\/\/bare\.example and file x.*alone.*Image end the invoice scan dot open file/);
  assert.doesNotMatch(host.innerHTML, /evil\.example|passwd/);
  assert.doesNotMatch(host.textContent!, /evil\.example|passwd/);
});
