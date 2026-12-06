// The phone's Markdown renderer from props alone: a corpus of replies drawn as native elements, VoiceOver reading the rendered words, and a tap (never a render) being the only thing that opens a link or a picture.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act } from './support/phone/component-kit';
import { draw, style, byText, links, labels } from './support/phone/markdown-kit';

const CORPUS = [
  '# Title',
  '',
  'A paragraph with **bold**, *italic*, ~~gone~~, `code`, a [link](https://example.com/a) and a footnote[^n].',
  '',
  '## Section',
  '',
  '#### Deep heading',
  '',
  '1. first',
  '2. second',
  '   - nested bullet',
  '   - another',
  '3. third',
  '',
  '- [x] done task',
  '- [ ] open task',
  '',
  '> a quote',
  '> over two lines',
  '',
  '---',
  '',
  '| Name | Count | Note |',
  '|:-----|------:|:----:|',
  '| apples | 3 | ok |',
  '| pears | 12 |',
  '',
  '这是**中文**，包含“引号”与链接 [百度](https://baidu.com)。',
  '',
  '[^n]: The footnote text.',
].join('\n');

test('a corpus of replies draws as native text, headings, lists, tasks, quotes, rules, tables, footnotes and CJK', async () => {
  const { host } = await draw(CORPUS);
  const text = host.textContent!;
  for (const word of [
    'Title',
    'A paragraph with',
    'bold',
    'italic',
    'gone',
    'code',
    'link',
    'Deep heading',
    'first',
    'nested bullet',
    'done task',
    'a quote',
    'apples',
    'pears',
    '这是',
    '中文',
    'The footnote text.',
  ])
    assert.ok(text.includes(word), word);
  // the markup is gone from what is drawn
  for (const marker of ['**', '~~', '](', '[^', '|:--', '[x]', '[ ]', '# ', '> ']) assert.ok(!text.includes(marker), `no ${marker}`);
  // headings are headers with the sizes of the theme; deeper levels read as the third
  const all = [...host.querySelectorAll('[role="header"]')];
  // a table's header cells are headers too, as VoiceOver reads them (#4259)
  assert.deepEqual(
    all.filter((h) => h.closest('[role="grid"]')).map((h) => h.textContent),
    ['Name', 'Count', 'Note'],
  );
  const heads = all.filter((h) => !h.closest('[role="grid"]'));
  assert.deepEqual(
    heads.map((h) => [h.textContent, style(h).fontSize, style(h).fontWeight]),
    [
      ['Title', 24, '600'],
      ['Section', 20, '600'],
      ['Deep heading', 18, '600'],
    ],
  );
  // emphasis, strike and code keep their looks
  assert.equal(style(byText(host, 'bold')).fontWeight, '600');
  assert.equal(style(byText(host, 'italic')).fontStyle, 'italic');
  assert.equal(style(byText(host, 'gone')).textDecorationLine, 'line-through');
  assert.deepEqual([style(byText(host, 'code')).fontFamily, style(byText(host, 'code')).backgroundColor], ['Mono', '#eee']);
  // lists: numbers, bullets, nested lists and task boxes
  assert.ok(byText(host, '1.') && byText(host, '2.') && byText(host, '3.'));
  assert.equal([...host.querySelectorAll('span')].filter((el) => el.textContent === '•').length, 2);
  const boxes = [...host.querySelectorAll('[role="checkbox"]')];
  assert.equal(boxes.length, 2);
  assert.deepEqual(
    boxes.map((b) => [b.getAttribute('aria-selected'), b.textContent]),
    [
      [null, ''],
      [null, ''],
    ],
  );
  assert.deepEqual(
    boxes.map((b) => style(b).backgroundColor),
    ['#06c', 'transparent'],
  );
  // a rule, the quote's text in the muted ink, a table's header weight and alignment
  assert.ok([...host.querySelectorAll('div')].some((d) => style(d).borderBottomWidth === 1 && style(d).borderBottomColor === '#ddd'));
  assert.equal(style(byText(host, 'a quote\nover two lines')).color, '#555');
  assert.deepEqual([style(byText(host, 'Name')).fontWeight, style(byText(host, 'apples')).fontWeight], ['600', '400']);
  assert.deepEqual(
    [style(byText(host, 'Count')).textAlign, style(byText(host, 'Note')).textAlign, style(byText(host, 'apples')).textAlign],
    ['right', 'center', 'left'],
  );
  // the short row is padded with empty cells so the columns line up
  assert.equal(style(byText(host, '12')).width, style(byText(host, '3')).width);
  // the footnote's number is small, in the link colour, and its definition has its number
  assert.deepEqual([style(byText(host, 'n')).color, style(byText(host, 'n')).fontSize], ['#06c', 13]);
  assert.ok(byText(host, 'n.'));
});

