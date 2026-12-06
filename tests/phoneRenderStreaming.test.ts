// The v2 renderer's word fade in the component: words fade in once, nothing already shown fades again or draws again, and the fade stops asking for frames when it is done.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fadeDelayMs } from '../src/lib/textPacer.ts';
import { nested, streamingRig, theme, wordAlphas } from './support/phone/streaming-kit.ts';

const { FADE_MS } = await import(String('../mobile/src/ui/render/fade'));

const rig = streamingRig();
const { mount, advance } = rig;
// the clock and the frames are the rig's, read when a test runs
const raf = {
  get pending() {
    return rig.raf.pending;
  },
};

test('each new word fades in over the fade time, one after another, and the text never changes order', async () => {
  const view = await mount('');
  const start = rig.now;
  await view.set('Hello world');
  assert.deepEqual(
    wordAlphas(view.host).map((w) => w.alpha),
    [0, 0],
    'a word that has just arrived is invisible, in its place',
  );
  assert.equal(view.host.textContent, 'Hello world');
  await advance(224);
  const [first, second] = wordAlphas(view.host);
  assert.ok(Math.abs(first!.alpha - (rig.now - start) / FADE_MS) < 0.002, `linear: ${first!.alpha}`);
  assert.ok(Math.abs(second!.alpha - (rig.now - start - fadeDelayMs(6)) / FADE_MS) < 0.002, 'the second word starts a few ms later');
  assert.ok(second!.alpha < first!.alpha);
  await advance(900);
  assert.equal(nested(view.host).length, 0, 'every word is opaque: plain text again');
  assert.equal(view.host.textContent, 'Hello world');
});

test('a word already shown never fades again when later text appends, and the text stays in order at every frame', async () => {
  const view = await mount('');
  const texts = [
    'One two three',
    'One two three four five',
    'One two three four five six seven eight',
    'One two three four five six seven eight nine ten',
  ];
  const history: Record<string, number> = {};
  for (const text of texts) {
    await view.set(text);
    for (let frame = 0; frame < 12; frame++) {
      assert.equal(view.host.textContent, text, 'the order of the text');
      for (const { word, alpha } of wordAlphas(view.host)) {
        assert.ok(alpha >= (history[word] ?? 0) - 0.0006, `${word} went from ${history[word]} to ${alpha}`);
        history[word] = alpha;
      }
      await advance(16);
    }
  }
  // words of the older steps are opaque while the newest fade
  const words = wordAlphas(view.host);
  assert.equal(words[0]!.alpha, 1);
  assert.ok(words.at(-1)!.alpha < 1);
  await advance(1200);
  assert.deepEqual(
    wordAlphas(view.host).map((w) => w.alpha),
    Array(10).fill(1),
  );
});

test('the fade stops asking for frames once the last word is opaque, and starts again with the next words', async () => {
  const view = await mount('');
  assert.equal(raf.pending, 0, 'no frame is asked for while nothing fades');
  await view.set('Hello world');
  assert.equal(raf.pending, 1, 'one frame at a time while words fade');
  await advance(1000);
  assert.equal(raf.pending, 0, 'nothing is scheduled once every word is opaque');
  rig.now += 5000;
  await view.set('Hello world again');
  assert.equal(raf.pending, 1);
  assert.deepEqual(
    wordAlphas(view.host).map((w) => w.alpha),
    [1, 1, 0],
    'the words from before stay opaque after a long quiet',
  );
  await advance(1000);
  assert.equal(raf.pending, 0);
});

test('a reply that mounts with its text, or with fade off, never fades', async () => {
  const history = await mount('Already here in the history', { fade: true });
  assert.equal(nested(history.host).length, 0);
  assert.equal(raf.pending, 0);
  await history.set('Already here in the history and one more');
  assert.deepEqual(
    wordAlphas(history.host).map((w) => w.alpha === 1),
    [true, true, true, true, true, false, false, false],
    'only what arrived after the mount fades',
  );
  const plain = await mount('', { fade: false });
  await plain.set('Words arrive with no fade at all');
  assert.equal(nested(plain.host).length, 0);
  assert.equal(plain.host.textContent, 'Words arrive with no fade at all');
});

test('turning the fade off lets the words already fading play out, then nothing is scheduled', async () => {
  const view = await mount('');
  await view.set('Words that are fading in');
  await advance(100);
  await view.set('Words that are fading in', { fade: false });
  assert.ok(nested(view.host).length > 0, 'the running fade is not cut');
  await advance(1000);
  assert.equal(nested(view.host).length, 0);
  assert.equal(raf.pending, 0);
  await view.set('Words that are fading in and more', { fade: false });
  assert.equal(nested(view.host).length, 0, 'no new steps are recorded while it is off');
});

test('a correction that shortens the reply forgets its fades: what is there is opaque', async () => {
  const view = await mount('');
  await view.set('A long first answer that is replaced');
  await advance(60);
  assert.ok(nested(view.host).length > 0);
  await view.set('Short');
  assert.equal(nested(view.host).length, 0);
  assert.equal(view.host.textContent, 'Short');
});

test('a block that is finished is not drawn again: its words are opaque, and later text draws only the live end', async () => {
  let reads = 0;
  const watched = { ...theme, headings: new Proxy(theme.headings, { get: (target: any, key) => (key === '1' && reads++, target[key]) }) };
  const view = await mount('', {}, watched);
  const parts = ['# Title\n\n', 'First paragraph of words.\n\n', 'Second one, a little longer.\n\n'];
  let text = '';
  for (const part of parts) {
    text += part;
    await view.set(text);
    await advance(100);
  }
  await advance(1200);
  const settled = reads;
  assert.ok(settled > 0, 'the heading was drawn');
  const heading = view.host.querySelector('[role="header"]')!;
  // the reply streams on: ten more steps in a fresh paragraph, with frames between
  for (let i = 1; i <= 10; i++) {
    text += `${i > 1 ? ' ' : ''}more${i}`;
    await view.set(text);
    await advance(48);
  }
  await advance(1200);
  assert.equal(reads, settled, 'the heading never drew again');
  assert.equal(view.host.querySelector('[role="header"]'), heading, 'and kept its element');
  assert.equal(raf.pending, 0);
});
