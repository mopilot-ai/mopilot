// File references in prompt text, one scanner for the window (composer chips, bubble links) and the harness adapters:
//   `@path`            a word after `@`, ends at a space or a full-width sentence mark (what the @ menu inserts);
//   `@"path with space"`  the quoted form for a name holding whitespace (Claude Code reads `@"…"` itself);
//   `[label](path)`    a markdown link to a file (ChatGPT's form, which the Codex adapter sends; read back in a bubble).
// Which words count as a file follows Claude Desktop's rules: at a word start, trailing punctuation trimmed, an extension
// required, a bare name only with a known type, and never inside a markdown link.
import { filePreviewKind, previewExtension } from './filePreview.mjs';

/** Sentence marks that end a path on either side: Chinese runs on without spaces (`看，@notes.md。还有`). */
const MARKS = '\\u3001\\u3002\\uFF0C\\uFF1B\\uFF1A\\uFF01\\uFF1F';
const AT = new RegExp(`(?<=^|[\\s${MARKS}])@(?:"([^"\\n]+)"|(?!")([^\\s\`${MARKS}]+))`, 'g');
/** A sentence's punctuation after the path, Chinese and Japanese included (Claude's app trims the same). */
const TRAILING = new RegExp(`[.,;:!?'"${MARKS}\\u2026]+$`);
/** A markdown link, its target allowed to hold spaces and escaped characters: an `@` inside one belongs to the link. */
const LINK = /\[((?:\\.|[^\]\\\n])*)\]\(((?:\\.|[^)\\\n])+)\)/g;
/** A last segment with an extension that starts with a letter: `v1.2` and `@3.5` are not files. */
const EXTENSION = /\.[a-z][^/]*$/i;
/** Text files no viewer claims, still named bare often enough. */
const PLAIN = new Set(['txt', 'log', 'ini', 'cfg', 'conf', 'env', 'lock', 'rtf', 'jsonl', 'ipynb', 'plist', 'zip', 'gz', 'tgz']);
/** Source and markup types people name bare (the window adds every language its highlighter knows). */
const SOURCE = new Set(
  'ts tsx js jsx mjs cjs py rs go rb java kt swift c h cc cpp hpp cs m json yaml yml toml md mdx css scss html sh sql xml vue svelte'.split(
    ' ',
  ),
);
/** Past this a word is not a path; past that many a text is not a prompt that names files. */
const MAX_PATH = 1024;
const MAX_MENTIONS = 256;

/** A file type people name bare (`@notes.md`, `@Design.pdf`), so `@john.doe` stays a name. */
export function defaultKnown(/** @type {string} */ path) {
  const ext = previewExtension(path);
  return filePreviewKind(path) !== 'source' || PLAIN.has(ext) || SOURCE.has(ext);
}

/** The path without the punctuation that ends its sentence, and without a `)` it never opened. */
function trimmed(/** @type {string} */ word) {
  let path = word.replace(TRAILING, '');
  while (path.endsWith(')') && path.split(')').length > path.split('(').length) path = path.slice(0, -1).replace(TRAILING, '');
  return path;
}

/**
 * Whether a word after `@` (or a link's target) names a file, or a folder written with its trailing `/` as the @ menu inserts one.
 * @param {string} path
 * @param {(path: string) => boolean} [known]
 */
export function fileMentionPath(path, known = defaultKnown) {
  // a web address stays the bubble's URL link
  if (!path || path.length > MAX_PATH || /^[a-z][\w+.-]*:\/\//i.test(path)) return false;
  const normalized = path.replaceAll('\\', '/');
  if (normalized.endsWith('/')) return normalized.length > 1;
  if (!EXTENSION.test(normalized)) return false;
  // a bare name needs a known type; a path with a folder or a dotfile reads as a file already
  return normalized.includes('/') || normalized.startsWith('.') || known(normalized);
}

/**
 * The file references in a text, in order.
 * @param {string} text
 * @param {{ known?: (path: string) => boolean, links?: boolean }} [o] links: read `[label](path)` too (a bubble, not a draft)
 * @returns {{ start: number, end: number, token: string, path: string, label?: string }[]}
 */
export function scanFileMentions(text, { known = defaultKnown, links = false } = {}) {
  if (!text.includes('@') && !(links && text.includes(']('))) return [];
  const spans = text.includes('](') ? [...text.matchAll(LINK)] : [];
  const out = [];
  if (links)
    for (const m of spans) {
      const path = m[2].replace(/\\(.)/g, '$1');
      if (fileMentionPath(path, known))
        out.push({ start: m.index, end: m.index + m[0].length, token: m[0], path, label: m[1].replace(/\\(.)/g, '$1') });
    }
  for (const m of text.matchAll(AT)) {
    if (spans.some((l) => m.index >= l.index && m.index < l.index + l[0].length)) continue;
    const path = m[1] ?? trimmed(m[2]);
    if (!fileMentionPath(path, known)) continue;
    out.push({
      start: m.index,
      end: m.index + (m[1] === undefined ? 1 + path.length : m[0].length),
      token: m[1] === undefined ? `@${path}` : m[0],
      path,
    });
  }
  out.sort((a, b) => a.start - b.start);
  return out.slice(0, MAX_MENTIONS);
}

/** The text a draft holds for a path the @ menu picked (a folder gets its `/`): `@path`, or `@"path"` when the name holds whitespace. */
export function mentionToken(/** @type {string} */ path, isDir = false) {
  if (isDir) path += '/';
  return /\s/.test(path) || path.includes('"') ? `@"${path.replaceAll('"', '')}"` : `@${path}`;
}

/** A path's last segment (a folder's name without its slash). */
export function mentionLabel(/** @type {string} */ path) {
  const normalized = path.replaceAll('\\', '/').replace(/\/+$/, '');
  return normalized.slice(normalized.lastIndexOf('/') + 1);
}

/** A markdown link: `)` and `\` escaped in the target, brackets in the label, no URL-encoding, so spaces and Chinese stay literal. */
export function fileLink(/** @type {string} */ label, /** @type {string} */ path) {
  return `[${label.replace(/[\\[\]]/g, '\\$&')}](${path.replace(/[\\)]/g, '\\$&')})`;
}

/**
 * The text with each `@` file reference as a markdown link (ChatGPT's form), and the files it names in order (a link
 * already there included).
 * @param {string} text
 * @returns {{ text: string, files: { label: string, path: string }[] }}
 */
export function withFileLinks(text) {
  let out = '';
  let at = 0;
  const files = [];
  for (const m of scanFileMentions(text, { links: true })) {
    const label = m.label ?? mentionLabel(m.path);
    files.push({ label, path: m.path });
    if (m.label !== undefined) continue;
    out += text.slice(at, m.start) + fileLink(label, m.path);
    at = m.end;
  }
  return { text: at ? out + text.slice(at) : text, files };
}