test('VoiceOver reads the rendered words: links are their own stops, nothing wraps the whole reply, and no label has markup in it', async () => {
  const { host } = await draw(CORPUS);
  const all = labels(host);
  for (const label of all) for (const marker of ['](', '**', '`', '~~', '[^']) assert.ok(!label.includes(marker), `${label} has ${marker}`);
  // links are role=link Texts holding their words; none holds another, none is inside a labelled element
  const found = links(host);
  assert.deepEqual(
    found.map((l) => l.textContent),
    ['link', '百度'],
  );
  for (const link of found) {
    assert.equal(link.getAttribute('aria-label'), null);
    assert.equal(link.parentElement!.closest('[role="link"]'), null);
    assert.equal(link.closest('[aria-label]'), null);
  }
  // the reply itself is not one accessible element
  assert.equal(host.querySelector('[accessible="true"]'), null);
  assert.equal(host.firstElementChild!.getAttribute('aria-label'), null);
  assert.equal(host.firstElementChild!.getAttribute('role'), null);
  // each paragraph and heading is its own Text, so the rotor finds them one by one
  assert.ok(byText(host, 'Title')!.getAttribute('role') === 'header');
  assert.ok([...host.querySelectorAll('span[data-selectable="true"]')].length >= 8);
  // table cells are separate stops, read cell by cell
  assert.ok(byText(host, 'apples') && byText(host, 'Count') && byText(host, '3'));
  assert.notEqual(byText(host, 'apples'), byText(host, '3'));
});

test('a link calls the screen exactly once, and only when tapped', async () => {
  const { host, calls, again } = await draw(
    'Read [the docs](https://example.com/docs?a=1) or mail [me](mailto:a@b.test) or [call](tel:+15550100) or [chat](mopilot:chat/abc).',
  );
  assert.deepEqual(calls.links, [], 'drawing opens nothing');
  await again(
    'Read [the docs](https://example.com/docs?a=1) or mail [me](mailto:a@b.test) or [call](tel:+15550100) or [chat](mopilot:chat/abc).',
  );
  assert.deepEqual(calls.links, []);
  const found = links(host);
  assert.equal(found.length, 4);
  await act(async () => (found[0] as HTMLElement).click());
  assert.deepEqual(calls.links, ['https://example.com/docs?a=1']);
  for (const link of found.slice(1)) await act(async () => (link as HTMLElement).click());
  assert.deepEqual(calls.links, ['https://example.com/docs?a=1', 'mailto:a@b.test', 'tel:+15550100', 'mopilot:chat/abc']);
  assert.equal(style(found[0]).textDecorationLine, 'underline');
  assert.equal(style(found[0]).color, '#06c');
});

test('a bare address becomes a link that waits for a tap, and a link around emphasis keeps its words', async () => {
  const { host, calls } = await draw('Go to https://example.com/x, or [**bold** words](https://example.com/y).');
  assert.deepEqual(
    links(host).map((l) => l.textContent),
    ['https://example.com/x', 'bold words'],
  );
  assert.deepEqual(calls.links, []);
  await act(async () => (links(host)[1] as HTMLElement).click());
  assert.deepEqual(calls.links, ['https://example.com/y']);
});

test('a javascript, data, file or relative link is only its words and cannot be tapped', async () => {
  const { host, calls } = await draw(
    [
      'a [js](javascript:alert(1)) b [JS](  JavaScript:alert(1)) c [d](data:text/html;base64,PHNjcmlwdD4=)',
      '',
      'e [f](file:///etc/passwd) g [h](./relative.md) i [v](vbscript:x) j [k](#anchor)',
    ].join('\n'),
  );
  assert.deepEqual(links(host), []);
  for (const word of ['js', 'JS', 'd', 'f', 'h', 'v', 'k']) assert.ok(host.textContent!.includes(word));
  assert.ok(!host.textContent!.includes('alert'));
  assert.deepEqual(calls.links, []);
});

