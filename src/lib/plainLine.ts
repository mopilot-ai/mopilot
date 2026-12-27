// One line of plain words from a text that may be Markdown (a worker's report, a question it asks): the marks go, the words stay, read with the app's own Markdown parser.
import { parseMarkdown } from '../../shared/markdownParse.mjs';

type Node = { type: string; value?: string; alt?: string | null; children?: Node[] };

/** The words of a node: code, text and HTML as written, a line break as a space, a link by its text, an image by its description. */
function words(node: Node): string {
  if (node.type === 'break') return ' ';
  // text, code and inline HTML ("Fix <Foo> rendering"): every node with a value of its own reads as written
  if (node.value !== undefined) return node.value;
  if (node.type === 'image') return node.alt as string;
  const parts = (node.children ?? []).map(words);
  // blocks (paragraphs, list items, headings) read one after another
  return parts.join(node.type === 'root' || node.type === 'list' || node.type === 'listItem' || node.type === 'blockquote' ? ' ' : '');
}

/** `text` as one line of plain words: backticks, asterisks, heading, list and quote marks gone, runs of blanks one space. */
export function plainLine(text: string): string {
  if (!text) return '';
  return words(parseMarkdown(text) as Node)
    .replace(/\s+/g, ' ')
    .trim();
}
