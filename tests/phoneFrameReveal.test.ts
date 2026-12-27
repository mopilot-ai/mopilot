// A streaming reply shows as a flow: a few characters every frame at a speed that eases, never a burst and never a standstill while text waits.
import assert from 'node:assert/strict';
import { test } from 'node:test';

const flowPath = '../mobile/src/presentation/frameReveal';
const { FrameReveal, FLOW, flowCut } = await import(flowPath);

const whole = (_from: number, want: number) => _from + want;

/** Runs frames of 16.7 ms until `until`, returning the characters each showed. */
function frames(f: any, from: number, count: number, cut = whole) {
  const shown: number[] = [];
  for (let i = 0; i < count; i++) shown.push(f.tick(from + i * 16.7, cut));
  return shown;
}

test('a burst of text shows over the lag, a little each frame, with no frame larger than twice the average', () => {
  const f = new FrameReveal(0, 0);
  f.push(300);
  const shown = frames(f, 1000, 110);
  const total = shown.reduce((a: number, b: number) => a + b, 0);
  assert.equal(total, f.shown);
  const frames60 = shown.filter((n: number) => n > 0);
  assert.ok(frames60.length >= 20, 'it spreads over many frames, not a few steps');
  assert.ok(Math.max(...shown) <= 2 * (300 / (FLOW.lagMs / 16.7)) + 2, `the biggest frame shows ${Math.max(...shown)}`);
  assert.equal(f.shown, 300, 'and it all shows within about two seconds');
});

test('the speed eases in: the first frames of a burst show less than the later ones', () => {
  const f = new FrameReveal(0, 0);
  f.push(400);
  const shown = frames(f, 0, 12);
  assert.ok(shown[0] <= shown[8], 'it starts slowly and speeds up');
});

test('a steady trickle of text shows one frame at a time, every few frames, with no frame skipping a character run', () => {
  const f = new FrameReveal(0, 0);
  let length = 0;
  const shown: number[] = [];
  for (let i = 0; i < 120; i++) {
    // 160 characters a second arrive in 10 Hz bursts of 16
    if (i % 6 === 0) f.push((length += 16));
    shown.push(f.tick(i * 16.7, whole));
  }
  assert.ok(Math.max(...shown) <= 6, `no lump (${Math.max(...shown)} in one frame)`);
  // after the first second the flow moves in nearly every frame
  const later = shown.slice(60);
  assert.ok(later.filter((n: number) => n === 0).length <= 10, 'and does not stand still between bursts');
  assert.ok(length - f.shown < 16 * 4, 'the lag stays under a few bursts');
});

test('a frame that came late does not owe a jump', () => {
  const f = new FrameReveal(0, 0);
  f.push(500);
  f.tick(0, whole);
  const late = f.tick(5000, whole);
  assert.ok(late <= 40, `a 5 s gap showed ${late}`);
});

test('what finishes drains within about the finish time', () => {
  const f = new FrameReveal(0, 0);
  f.push(200);
  f.finish();
  const shown = frames(f, 0, 60);
  assert.equal(f.shown, 200);
  const at = shown.findIndex((_: number, i: number) => shown.slice(0, i + 1).reduce((a: number, b: number) => a + b, 0) >= 200);
  assert.ok(at * 16.7 <= FLOW.finishMs * 2.5, `drained after ${at} frames`);
});

test('a held cut shows nothing, does not save up its pay, and a freed cut shows a frame at the usual speed', () => {
  const f = new FrameReveal(0, 0);
  f.push(100);
  const held = () => 0;
  frames(f, 0, 20, held);
  assert.equal(f.shown, 0);
  assert.equal(f.held, true);
  const next = f.tick(20 * 16.7, whole);
  assert.ok(next <= 6, `the freed frame showed ${next}`);
});

