// The v2 renderer's word fade, pure: which words of a text node still fade, how opaque each is, and where every text node sits in the reply's plain text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/phone/component-kit';
import { fadeDelayMs } from '../src/lib/textPacer.ts';

const base = '../mobile/src/ui/render/';
const { FADE_MS, annotate, fadeEnd, liveSteps, splitFades, walked, withAlpha } = await import(`${base}fade`);
const { dur } = await import(String('../mobile/src/ui/ds'));
const { parseGrowingMobileMarkdownTree } = await import(String('../mobile/vendor/orca/render/markdown/growing-tree'));

const T = 10_000;

test('the fade lasts as long as the slow motion token, the one place it is tuned', () => {
  assert.equal(FADE_MS, dur.slow);
});

test('text before the first step, and text with no live step, is one opaque piece', () => {
  assert.deepEqual(splitFades('hello world', 0, [{ at: 20, time: T }], T), [{ text: 'hello world', alpha: 1 }]);
  assert.deepEqual(splitFades('hello world', 0, [], T), [{ text: 'hello world', alpha: 1 }]);
  assert.deepEqual(splitFades('hello', 0, [{ at: 0, time: T }], T + 5000), [{ text: 'hello', alpha: 1 }]);
});

test('a step fades its words one after another over the fade time, linear', () => {
  const steps = [{ at: 6, time: T }];
  const first = splitFades('hello world again', 0, steps, T);
  assert.deepEqual(
    first.map((p: any) => p.text),
    ['hello ', 'world ', 'again'],
  );
  assert.deepEqual(
    first.map((p: any) => p.alpha),
    [1, 0, 0],
  );
  const mid = splitFades('hello world again', 0, steps, T + 200);
  assert.equal(mid[1].alpha, 200 / FADE_MS);
  assert.equal(mid[2].alpha, (200 - fadeDelayMs(6)) / FADE_MS, 'the later word starts a few ms later');
  assert.ok(mid[2].alpha < mid[1].alpha);
  assert.deepEqual(splitFades('hello world again', 0, steps, T + FADE_MS + 200), [{ text: 'hello world again', alpha: 1 }]);
});

test('a word that is already opaque stays opaque when a later step appends, and the older words join', () => {
  const one = { at: 6, time: T };
  const two = { at: 12, time: T + 300 };
  const before = splitFades('hello world again', 0, [one], T + 460);
  const after = splitFades('hello world again', 0, [one, two], T + 460);
  assert.deepEqual(before[0], { text: 'hello world ', alpha: 1 }, 'world finished its fade');
  assert.deepEqual(after[0], { text: 'hello world ', alpha: 1 });
  assert.equal(after[1].text, 'again');
  assert.ok(after[1].alpha < 0.5, 'only the newest step is still fading');
  // every word keeps its alpha when a later step appends: nothing re-fades
  for (let t = T; t <= T + 900; t += 25) {
    const was = splitFades('hello world', 0, [one], t);
    const now = splitFades('hello world again', 0, [one, two], Math.max(t, T + 300));
    if (t >= T + 300) assert.ok(now[0].alpha >= was[0].alpha);
  }
});

test('the pieces keep the text in order at every moment, whatever the steps', () => {
  const value = '  Leading space, then words   with  gaps and 中文无空格 text.';
  const steps = [
    { at: 3, time: T },
    { at: 9, time: T + 80 },
    { at: 30, time: T + 200 },
  ];
  for (let t = T - 50; t <= T + 1000; t += 30)
    assert.equal(
      splitFades(value, 0, steps, t)
        .map((p: any) => p.text)
        .join(''),
      value,
    );
});

test('a text node later in the reply uses its plain offset: a step inside it splits it, steps before it fade none of it', () => {
  const steps = [{ at: 13, time: T }];
  const pieces = splitFades('ab cd ef', 10, steps, T + 100);
  assert.deepEqual(
    pieces.map((p: any) => p.text),
    ['ab ', 'cd ', 'ef'],
  );
  assert.equal(pieces[0].alpha, 1);
  assert.equal(pieces[1].alpha, 100 / FADE_MS);
  assert.ok(pieces[2].alpha < pieces[1].alpha);
  // the first step starts before this node: all of it fades, from the step's moment
  const inside = splitFades('ab cd', 10, [{ at: 4, time: T }], T);
  assert.deepEqual(inside, [
    { text: 'ab ', alpha: 0 },
    { text: 'cd', alpha: 0 },
  ]);
});

test('a long paragraph fades only its live end: the words before the first live step are one opaque piece', () => {
  const old = Array.from({ length: 200 }, (_, i) => `word${i}`).join(' ');
  const value = `${old} fresh words`;
  const pieces = splitFades(value, 0, [{ at: old.length + 1, time: T }], T + 100);
  assert.deepEqual(pieces[0], { text: `${old} `, alpha: 1 });
  assert.deepEqual(
    pieces.slice(1).map((p: any) => p.text),
    ['fresh ', 'words'],
  );
  // a step at a word start, in the middle of a word and in the spaces after one
  assert.deepEqual(splitFades('abc def', 0, [{ at: 4, time: T }], T)[0], { text: 'abc ', alpha: 1 });
  assert.deepEqual(splitFades('abc def', 0, [{ at: 5, time: T }], T)[0], { text: 'abc d', alpha: 1 });
  assert.deepEqual(splitFades('abc   def', 0, [{ at: 5, time: T }], T)[0], { text: 'abc  ', alpha: 1 });
  assert.deepEqual(splitFades('abc   def', 0, [{ at: 7, time: T }], T)[0], { text: 'abc   d', alpha: 1 });
  assert.deepEqual(
    splitFades('abc   def', 0, [{ at: 4, time: T }], T).map((p: any) => p.text),
    ['abc ', '  ', 'def'],
    'the spaces after a word are cut at the step like the rest of it',
  );
  // a step inside the leading spaces: the spaces before it stay, the rest fades with the first word
  assert.deepEqual(splitFades('   abc', 0, [{ at: 1, time: T }], T), [
    { text: ' ', alpha: 1 },
    { text: '  abc', alpha: 0 },
  ]);
});

