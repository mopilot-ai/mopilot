// The dictation vocabulary (shared/dictationWords.mjs) and what happens around a dictation (shared/dictationAfter.mjs):
// matching rules, the paste, the limits, hints, the silence watch and what counts as a cleaned-up text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addEntries,
  applyVocabulary,
  cleanEntries,
  cleanEntry,
  cleanHints,
  entriesFor,
  hintsFor,
  MAX_ENTRIES,
  MAX_HINTS,
  parseLines,
  splitHeard,
  replaceEntry,
} from '../shared/dictationWords.mjs';
import { cleanedText, cleanupPrompt, silenceWatch } from '../shared/dictationAfter.mjs';

const list = [
  { term: 'useThreadStore', heard: ['use thread store', 'thread store'] },
  { term: 'MoPilot', heard: ['mo pilot'] },
  { term: 'thread', heard: [] },
  { term: '\u5f20\u4e09', heard: ['\u7ae0\u4e09'] },
  { term: 'Kubernetes', heard: ['cube'], folder: '/work/infra' },
  { term: 'Cube', heard: ['cube'] },
];

test('whole words, the longest form first, any case, written as the entry spells it', () => {
  const apply = (s: string) => applyVocabulary(s, list);
  assert.equal(apply('open Use  Thread Store in mo pilot'), 'open useThreadStore in MoPilot');
  assert.equal(apply('usethreadstore and THREAD and threads'), 'useThreadStore and thread and threads');
  assert.equal(
    apply('myuseThreadStoreX stays, unMoPilot too, thread_store too'),
    'myuseThreadStoreX stays, unMoPilot too, thread_store too',
  );
  // Chinese and Japanese match anywhere, and end a word for the scripts beside them
  assert.equal(apply('\u8bf7\u95ee\u7ae0\u4e09\u5728\u5417'), '\u8bf7\u95ee\u5f20\u4e09\u5728\u5417');
  assert.equal(apply('\u7528mo pilot\u505a'), '\u7528MoPilot\u505a');
});

test('nothing inside a link, an address or a code span changes', () => {
  for (const kept of [
    '`mo pilot`',
    '```\nmo pilot\n```',
    'https://example.com/mo-pilot/thread',
    'www.thread.dev',
    '[thread](docs/thread.md)',
    'thread@thread.dev',
  ])
    assert.equal(applyVocabulary(`see ${kept} now`, list), `see ${kept} now`);
  assert.equal(applyVocabulary('plain', []), 'plain');
});

test('a project’s entry holds only there and comes before the one for every project', () => {
  assert.equal(applyVocabulary('the cube', list, '/work/infra'), 'the Kubernetes');
  assert.equal(applyVocabulary('the cube', list, '/other'), 'the Cube');
  assert.equal(entriesFor(list, '/work/infra')[0].term, 'Kubernetes');
  assert.ok(!hintsFor(list).includes('Kubernetes'));
  assert.ok(hintsFor(list, '/work/infra').includes('Kubernetes'));
});

test('a paste adds many, the same word gains forms, and the list holds 500', () => {
  assert.deepEqual(parseLines('A = b, c\n\n  Word  \n = lost', '/p'), [
    { term: 'A', heard: ['b', 'c'], folder: '/p' },
    { term: 'Word', heard: [], folder: '/p' },
  ]);
  assert.deepEqual(splitHeard('a\uff0cb\u3001c,d'), ['a', 'b', 'c', 'd']);
  const merged = addEntries([{ term: 'A', heard: ['b'] }], parseLines('a = c, B\nA = x', undefined));
  assert.deepEqual(merged, { list: [{ term: 'A', heard: ['b', 'c', 'x'] }], left: 0 });
  assert.equal(addEntries([{ term: 'A', heard: [] }], parseLines('A', '/p')).list.length, 2);
  const full = Array.from({ length: MAX_ENTRIES }, (_, i) => ({ term: `w${i}`, heard: [] }));
  assert.equal(addEntries(full, parseLines('one\ntwo', undefined)).left, 2);
  assert.deepEqual(cleanEntries(null), []);
  assert.equal(cleanEntry({ term: 7 }), null);
  assert.equal(cleanEntry(undefined), null);
  assert.deepEqual(cleanEntry({ term: 'x', heard: 'no', folder: 3 }), { term: 'x', heard: [] });
  assert.equal(cleanEntry({ term: 'x', heard: Array.from({ length: 20 }, (_, i) => `h${i}`) })!.heard.length, 10);
});