test('a correction cuts what shows back, and flush shows everything', () => {
  const f = new FrameReveal(50, 50);
  f.push(80);
  frames(f, 0, 3);
  f.push(20);
  assert.equal(f.shown, 20);
  f.push(400);
  assert.equal(f.flush(), 400);
  assert.equal(f.done, true);
  assert.equal(f.tick(0, whole), 0);
});

test('the cut holds an open link and shows part of a word, and never splits an emoji', () => {
  const text = 'Read [the docs](https://exa';
  const cut = flowCut('t', text, false);
  assert.equal(cut(5, 4), 5, 'inside the link text: held');
  const plain = flowCut('t', 'Hello wonderful world', false);
  assert.equal(plain(0, 3), 3, 'a word shows by the letter');
  const emoji = 'ab\u{1F468}\u200D\u{1F469}\u200D\u{1F467}cd';
  const c = flowCut('e', emoji, false);
  const end = c(2, 1);
  assert.ok(end === 2 + '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}'.length, `the family shows whole (${end})`);
  assert.equal(flowCut('t', text, true)(5, 4), 9, 'a finished reply shows the open link');
});

test('a link, bold words or code that has arrived whole passes in one step, and the step ends within a dozen characters of it', () => {
  // the wanted point is a few characters on, inside the construct: it used to hold the flow until a step as long as the construct was due
  const whole = (text: string, piece: string) => {
    const from = text.indexOf(piece);
    const end = flowCut('t', text, false)(from, 3);
    assert.ok(end >= from + piece.length && end <= from + piece.length + 12, `${piece}: from ${from} to ${end}`);
  };
  whole(
    'See [the checkout flow notes](https://example.com/docs/42) for the rule',
    '[the checkout flow notes](https://example.com/docs/42)',
  );
  whole('In **src/checkout/cart.ts** the checkout flow', '**src/checkout/cart.ts**');
  whole('and `webhook_handler()` for the call', '`webhook_handler()`');
  whole('First [1] and then', '[1]');
  whole('Fish &amp; chips are', '&amp;');
  // a line's markers wait with what holds the line, and go with it
  whole('- **Fix** the total of the order', '- **Fix**');
  // a table: its header row and the line under it, as one
  const table = '| a | b |\n| - | - |\n| 1 | 2 |\n';
  assert.equal(flowCut('t', table, false)(0, 2), '| a | b |\n| - | - |\n'.length);
});

test('what has not closed yet holds the flow, but not for long when it is no construct after all', () => {
  const words = ' and the words that follow it'.repeat(10);
  const at = (text: string, from: number, want = 4) => flowCut('t', text, false)(from, want);
  // emphasis, a tag or a bracket: 160 characters
  for (const opener of ['*args', '_private', '<T', 'a[0'.slice(1), '**bold'])
    for (const markers of ['', '- ', '> 1. ']) {
      const text = `${markers}${opener}${words}`;
      assert.equal(at(text.slice(0, 120), 0), 0, `${markers}${opener}: held while it may still close`);
      assert.equal(at(text, 0), 4, `${markers}${opener}: plain text once it has been open for long`);
      // shown open by now, it does not hold what comes after it either
      assert.equal(at(text, markers.length + opener.length + 5), markers.length + opener.length + 9);
    }
  // a link's address and code may be longer: the Mac's 600
  for (const opener of ['[the docs](https://example.com/', '`npm run '])
    for (const [length, end] of [
      [300, 0],
      [700, 4],
    ])
      assert.equal(at(`${opener}${'x'.repeat(length)}`, 0), end, `${opener} after ${length} characters`);
  // a paragraph that is over closes nothing any more: its lone star is a star
  assert.equal(at('Pass *args on.\n\nNext', 5), 9);
  assert.equal(at('Pass *args on.\n\nNext', 9), 13);
  assert.equal(at('Pass *args on.\nNext', 5), 5, 'a line break alone does not end it');
  // math runs over blank lines: it waits for its own end
  assert.equal(at('$$\na\n\nb', 0, 3), 0);
  assert.equal(at('$$\na\n\nb\n$$\nwhere it is so', 0, 3), '$$\na\n\nb\n$$\n'.length + 4);
});

