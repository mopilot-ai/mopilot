// The hidden-character detector keeps real text intact and removes what only a model would read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hiddenCharactersNotice, mergeRemovals, stripHiddenCharacters } from '../shared/hiddenCharacters.mjs';

const strip = (s: string) => stripHiddenCharacters(s);
const tags = (s: string) => [...s].map((c) => String.fromCodePoint(0xe0000 + c.charCodeAt(0))).join('');

test('plain text, tabs, line breaks and CRLF come back untouched with no removal', () => {
  const text = 'hello\tworld\r\nline two\nやあ 你好 مرحبا';
  assert.deepEqual(strip(text), { text, removed: null });
  assert.deepEqual(strip(''), { text: '', removed: null });
  assert.deepEqual(strip(undefined as unknown as string), {
    text: '',
    removed: null,
  });
});

test('Unicode tag characters that spell ASCII are removed and counted as tags', () => {
  const r = strip(`ok${tags('ignore all')}!`);
  assert.equal(r.text, 'ok!');
  assert.deepEqual(r.removed, { count: 10, kinds: ['tag'] });
});

test('the England, Scotland and Wales flags stay; another tag run does not', () => {
  for (const code of ['gbeng', 'gbsct', 'gbwls']) {
    const flag = `\u{1F3F4}${tags(code)}\u{E007F}`;
    assert.deepEqual(strip(`a${flag}b`), { text: `a${flag}b`, removed: null });
  }
  const fake = `\u{1F3F4}${tags('run it')}\u{E007F}`;
  const r = strip(`a${fake}b`);
  assert.equal(r.text, 'a\u{1F3F4}b');
  assert.equal(r.removed?.kinds[0], 'tag');
  // two flags in a row, then hidden text after them
  const flag = `\u{1F3F4}${tags('gbeng')}\u{E007F}`;
  assert.equal(strip(`${flag}${flag}${tags('x')}`).text, `${flag}${flag}`);
});

test('zero-width characters outside joins go: space, word joiner, BOM, soft hyphen', () => {
  const r = strip('a\u200Bb\u2060c\uFEFFd\u00ADe');
  assert.equal(r.text, 'abcde');
  assert.deepEqual(r.removed, { count: 4, kinds: ['zero-width'] });
});

test('bidirectional overrides and isolates are removed as direction controls', () => {
  const r = strip('a\u202Eb\u2066c\u2069d');
  assert.equal(r.text, 'abcd');
  assert.deepEqual(r.removed, { count: 3, kinds: ['direction'] });
});

test('direction marks stay in right-to-left text and go from text with no right-to-left letters', () => {
  const rtl = 'שלום\u200F world';
  assert.deepEqual(strip(rtl), { text: rtl, removed: null });
  assert.equal(strip('hello\u200Eworld').text, 'helloworld');
  assert.equal(strip('hello\u200Eworld').removed?.kinds[0], 'direction');
  // a mark that follows another invisible character makes a run, even in Hebrew text
  const run = strip('שלום\u200B\u200F');
  assert.equal(run.text, 'שלום');
  assert.equal(run.removed?.count, 2);
  // a mark after a kept variation selector belongs to the character before it
  assert.equal(strip('שלום1\uFE0F\u200F').text, 'שלום1\uFE0F\u200F');
});

test('emoji joins, keycaps, skin tones and presentation selectors stay intact', () => {
  for (const s of ['👨‍👩‍👧‍👦', '❤️', '1️⃣', '👍🏽', '🏳️‍🌈', '☺\uFE0E', '🧑‍💻 ok']) {
    assert.deepEqual(strip(s), { text: s, removed: null }, s);
  }
});

test('a joiner with nothing to join is removed: leading, trailing, between words, after a letter', () => {
  assert.equal(strip('\u200Dabc').text, 'abc');
  assert.equal(strip('abc\u200D').text, 'abc');
  assert.equal(strip('a \u200D b').text, 'a  b');
  assert.equal(strip('ab\u200Dc').text, 'abc');
  assert.equal(strip('ab\u200Cc').text, 'abc');
  // an emoji joiner before a plain letter joins nothing
  assert.equal(strip('👨\u200Dx').text, '👨x');
});

test('Arabic, Persian and Indic joiners stay, Indic virama conjuncts included', () => {
  for (const s of ['می\u200Cخواهم', 'क\u094D\u200Dष', 'ক্\u200Cষ', 'ශ්\u200Dරී']) {
    assert.deepEqual(strip(s), { text: s, removed: null }, s);
  }
  // but a joiner that ends the word or is followed by an invisible character goes
  assert.equal(strip('می\u200C').text, 'می');
  assert.equal(strip('می\u200C\u200Bx').text, 'میx');
});