test('hints are bounded in number and length', () => {
  assert.deepEqual(cleanHints(['a', 'a', '', 4]), ['a']);
  assert.deepEqual(cleanHints('a'), []);
  assert.equal(cleanHints(Array.from({ length: 200 }, (_, i) => `w${i}`)).length, MAX_HINTS);
  assert.ok(cleanHints(Array.from({ length: 50 }, (_, i) => `${i}`.padEnd(70, 'x'))).join(', ').length <= 800);
});

test('silence ends a dictation only after something was heard, never while a key is held', () => {
  const quiet = silenceWatch(2000);
  assert.equal(quiet(0, 0), false);
  assert.equal(quiet(0, 500), false);
  assert.equal(quiet(0.5, 1000), false);
  assert.equal(quiet(0, 1500), false);
  assert.equal(quiet(0, 2400, true), false, 'held: the quiet starts over');
  assert.equal(quiet(0, 3000), false);
  assert.equal(quiet(0, 3900), false);
  assert.equal(quiet(0, 4600), false);
  assert.equal(quiet(0, 5000), true);
  assert.equal(quiet(0, 9000), false, 'once');
  const paused = silenceWatch(2000);
  paused(0.5, 0);
  paused(0, 100);
  assert.equal(paused(0, 60_000), false, 'a paused window says nothing about the time in between');
  const off = silenceWatch(0);
  off(0.5, 0);
  assert.equal(off(0, 500), false);
});

test('a cleaned text is a tidied copy; an answer, a refusal or nothing leaves the words', () => {
  const raw = 'meet on monday no i mean tuesday';
  assert.match(cleanupPrompt(raw), /TEXT:\nmeet on monday/);
  assert.equal(cleanedText(' Meet on Tuesday. ', raw), 'Meet on Tuesday.');
  assert.equal(cleanedText(null, raw), null);
  assert.equal(cleanedText('  ', raw), null);
  assert.equal(cleanedText(raw, raw), null);
  assert.equal(cleanedText('ok', raw), null);
  assert.equal(cleanedText('x'.repeat(200), raw), null);
  assert.equal(cleanedText('I\u2019m sorry, I can’t help with that.', raw), null);
  assert.equal(cleanedText('Sorry, I am late.', 'sorry i am late'), 'Sorry, I am late.');
});

test('a letter only the case-blind match accepts is left as it was said', () => {
  assert.equal(applyVocabulary('\u017f', [{ term: 's', heard: [] }]), '\u017f');
});

test('bare domains, file names and paths are left as said', () => {
  const list = [{ term: 'Claude', heard: ['cloud'] }];
  assert.equal(
    applyVocabulary('open cloud.google.com and src/cloud/index.ts, cloud.json, ~/cloud and C:\\cloud. ask cloud.', list),
    'open cloud.google.com and src/cloud/index.ts, cloud.json, ~/cloud and C:\\cloud. ask Claude.',
  );
  assert.equal(applyVocabulary('see cloud.dev/docs/cloud then cloud', list), 'see cloud.dev/docs/cloud then Claude');
  // a saved form that looks like one of them is still that word
  const dotted = [
    { term: 'Node.js', heard: [] },
    { term: 'CI/CD', heard: [] },
  ];
  assert.equal(applyVocabulary('node.js and ci/cd.', dotted), 'Node.js and CI/CD.');
});

test('an address ends at full-width punctuation or the Chinese words after its host', () => {
  const list = [{ term: '\u8c46\u5305', heard: ['\u8c46\u5b9d'] }];
  const said = (words: string) => applyVocabulary(words, list);
  assert.equal(said('https://a.com\uff0c\u8c46\u5b9d'), 'https://a.com\uff0c\u8c46\u5305');
  assert.equal(said('www.a.com\u8c46\u5b9d'), 'www.a.com\u8c46\u5305');
  assert.equal(said('a.com/x\u3002\u8c46\u5b9d'), 'a.com/x\u3002\u8c46\u5305');
  // inside the address, and a host written in another script, nothing changes
  assert.equal(said('https://a.com/wiki/\u8c46\u5b9d'), 'https://a.com/wiki/\u8c46\u5b9d');
  assert.equal(said('http://\u8c46\u5b9d.cn/x'), 'http://\u8c46\u5b9d.cn/x');
});

test('an edited entry keeps its place; renamed onto another of its scope the two become one', () => {
  const list = [
    { term: 'a', heard: ['one'] },
    { term: 'b', heard: [] },
    { term: 'c', heard: ['three'] },
  ];
  assert.deepEqual(
    replaceEntry(list, 1, { term: 'B', heard: [] }).map((e) => e.term),
    ['a', 'B', 'c'],
  );
  assert.deepEqual(replaceEntry(list, 2, { term: 'a', heard: ['two'] }), [
    { term: 'b', heard: [] },
    { term: 'a', heard: ['one', 'two'] },
  ]);
});