/** A reply arriving word by word, shown as useStreamReveal shows it: the longest time nothing new showed while text waited, and the most one frame showed. */
function stream(text: string, msPerWord: number, hz: number) {
  const words = text.split(/(?<=\s)/);
  const f = new FrameReveal(0, 0);
  let got = '';
  let next = 0;
  let arrived = 0;
  let shownAt = 0;
  let stop = 0;
  let step = 0;
  for (let now = 0; now < words.length * msPerWord + 1000; now += 1000 / hz) {
    const before = f.shown;
    const had = got.length;
    while (next < words.length && next * msPerWord <= now) got += words[next++];
    if (got.length > had) {
      arrived = now;
      f.push(got.length);
    }
    if (next === words.length) f.finish();
    const quiet = now - arrived >= FLOW.quietMs;
    if (!f.done && (!f.held || got.length > had || quiet)) f.tick(now, flowCut('s', got, next === words.length || quiet));
    if (f.shown > before || f.done) {
      stop = Math.max(stop, now - shownAt);
      shownAt = now;
    }
    step = Math.max(step, f.shown - before);
  }
  assert.equal(f.shown, text.length, 'all of it shows');
  return { stop, step };
}

test('a steady reply full of links, bold words, code, lists and paths flows on: no standstill, and no step longer than one construct', () => {
  const link = '[the checkout flow notes](https://example.com/docs/42)';
  const reply = Array.from({ length: 4 }, (_, i) =>
    [
      `In **src/checkout/cart${i}.ts** the checkout flow validates each line, which is why the second request overwrites the first. See ${link} for the rule, and \`webhook_handler()\` for the call.`,
      'It takes ~5 minutes, writes to ~/bench/results and costs $5 & some patience; R&D keeps ~10 runs.',
      `- **Rounding**: the *price list* is read once, see ${link}\n- \`npm run test\` passes\n- 折扣会差**一分钱**，因为舍入在 \`money.ts\` 里做了两次`,
    ].join('\n\n'),
  ).join('\n\n');
  for (const hz of [60, 120])
    for (const msPerWord of [15, 25, 70]) {
      const { stop, step } = stream(reply, msPerWord, hz);
      // at 70 ms a word the four words of a link take 280 ms to arrive
      assert.ok(stop <= 300, `${hz} Hz, a word every ${msPerWord} ms: it stood still for ${Math.round(stop)} ms`);
      assert.ok(step <= link.length + 20, `${hz} Hz, a word every ${msPerWord} ms: ${step} characters in one frame`);
    }
});

test('a Chinese sentence with no spaces fades in by the frame, not as one lump, and a long text walks only its live end', async () => {
  const fadePath = '../mobile/src/presentation/wordFade';
  const { splitFades } = await import(fadePath);
  const value = '你好世界这是一个很长的句子需要一个字一个字地出现';
  // one step a frame, three characters each, the newest at 99 ms
  const steps = [0, 3, 6, 9, 12, 15].map((at, i) => ({ at, time: 1000 + i * 17 }));
  const parts = splitFades(value.slice(0, 18), 0, 18, steps, 1000 + 5 * 17 + 40, value.slice(0, 18));
  const alphas = parts.map((p: { alpha: number }) => p.alpha);
  assert.ok(parts.length >= 4, `the characters fade in groups (${parts.length} pieces)`);
  assert.ok(alphas[0] >= alphas[alphas.length - 1], 'the oldest is the most opaque');
  assert.ok(new Set(alphas).size >= 3, 'with a different opacity at each step');
  // a long English paragraph: the words before the first live step come back whole, as one piece
  const long = 'word '.repeat(2000);
  const live = splitFades(long, 0, long.length, [{ at: long.length - 12, time: 5000 }], 5100, long);
  assert.equal(live[0].alpha, 1);
  assert.ok(live[0].text.length >= long.length - 20, 'the settled words are one piece');
});
