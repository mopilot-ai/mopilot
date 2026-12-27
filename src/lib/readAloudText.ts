// What "Read aloud" says for a drawn reply: its paragraphs as the screen shows them (no marks, code blocks or addresses), cut into pieces short enough for the system voice.

/** What gets marked and read, in the order of the page. */
const BLOCKS = 'p, li, h1, h2, h3, h4, h5, h6, tr, .code-block, pre, .md-visualization';
/** Inside a paragraph, what is not its words (nested blocks are read on their own). */
const SKIP =
  'ul, ol, p, pre, table, .code-block, .md-visualization, .katex, .code-header, sup.md-annotation, button:not(.md-chat-link), img, svg';
const CODE = '.code-block, pre';
/** An address ends before Chinese, Japanese or Korean words and marks written right after it. */
const ADDRESS = /\b(?:https?:\/\/|www\.)[^\s<>"'()\u3000-\u30ff\u3400-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uff65]+/g;

export const spokenBlocks = (root: Element): Element[] =>
  [...root.querySelectorAll(BLOCKS)].filter(
    (el) => !el.parentElement?.closest('.code-block, .md-visualization') && !(el.tagName === 'LI' && el.querySelector(':scope > p')),
  );

function textOf(node: Node): string {
  if (node.nodeType === 3) return node.textContent as string;
  const el = node as Element;
  return [...el.childNodes]
    .map((child) => (child.nodeType === 1 && (child as Element).matches(SKIP) ? ' ' : textOf(child)))
    .join(el.tagName === 'TR' ? ', ' : '');
}

const HAN = /[\u3040-\u30ff\u3400-\u9fff]/;
/** Chromium stops an utterance after about 15 seconds: a piece is one sentence, and a long one is cut at a comma or a space. */
const limit = (text: string) => (HAN.test(text) ? 60 : 160);

function cut(sentence: string): string[] {
  const max = limit(sentence);
  const out: string[] = [];
  let rest = sentence.trim();
  while (rest.length > max) {
    const head = rest.slice(0, max);
    const at = Math.max(...[', ', '; ', ': ', '\uff0c', '\u3001', '\uff1b', '\uff1a', ' '].map((mark) => head.lastIndexOf(mark)));
    const end = at > 0 ? at + 1 : max;
    out.push(rest.slice(0, end).trim());
    rest = rest.slice(end).trim();
  }
  if (rest) out.push(rest);
  return out;
}

/** The sentences of one paragraph; Chinese and Japanese ones end at their own marks. */
export function sentences(text: string): string[] {
  const words = text.replace(ADDRESS, '').replace(/\s+/g, ' ').trim();
  return [...new Intl.Segmenter(undefined, { granularity: 'sentence' }).segment(words)].flatMap((s) => cut(s.segment));
}

/** The voice's language for a piece read by the system's default voice; nothing for a text the default already reads. */
export const spokenLang = (text: string): string | null => (/[\u3040-\u30ff]/.test(text) ? 'ja-JP' : HAN.test(text) ? 'zh-CN' : null);

export type Spoken = { block: number; text: string } | { block: number; pause: true };

export function spokenPieces(root: Element): Spoken[] {
  return spokenBlocks(root).flatMap((el, block): Spoken[] =>
    el.matches(CODE)
      ? [{ block, pause: true }]
      : el.matches('.md-visualization')
        ? []
        : sentences(textOf(el)).map((text) => ({ block, text })),
  );
}
