// The word fade across the kinds of text a reply holds (emphasis, links, quotes, callouts, lists, tables), and the whole-block fade of the blocks that are not prose.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fadeDelayMs } from '../src/lib/textPacer.ts';
import { alphaOf, nested, streamingRig, wordAlphas } from './support/phone/streaming-kit.ts';

const { FADE_MS } = await import(String('../mobile/src/ui/render/fade'));
const { dur, ease } = await import(String('../mobile/src/ui/ds'));
const reanimated: any = await import(String('react-native-reanimated'));

const rig = streamingRig();
const { mount, advance } = rig;
const wrappers = (host: HTMLElement) => [...host.querySelectorAll('[data-entering="FadeIn"]')];

test('emphasis, strong and links fade in their own ink and stay what they were: one link, the same words, the same roles', async () => {
  const view = await mount('');
  const source = 'Plain **strong words** and *slanted words* then a [link label](https://example.com/a) end.';
  await view.set(source);
  await advance(160);
  assert.equal(view.host.textContent, 'Plain strong words and slanted words then a link label end.');
  const links = [...view.host.querySelectorAll('[role="link"]')];
  assert.equal(links.length, 1, 'a link stays one control while its words fade');
  assert.equal(links[0]!.textContent, 'link label');
  const linkStyle = JSON.parse(links[0]!.getAttribute('data-style')!);
  assert.equal(linkStyle.color, '#0066cc');
  // the words inside the link fade in the link's colour, the plain words in the ink
  const inks = nested(view.host).map((el) => (JSON.parse(el.getAttribute('data-style')!).color as string | undefined) ?? '');
  assert.ok(
    inks.some((c) => c.startsWith('rgba(0,102,204,')),
    'link ink',
  );
  assert.ok(
    inks.some((c) => c.startsWith('rgba(17,17,17,')),
    'body ink',
  );
  const looks = nested(view.host).map((el) => JSON.parse(el.getAttribute('data-style')!));
  assert.ok(
    looks.some((l) => l.fontWeight === '600') && looks.some((l) => l.fontStyle === 'italic'),
    'strong and slanted keep their looks',
  );
  await advance(1200);
  assert.equal(nested(view.host).filter((el) => alphaOf(el) < 1).length, 0, 'once opaque, nothing is left half-drawn');
  assert.equal(view.host.querySelectorAll('[role="link"]').length, 1);
  assert.equal(view.host.textContent, 'Plain strong words and slanted words then a link label end.');
});

test('a quote fades in its muted ink, a heading in the ink, a list item as its words', async () => {
  const view = await mount('');
  await view.set('> quoted words here\n\n# Head words\n\n- item words');
  await advance(100);
  const quote = [...view.host.querySelectorAll('span')].filter(
    (el) => alphaOf(el) < 1 && JSON.parse(el.getAttribute('data-style')!).color.startsWith('rgba(85,85,85,'),
  );
  assert.ok(quote.length > 0, 'the quote fades from its muted ink');
  const heading = view.host.querySelector('[role="header"]')!;
  assert.ok(
    [...heading.querySelectorAll('span')].some((el) => JSON.parse(el.getAttribute('data-style')!).color.startsWith('rgba(17,17,17,')),
  );
  assert.equal(view.host.textContent!.replace('•', ''), 'quoted words hereHead wordsitem words');
  await advance(1200);
  assert.equal(nested(view.host).length, 0);
});

test('a table arrives whole, its cells never fading word by word, and the plain offsets after it still line up', async () => {
  const view = await mount('');
  await view.set('| head | two |\n|------|-----|\n| a b | c d |\n\nafter table words');
  const entering = wrappers(view.host);
  assert.equal(entering.length, 1, 'the table fades in whole');
  assert.equal(
    [...entering[0]!.querySelectorAll('[data-selectable="true"]')].length,
    4,
    'its cells are selectable, as the classic cells are',
  );
  assert.equal([...entering[0]!.querySelectorAll('span')].filter((el) => alphaOf(el) < 1).length, 0, 'no cell fades word by word');
  await advance(100);
  // the paragraph is the fifth selectable text, after the table's four cells
  const words = wordAlphas(view.host, 4);
  assert.deepEqual(
    words.map((w) => w.word),
    ['after', 'table', 'words'],
  );
  assert.ok(words[0]!.alpha > 0 && words[0]!.alpha < 1, 'the paragraph after the table fades from its own step');
});