test('raw HTML is shown as text: a script and an image with a handler are never elements', async () => {
  const { host, calls } = await draw(
    '<script>alert(1)</script>\n\nbefore <img src="https://evil.test/x.png" onerror="alert(1)"> after\n\n<a href="javascript:alert(1)" onclick="x()">click</a>\n\n<div style="x">block</div>',
  );
  for (const tag of ['script', 'img', 'iframe', 'style', 'a', 'object', 'svg']) assert.equal(host.querySelector(tag), null, tag);
  assert.ok(host.textContent!.includes('<script>alert(1)</script>'));
  assert.ok(host.textContent!.includes('<img src="https://evil.test/x.png" onerror="alert(1)">'));
  // the address in the text is a link like any other: it waits for a tap
  assert.deepEqual(
    links(host).map((l) => l.textContent),
    ['https://evil.test/x.png'],
  );
  assert.deepEqual(calls, { links: [], images: [], copies: [] });
  // markup attributes of the page are not set from the text either
  assert.equal(host.querySelector('[onerror],[onclick],[src]'), null);
});

test('an image waits for a tap: no picture element, its description and host, and the screen opens it', async () => {
  const { host, calls } = await draw(
    '![A chart of sales](https://cdn.example.com/chart.png)\n\n![](https://cdn.example.com/b.png) ![two](https://cdn.example.com/c.png)\n\n![inline](https://x.test/i.png) with words\n\n![data](data:image/png;base64,AAAA)',
  );
  assert.equal(host.querySelector('img'), null);
  const blocks = [...host.querySelectorAll('button')];
  assert.deepEqual(
    blocks.map((b) => [b.getAttribute('role'), b.getAttribute('aria-label'), b.disabled]),
    [
      ['image', 'Image: A chart of sales', false],
      ['image', 'Image', false],
      ['image', 'Image: two', false],
      ['image', 'Image: data', true],
    ],
  );
  assert.deepEqual(
    blocks.slice(0, 2).map((b) => b.textContent),
    ['A chart of salescdn.example.com', 'Imagecdn.example.com'],
  );
  assert.equal(blocks[3]!.textContent, 'data');
  assert.deepEqual(calls.images, []);
  await act(async () => blocks[0]!.click());
  await act(async () => blocks[1]!.click());
  await act(async () => blocks[3]!.click());
  assert.deepEqual(calls.images, [
    ['https://cdn.example.com/chart.png', 'A chart of sales'],
    ['https://cdn.example.com/b.png', ''],
  ]);
  // an image among words is its description, read as a link-like control
  const inline = byText(host, 'inline')!;
  assert.deepEqual([inline.getAttribute('role'), inline.getAttribute('aria-label')], ['link', 'Image: inline']);
  await act(async () => inline.click());
  assert.deepEqual(calls.images.at(-1), ['https://x.test/i.png', 'inline']);
  assert.deepEqual(calls.links, []);
});

test('images do nothing without an openImage action, and a description-less inline image says Image', async () => {
  const { host, calls } = await draw('![pic](https://a.test/p.png)\n\nsee ![](https://a.test/q.png) there', {
    actions: { openLink: () => {} },
  });
  assert.equal(host.querySelector('button')!.disabled, true);
  await act(async () => host.querySelector('button')!.click());
  const inline = [...host.querySelectorAll('[role="link"]')][0] as HTMLElement;
  assert.equal(inline.textContent, 'Image');
  assert.equal(inline.getAttribute('aria-label'), 'Image');
  await act(async () => inline.click());
  assert.deepEqual(calls, { links: [], images: [], copies: [] });
});

test('an image with no description among words is still a tap target when the screen can open pictures', async () => {
  const { host, calls } = await draw('see ![](https://a.test/q.png) there');
  const inline = links(host)[0] as HTMLElement;
  assert.equal(inline.textContent, 'Image');
  await act(async () => inline.click());
  assert.deepEqual(calls.images, [['https://a.test/q.png', '']]);
});
