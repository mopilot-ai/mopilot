// A question's words with inline Markdown only (code, bold, italic, strikethrough, a link as its text), for the question cards of the app and the phone and, without the marks, for every other place that shows a question.
import { parseMarkdown } from './markdownParse.mjs';

/** @typedef {import('./questionText.d.mts').QuestionPart} QuestionPart */

/** @type {Record<string, 'strong' | 'em' | 'del'>} */
const MARKS = { strong: 'strong', emphasis: 'em', delete: 'del' };
/** Put before each line: a word and a space, so a line that starts "1.", "#", "-" or ">" is read as words, never as a block. */
const LEAD = '\u2060 ';

/** @param {any} node @returns {QuestionPart[]} */
function inline(node) {
  if (node.type === 'inlineCode') return [{ code: node.value }];
  if (node.type === 'image') return [node.alt];
  // text, and HTML as the agent wrote it
  if (node.value !== undefined) return [node.value];
  const parts = node.children.flatMap(inline);
  const mark = MARKS[node.type];
  return mark ? [{ mark, parts }] : parts;
}

/** @param {string} text @returns {QuestionPart[]} */
export function questionParts(text) {
  return text.split('\n').flatMap((line, at) => {
    const parts = inline(parseMarkdown(LEAD + line));
    parts[0] = /** @type {string} */ (parts[0]).slice(LEAD.length);
    return at ? ['\n', ...parts] : parts;
  });
}

/** @param {QuestionPart} part @returns {string} */
const words = (part) => (typeof part === 'string' ? part : 'code' in part ? part.code : part.parts.map(words).join(''));

/** The same words without the marks: an accessible name, an answered question, a title. @param {string} text */
export const plainQuestion = (text) => questionParts(text).map(words).join('');
