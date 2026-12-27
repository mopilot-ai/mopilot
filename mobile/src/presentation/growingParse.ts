// The Markdown tree of a reply that grows by appending, parsed in pieces: blocks that a blank line has closed keep their nodes (same objects, same offsets) and only the text from the last open block on is parsed again.
import { parseMarkdown } from '../../../shared/markdownParse.mjs';

export type MdNode = {
  type: string;
  position: { start: { line: number; column: number; offset: number }; end: { line: number; column: number; offset: number } };
  children?: MdNode[];
  [key: string]: unknown;
};

/** What one parse leaves for the next: the text it read, its closed blocks, and where the first open block begins. */
export type GrowingParse = { text: string; closed: MdNode[]; offset: number; line: number };

/** Text that may hold a link reference definition (also inside a quote or a list) or a footnote mark: either reaches across blocks, so the whole text is read. */
const REACHES = /\]:|\[\^/;
const BLANK_LINE = /\n[ \t]*\n/;

/** What a node says of itself, kept for the node's life: a block that a blank line closed keeps its node, so its signature is the same string and compares in one step. */
const signatures = new WeakMap<object, string>();
export function signatureOf(node: MdNode, text: string): string {
  let signature = signatures.get(node);
  if (signature === undefined) {
    signature = `${node.position.start.offset}:${text.slice(node.position.start.offset, node.position.end.offset)}`;
    signatures.set(node, signature);
  }
  return signature;
}

/** Moves a freshly parsed fragment to where it sits in the whole text (the parser gives every node positions of its own). */
function place(node: MdNode, offset: number, line: number) {
  for (const point of [node.position.start, node.position.end]) {
    point.offset += offset;
    point.line += line;
  }
  for (const child of node.children ?? []) place(child, offset, line);
}

/** Where the line that holds `offset` begins. */
const lineStart = (text: string, offset: number) => text.lastIndexOf('\n', offset - 1) + 1;

type Parsed = { blocks: MdNode[]; next: GrowingParse };
/**
 * Whole texts read lately, by the text: a chat that is opened again shows the replies it showed before, and reading their Markdown was a third
 * of the time between the press and the page's first movement. Nothing changes a node once it is parsed (`place` moves fresh ones only), so
 * two pages may share them.
 */
const read = new Map<string, Parsed>();
let characters = 0;
/** How many characters of text are kept in all: about forty long replies, a few megabytes with their nodes. */
export const KEPT_CHARS = 200_000;
/** An account leaving the phone, or a computer removed from it, takes the texts of its chats with it. */
export function forgetTexts() {
  read.clear();
  characters = 0;
}
function keep(text: string, parsed: Parsed): Parsed {
  if (text.length > KEPT_CHARS) return parsed;
  read.set(text, parsed);
  characters += text.length;
  for (const oldest of read.keys()) {
    if (characters <= KEPT_CHARS) break;
    read.delete(oldest);
    characters -= oldest.length;
  }
  return parsed;
}
/** `parseGrowing` of a text with nothing before it, kept for the next page that shows the same text. */
export function parseWhole(text: string): Parsed {
  const known = read.get(text);
  if (!known) return keep(text, parseGrowing(null, text));
  // the newest again, so what is shown often stays
  read.delete(text);
  read.set(text, known);
  return known;
}

/**
 * The top-level blocks of `text`, and what the next parse of the same text grown longer can keep. A block is closed once another block
 * follows it after a blank line: text appended later cannot change it (a list is closed only by a block that a blank line has closed in turn, a reference
 * definition or a footnote is why a text that mentions one is read whole every time). A text that is not an extension of the last one,
 * or holds a lone `\r`, starts over.
 */
export function parseGrowing(previous: GrowingParse | null, text: string): Parsed {
  const resume = previous !== null && text.startsWith(previous.text) && !REACHES.test(text) && !text.includes('\r');
  const base = resume ? previous : { text: '', closed: [], offset: 0, line: 0 };
  const tail = parseMarkdown(base.offset ? text.slice(base.offset) : text) as unknown as MdNode;
  const open = tail.children as MdNode[];
  if (base.offset) for (const node of open) place(node, base.offset, base.line);
  const blocks = base.closed.length ? [...base.closed, ...open] : open;
  // the last block that has a blank line above it and another block before it: everything before it is closed. A list is not closed by the
  // block after it while that block is still the open one: its next characters may make it one more item of the list.
  let split = -1;
  if (!REACHES.test(text) && !text.includes('\r')) {
    for (let i = open.length - 1; i >= 1; i--) {
      if (!BLANK_LINE.test(text.slice(open[i - 1].position.end.offset, open[i].position.start.offset))) continue;
      const continues =
        open[i - 1].type === 'list' &&
        !(i < open.length - 1 && BLANK_LINE.test(text.slice(open[i].position.end.offset, open[i + 1].position.start.offset)));
      if (continues) continue;
      split = i;
      break;
    }
  }
  if (split < 1) return { blocks, next: { text, closed: base.closed, offset: base.offset, line: base.line } };
  const begin = lineStart(text, open[split].position.start.offset);
  return {
    blocks,
    next: { text, closed: [...base.closed, ...open.slice(0, split)], offset: begin, line: open[split].position.start.line - 1 },
  };
}