test('a word that crosses reveal steps splits at them, so what was shown never hides what is new (CJK, long words)', () => {
  const steps = [
    { at: 2, time: T },
    { at: 4, time: T + 300 },
  ];
  const pieces = splitFades('你好世界朋友', 0, steps, T + 400);
  assert.deepEqual(
    pieces.map((p: any) => p.text),
    ['你好', '世界', '朋友'].slice(0, 3),
  );
  assert.equal(pieces[0].alpha, 1, 'the first two characters finished fading');
  assert.ok(pieces[1].alpha > 0 && pieces[1].alpha < 1);
  assert.ok(pieces[2].alpha < pieces[1].alpha, 'the newest step starts after the older one');
  assert.equal(pieces.map((p: any) => p.text).join(''), '你好世界朋友');
});

test('live steps drop once their words are opaque; the newest stays', () => {
  const steps = [
    { at: 0, time: T },
    { at: 5, time: T + 1000 },
  ];
  assert.deepEqual(liveSteps(steps, T + 1100), [steps[1]]);
  assert.deepEqual(liveSteps(steps, T + 5000), [steps[1]]);
  assert.deepEqual(liveSteps(steps, T), steps);
  assert.deepEqual(liveSteps([], T), []);
  assert.equal(fadeEnd([]), 0);
  assert.equal(fadeEnd(steps), T + 1000 + 150 + FADE_MS);
});

test('withAlpha tints a #rrggbb colour and leaves opaque and other formats alone', () => {
  assert.equal(withAlpha('#1a1a18', 1), '#1a1a18');
  assert.equal(withAlpha('#ff0000', 0.5), 'rgba(255,0,0,0.500)');
  assert.equal(withAlpha('#FF0000', 0), 'rgba(255,0,0,0.000)');
  assert.equal(withAlpha('red', 0.5), 'red');
  assert.equal(withAlpha('#111', 0.5), '#111');
});

/** Every text node of a tree in document order. */
function texts(node: any, out: any[] = []): any[] {
  if (node.type === 'text') out.push(node);
  for (const child of node.children ?? []) texts(child, out);
  return out;
}
const count = (node: any): number => 1 + (node.children ?? []).reduce((n: number, c: any) => n + count(c), 0);

const DOC = [
  '# Title with *emphasis*',
  '',
  'A **bold *nested* word** and `code` then a [link *label*](https://x.y) end.',
  '',
  '1. first',
  '2. second **item**',
  '   - nested bullet',
  '',
  '| head | two |',
  '|------|-----|',
  '| a *b* | c |',
  '',
  '> quoted text',
  '>',
  '> second quote paragraph',
  '',
  '```ts',
  'const code = 1;',
  '```',
  '',
  'last',
].join('\n');

test('annotate gives every text node its plain offset: the characters of the text nodes in document order, markup ignored', () => {
  const { root } = parseGrowingMobileMarkdownTree(null, DOC, false);
  const plain = annotate(root);
  let running = 0;
  root.children.forEach((block: any, i: number) => {
    const span = plain.blocks[i];
    assert.equal(span.start, running);
    for (const node of texts(block)) {
      assert.equal(span.start + span.rel.get(node), running, `${node.value} at ${running}`);
      running += node.value.length;
    }
    assert.equal(span.end, running);
  });
  assert.equal(plain.total, running);
  assert.ok(running > 60, 'the tree held text in every kind of block');
  // blocks with no text span nothing
  const code = root.children.findIndex((b: any) => b.type === 'code');
  assert.equal(plain.blocks[code].end, plain.blocks[code].start);
  assert.deepEqual(annotate({ children: [] }), { blocks: [], total: 0 });
});

test('a settled block is walked once: the next parse of a longer reply visits only its new blocks', () => {
  const first = parseGrowingMobileMarkdownTree(null, 'one two\n\nthree *four*\n\nfive six', true);
  const was = annotate(first.root);
  const second = parseGrowingMobileMarkdownTree(first.cache, 'one two\n\nthree *four*\n\nfive six seven\n\neight', true);
  const reused = second.root.children.filter((b: any) => first.root.children.includes(b));
  assert.ok(reused.length >= 2, 'the growing tree keeps its settled blocks');
  const fresh = second.root.children.filter((b: any) => !reused.includes(b));
  const before = walked.nodes;
  const now = annotate(second.root);
  assert.equal(
    walked.nodes - before,
    fresh.reduce((n: number, b: any) => n + count(b), 0),
    'only the new nodes were visited',
  );
  reused.forEach((block: any, i: number) => {
    assert.equal(now.blocks[i].rel, was.blocks[i].rel, 'a settled block keeps its offsets');
    assert.equal(now.blocks[i].start, was.blocks[i].start);
  });
  const again = walked.nodes;
  annotate(second.root);
  assert.equal(walked.nodes, again, 'a tree seen before costs no walk at all');
});