test('a callout fades the words after its marker from where they sit in the reply, the title and the marker never', async () => {
  const view = await mount('');
  const start = rig.now;
  await view.set('> [!NOTE]\n> hello world');
  await advance(96);
  const faded = [...view.host.querySelectorAll('span')].filter((el) => alphaOf(el) < 1);
  assert.ok(faded.length > 0);
  const hello = faded.find((el) => el.textContent!.startsWith('hello'))!;
  // 'hello' follows the 8 characters of "[!NOTE]\n" in the plain text: its fade starts that far into the step
  const expected = (rig.now - start - fadeDelayMs('[!NOTE]\n'.length)) / FADE_MS;
  assert.ok(Math.abs(alphaOf(hello) - expected) < 0.002, `${alphaOf(hello)} vs ${expected}`);
  assert.ok(view.host.textContent!.includes('Note'));
  assert.ok(!view.host.textContent!.includes('[!'));
  // the title is the quote's own text, drawn at once
  const title = [...view.host.querySelectorAll('span')].find((el) => el.textContent === 'Note')!;
  assert.equal(alphaOf(title), 1);
});

test('blocks that are not prose fade in whole on the enter curve when they arrive after the row mounted; prose never wraps', async () => {
  const view = await mount('');
  await view.set(
    'intro words\n\n```ts\nconst a = 1;\n```\n\n---\n\n![a picture](https://example.com/p.png)\n\n- list item\n\n> a quote\n\n# heading',
  );
  const entering = wrappers(view.host);
  assert.equal(entering.length, 3, 'the code block, the rule and the picture');
  assert.ok(entering[0]!.textContent!.includes('const a = 1;'));
  assert.equal(entering[2]!.querySelector('[role="image"]')?.getAttribute('aria-label'), 'Image: a picture');
  const steps = reanimated.FadeIn.steps;
  assert.deepEqual(
    steps.find((s: unknown[]) => s[0] === 'duration'),
    ['duration', dur.base],
  );
  assert.deepEqual(
    steps.find((s: unknown[]) => s[0] === 'easing'),
    ['easing', { bezier: [...ease.enter] }],
  );
  assert.equal(view.host.querySelectorAll('[data-selectable] [data-entering]').length, 0);
});

test('a row that mounts with its history never animates a block, and only blocks after the mount do', async () => {
  const history = '```\nold code\n```\n\n---';
  const view = await mount(history);
  assert.equal(wrappers(view.host).length, 0, 'what the row mounted with is not animated');
  await view.set(`${history}\n\n\`\`\`\nnew code\n\`\`\``);
  const entering = wrappers(view.host);
  assert.equal(entering.length, 1);
  assert.ok(entering[0]!.textContent!.includes('new code'));
  // a reply that mounts with fade off is never wrapped, whatever arrives
  const off = await mount('', { fade: false });
  await off.set('```\ncode\n```\n\n---');
  assert.equal(wrappers(off.host).length, 0);
});

test('a code block that streams in is wrapped once and keeps its element as its lines arrive', async () => {
  const view = await mount('');
  await view.set('```ts\nconst a = 1;');
  const first = wrappers(view.host)[0]!;
  assert.ok(first);
  await view.set('```ts\nconst a = 1;\nconst b = 2;');
  assert.equal(wrappers(view.host)[0], first);
  await view.set('```ts\nconst a = 1;\nconst b = 2;\n```\n\nthe end', { streaming: true });
  assert.equal(wrappers(view.host)[0], first);
  assert.ok(wrappers(view.host)[0]!.textContent!.includes('const b = 2;'));
});

test('raw pipes turning into a table shorten the plain text without turning the words still fading above it solid', async () => {
  const view = await mount('');
  await view.set('lead words here\n\n| head | two |');
  await advance(48);
  const before = wordAlphas(view.host, 0)[0]!.alpha;
  assert.ok(before < 1, 'the first word is still fading');
  await view.set('lead words here\n\n| head | two |\n|------|-----|');
  const after = wordAlphas(view.host, 0)[0]!.alpha;
  assert.ok(after < 1 && after >= before, `${before} then ${after}`);
});
