// A reply parsed in pieces as it grows reads exactly as the whole text does, and a block that a blank line closed keeps its node (the open block alone is parsed again).
import assert from 'node:assert/strict';
import { test } from 'node:test';

const parsePath = '../mobile/src/presentation/growingParse';
const { KEPT_CHARS, parseGrowing, parseWhole } = await import(parsePath);
const wholePath = '../shared/markdownParse.mjs';
const { parseMarkdown } = await import(wholePath);

const DOCS: Record<string, string> = {
  prose:
    'First paragraph with **bold** and `code`.\n\nSecond one, a [link](https://example.com/a) and a bare https://example.com/b url.\n\nThird.',
  list: '# Title\n\n- one\n- two\n\n  continued in two\n\n- three\n\nAfter the list.\n\n1. a\n2. b\n\n3. c\n\nEnd',
  code: 'Intro\n\n```ts\nconst a = 1;\n\nconst b = 2;\n```\n\nBetween\n\n    indented\n\n    still code\n\nAfter',
  table: 'Lead\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\nTail paragraph.\n\n> quote one\n> more\n\n> quote two\n\n---\n\nEnd',
  html: 'Text\n\n<div>raw\n\nmore raw</div>\n\n<!-- a\n\ncomment -->\n\nDone',
  cjk: '你好，这是第一段。\n\n第二段 **加粗** 和 https://example.com/路径，然后继续。\n\n第三段。',
  setext: 'Title\n=====\n\nPara one\nPara two\n\nHeading\n---\n\nlast',
  nested: '- a\n  - b\n\n    para in b\n\n  - c\n- d\n\n> - q\n>\n> - r\n\nend',
  tasks: '- [ ] one\n- [x] two\n\nparagraph\n\n~~gone~~ and *em*\n\n![pic](https://example.com/a.png)',
  lazy: '> quote\nlazy line\n\nnext\n\n- item\nlazy\n\nlast',
  lists: 'Lead\n\n- one\n- two\n\n1. first\n2. second\n\n* star\n\nEnd of the lists\n\n- again',
};
const REACHING: Record<string, string> = {
  refs: 'Read [docs][ref] first.\n\nMiddle paragraph.\n\n[ref]: https://example.com\n\nAfter.',
  notes: 'Claim[^1] here.\n\nMiddle.\n\n[^1]: The note.\n\nEnd.',
  crlf: 'one\r\n\r\ntwo\r\n\r\nthree',
};

/** The tree as data, positions included (the fade and the keys read them). */
const dump = (nodes: unknown) => JSON.stringify(nodes);

for (const [name, doc] of Object.entries({ ...DOCS, ...REACHING })) {
  test(`growing ${name}: every prefix reads as the whole text reads`, () => {
    let state = null;
    for (let end = 1; end <= doc.length; end++) {
      const text = doc.slice(0, end);
      const grown = parseGrowing(state, text);
      state = grown.next;
      assert.equal(dump(grown.blocks), dump(parseMarkdown(text).children), `prefix of ${end}: ${JSON.stringify(text.slice(-30))}`);
    }
  });
  test(`growing ${name}: chunks of any size read the same`, () => {
    for (const step of [3, 7, 23]) {
      let state = null;
      for (let end = step; end < doc.length + step; end += step) {
        const text = doc.slice(0, Math.min(end, doc.length));
        const grown = parseGrowing(state, text);
        state = grown.next;
        assert.equal(dump(grown.blocks), dump(parseMarkdown(text).children), `step ${step}, end ${end}`);
      }
    }
  });
}

test('a block a blank line closed keeps its node while the open block grows', () => {
  const first = parseGrowing(null, 'One.\n\nTwo.\n\nThree');
  const second = parseGrowing(first.next, 'One.\n\nTwo.\n\nThree and more');
  assert.equal(second.blocks.length, 3);
  assert.equal(second.blocks[0], first.blocks[0], 'the first block is the same object');
  assert.equal(second.blocks[1], first.blocks[1], 'so is the second');
  assert.notEqual(second.blocks[2], first.blocks[2], 'the open one is read again');
  const third = parseGrowing(second.next, 'One.\n\nTwo.\n\nThree and more\n\nFour');
  const fourth = parseGrowing(third.next, 'One.\n\nTwo.\n\nThree and more\n\nFour and more');
  assert.equal(fourth.blocks[2], third.blocks[2], 'a block closes when the next one begins after a blank line');
});

test('only the open block is handed to the parser', () => {
  let text = Array.from({ length: 50 }, (_, i) => `Paragraph ${i} with some words in it.`).join('\n\n');
  let state = parseGrowing(null, text).next;
  assert.ok(state.offset > text.length - 80, 'the tail starts at the last block');
  text += ' more words';
  const grown = parseGrowing(state, text);
  assert.equal(grown.blocks.length, 50);
  assert.equal(grown.blocks[49].position.end.offset, text.length);
});

test('a text that is not an extension of the last one starts over', () => {
  const a = parseGrowing(null, 'Alpha.\n\nBeta.\n\nGamma');
  const b = parseGrowing(a.next, 'Other.\n\nText.\n\nHere');
  assert.equal(dump(b.blocks), dump(parseMarkdown('Other.\n\nText.\n\nHere').children));
});

test('a text read before is not read again: the next page that shows it gets the same nodes, as they were, also after a reply grew from them', () => {
  const text = DOCS.lists;
  const first = parseWhole(text);
  const as = dump(first.blocks);
  assert.equal(parseWhole(text), first);
  // one page's copy goes on growing: the other's nodes keep their places
  const grown = parseGrowing(first.next, `${text}\n\nAnd one more.\n\nAnd another.`);
  assert.equal(grown.blocks[0], first.blocks[0], 'a closed block is the same node');
  assert.equal(dump(parseWhole(text).blocks), as);
});

test('the texts read last are kept, up to a bound; a text shown again counts as new', () => {
  const long = (name: string) => `${name} ${'word '.repeat(KEPT_CHARS / 20)}`;
  const a = parseWhole(long('a'));
  const b = parseWhole(long('b'));
  parseWhole(long('c'));
  assert.equal(parseWhole(long('a')), a, 'three of a quarter each fit');
  parseWhole(long('d'));
  assert.equal(parseWhole(long('a')), a, 'shown again meanwhile, so it stays');
  assert.notEqual(parseWhole(long('b')), b, 'the oldest is read again');
  const whole = 'x'.repeat(KEPT_CHARS + 1);
  assert.notEqual(parseWhole(whole), parseWhole(whole), 'one that is longer than all that is kept is not kept');
});