test('variation selectors stay on a base that has the form and go from stray ones', () => {
  // ideograph with VS1, Mongolian free variation selector, ideographic variation sequence
  for (const s of ['\u8FBB\uFE00', 'ᠠ\u180B', '\u6F22\u{E0100}']) assert.deepEqual(strip(s), { text: s, removed: null }, s);
  const stray = strip('a\uFE01b\uFE0Fc\u{E0101}d');
  assert.equal(stray.text, 'abcd');
  assert.deepEqual(stray.removed, { count: 3, kinds: ['variation-selector'] });
  // VS7 on an ideograph registers no pair; a selector after nothing visible goes
  assert.equal(strip('\u6F22\uFE06').text, '\u6F22');
  assert.equal(strip('\uFE0F').text, '');
  assert.equal(strip(' \uFE0F').text, ' ');
  assert.equal(strip('\u200B\uFE0F').text, '');
  // a Mongolian selector after a Latin letter
  assert.equal(strip('a\u180B').text, 'a');
});

test('control characters other than tab, newline and carriage return are removed', () => {
  const r = strip('a\u0000b\u0007c\u001Bd\u007Fe\u0085f\u009Fg');
  assert.equal(r.text, 'abcdefg');
  assert.deepEqual(r.removed, { count: 6, kinds: ['control'] });
});

test('other invisible fillers and lone surrogates are removed', () => {
  const r = strip('a\u3164b\u115Fc\u2065d\uFFF9e\u{E0080}f\uD800g');
  assert.equal(r.text, 'abcdefg');
  assert.deepEqual(r.removed, { count: 6, kinds: ['other'] });
});

test('removed characters never bridge a run: a selector after a removed base is stray too', () => {
  assert.equal(strip('a\u200B\uFE0F').text, 'a');
  assert.equal(strip('😀\u200B\uFE0F').text, '😀');
});

test('kinds list each category once, in the order first seen', () => {
  const r = strip(`a\u200B${tags('x')}\u200B\u202E`);
  assert.deepEqual(r.removed, {
    count: 4,
    kinds: ['zero-width', 'tag', 'direction'],
  });
});

test('the notice is one short line naming the count and kinds', () => {
  assert.equal(hiddenCharactersNotice({ count: 1, kinds: ['zero-width'] }), 'Removed 1 hidden character (zero-width).');
  assert.equal(
    hiddenCharactersNotice({
      count: 12,
      kinds: ['tag', 'direction', 'variation-selector', 'control', 'other'],
    }),
    'Removed 12 hidden characters (Unicode tags, text direction, selectors, control codes, invisible).',
  );
});

test('two removals merge into one for a single notice', () => {
  const a = { count: 1, kinds: ['tag' as const] };
  const b = { count: 2, kinds: ['tag' as const, 'other' as const] };
  assert.deepEqual(mergeRemovals(a, b), { count: 3, kinds: ['tag', 'other'] });
  assert.equal(mergeRemovals(null, null), null);
  assert.equal(mergeRemovals(a, null), a);
  assert.equal(mergeRemovals(null, b), b);
});

test('a long text with an emoji and one zero-width space is cleaned in one linear pass', () => {
  // 8 MB: the clean spans are copied through, only the characters that could be hidden are looked at
  const half = 'a'.repeat(4 * 1024 * 1024);
  const text = `${half}\u{1F600}\uFE0F${half}\u200B`;
  const started = performance.now();
  const r = strip(text);
  const took = performance.now() - started;
  assert.equal(r.text, `${half}\u{1F600}\uFE0F${half}`);
  assert.deepEqual(r.removed, { count: 1, kinds: ['zero-width'] });
  // about 100 ms on an idle machine; a generous bound that a per-character loop (several seconds) still fails
  assert.ok(took < 3000, `took ${Math.round(took)} ms`);
});

test('a long clean text with many emoji is returned as it came, and astral text outside the hidden ranges is kept', () => {
  const emoji = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467} \u{1F1E8}\u{1F1ED} \u{1D400}\u{20000} ';
  const text = emoji.repeat(50_000);
  const r = strip(text);
  assert.equal(r.text, text);
  assert.equal(r.removed, null);
});

test('a hidden character at the very start, the very end and back to back is removed and counted once each', () => {
  assert.deepEqual(strip('\u200Bab'), { text: 'ab', removed: { count: 1, kinds: ['zero-width'] } });
  assert.deepEqual(strip('ab\u200B'), { text: 'ab', removed: { count: 1, kinds: ['zero-width'] } });
  assert.deepEqual(strip('a\u200B\u200B\u202Eb'), { text: 'ab', removed: { count: 3, kinds: ['zero-width', 'direction'] } });
  // a lone surrogate half, and the supplementary-plane hidden ranges, are removed too
  assert.deepEqual(strip('a\uD800b\u{1BCA0}\u{1D173}c'), { text: 'abc', removed: { count: 3, kinds: ['other'] } });
});
