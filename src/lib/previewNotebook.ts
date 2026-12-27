// A Jupyter notebook (nbformat 4) read as cells and outputs that can be shown without running anything.
import { stripAnsi } from '../../shared/ansiText.mjs';
import { prefixUnits } from '../../shared/textPrefix.mjs';

export const NOTEBOOK_OUTPUTS = 50;
export const NOTEBOOK_OUTPUT_CHARS = 20_000;
export const NOTEBOOK_PICTURE_BYTES = 5 * 1024 * 1024;
/** Markup past this is not parsed: it may hold pictures, so it is far above what of its words is shown. */
export const NOTEBOOK_HTML_CHARS = NOTEBOOK_PICTURE_BYTES;
export const NOTEBOOK_MARKDOWN_CHARS = 50_000;
const EMPHASIS_MARKS = 5_000;
/** A line that opens 50 quotes or lists inside each other. */
const DEEP_LINE = /^(?:[ \t]*(?:>|[-+*](?=[ \t])|\d{1,9}[.)](?=[ \t]))){50}/m;

/** A picture written into the text itself, `![a](data:image/png;base64,…)` or `[a]: <data:image/png;base64,…>`: one long word that costs little. */
const INLINE_PICTURE = /(\]\(|\]:[ \t]*)<?data:image\/[\w.+-]+;base64,[A-Za-z0-9+/=]+/gi;
const TABLE_CELLS = 20_000;

/** About how many cells its tables lay out: a short row is filled up to the width of its heading. */
function tableCells(text: string) {
  let cells = 0;
  let columns = 0;
  for (const line of text.split(/\r\n|\r|\n/)) {
    if (!line.trim()) columns = 0;
    else if (/^[ \t>|:-]+$/.test(line) && line.includes('-')) columns = Math.max(columns, line.split('|').length - 1);
    cells += columns;
  }
  return cells;
}

/** Markdown that is too long, nested or wide to lay out without stalling or overflowing; it reads as plain text. */
export function tooComplex(text: string) {
  if (text.length > NOTEBOOK_HTML_CHARS) return true;
  const words = text.replace(INLINE_PICTURE, '$1');
  return (
    words.length > NOTEBOOK_MARKDOWN_CHARS ||
    DEEP_LINE.test(words) ||
    (words.match(/[*_]/g)?.length ?? 0) > EMPHASIS_MARKS ||
    tableCells(words) > TABLE_CELLS
  );
}

export type NotebookOutput =
  | { kind: 'picture'; src: string | null }
  /** `fallback` is shown when nothing of the markup can be */
  | { kind: 'html'; text: string; fallback: NotebookOutput | null }
  | { kind: 'markdown' | 'latex' | 'text'; text: string; tone?: 'error' | 'stderr' }
  | { kind: 'notice'; text: string };

export type NotebookCell = {
  type: 'code' | 'markdown' | 'raw';
  source: string;
  count: number | null;
  outputs: NotebookOutput[];
  /** outputs past the limit */
  more: number;
  /** pictures a Markdown cell carries itself, by name, as data: URLs */
  attachments: Map<string, string>;
};

export type Notebook = { language: string; cells: NotebookCell[] };

type Json = Record<string, unknown>;

const record = (value: unknown): Json => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {});
/** A notebook writes long text as a list of lines. */
const joined = (value: unknown): string =>
  typeof value === 'string' ? value : Array.isArray(value) ? value.filter((v) => typeof v === 'string').join('') : '';

const clip = (text: string) =>
  text.length > NOTEBOOK_OUTPUT_CHARS ? `${prefixUnits(text, NOTEBOOK_OUTPUT_CHARS)}\n… (output cut here)` : text;

/** A base64 picture as a data: URL; null when it is not one or is over the limit. */
function pictureUrl(mime: string, value: unknown): string | null {
  const data = joined(value).replace(/\s+/g, '');
  if (data.length * 0.75 > NOTEBOOK_PICTURE_BYTES || !/^[A-Za-z0-9+/]+=*$/.test(data)) return null;
  return `data:${mime};base64,${data}`;
}

/** Drawn as an <img>, where an SVG runs no script and loads nothing. */
function svgUrl(value: unknown): string | null {
  const svg = joined(value);
  if (!svg.trim() || svg.length > NOTEBOOK_PICTURE_BYTES) return null;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

const notice = (text: string): NotebookOutput => ({ kind: 'notice', text });
const needsNotebook = () => notice('This output needs a running notebook.');

function rich(data: Json): NotebookOutput | null {
  for (const mime of ['image/png', 'image/jpeg', 'image/gif'])
    if (data[mime] !== undefined) return { kind: 'picture', src: pictureUrl(mime, data[mime]) };
  if (data['image/svg+xml'] !== undefined) return { kind: 'picture', src: svgUrl(data['image/svg+xml']) };
  const html = joined(data['text/html']);
  if (!html.trim()) return written(data);
  if (html.length > NOTEBOOK_HTML_CHARS) return written(data) ?? notice('This output is too large to show.');
  return { kind: 'html', text: html, fallback: written(data) ?? (/<script/i.test(html) ? needsNotebook() : null) };
}

/** What a bundle says besides pictures and markup. */
function written(data: Json): NotebookOutput | null {
  for (const [mime, kind] of [
    ['text/markdown', 'markdown'],
    ['text/latex', 'latex'],
  ] as const) {
    const text = joined(data[mime]);
    if (text.trim()) return { kind, text: clip(text) };
  }
  const json = data['application/json'] === undefined ? null : pretty(data['application/json']);
  if (json !== null) return { kind: 'text', text: clip(json) };
  const plain = joined(data['text/plain']);
  if (plain) return { kind: 'text', text: clip(stripAnsi(plain)) };
  const live = Object.keys(data).some((mime) => /javascript|jupyter\.widget|vnd\.(plotly|vega|bokehjs|holoviews)/.test(mime));
  return live ? needsNotebook() : null;
}

/** null for JSON nested too deep to write out. */
function pretty(value: unknown): string | null {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return null;
  }
}

function output(raw: unknown): NotebookOutput | null {
  const out = record(raw);
  if (out.output_type === 'stream') {
    const text = clip(stripAnsi(joined(out.text)));
    return { kind: 'text', text, tone: out.name === 'stderr' ? 'stderr' : undefined };
  }
  if (out.output_type === 'error') {
    const trace = Array.isArray(out.traceback) ? out.traceback.join('\n') : '';
    const text = trace || `${String(out.ename ?? 'Error')}: ${String(out.evalue ?? '')}`;
    return { kind: 'text', text: clip(stripAnsi(text)), tone: 'error' };
  }
  return rich(record(out.data));
}

function attachments(raw: unknown) {
  const out = new Map<string, string>();
  for (const [name, bundle] of Object.entries(record(raw))) {
    for (const [mime, data] of Object.entries(record(bundle))) {
      const url = /^image\/(png|jpeg|gif|webp)$/.test(mime) ? pictureUrl(mime, data) : null;
      if (url) out.set(name, url);
    }
  }
  return out;
}

function cell(raw: unknown): NotebookCell {
  const c = record(raw);
  const all = Array.isArray(c.outputs) ? c.outputs : [];
  return {
    type: c.cell_type === 'code' || c.cell_type === 'markdown' ? c.cell_type : 'raw',
    source: joined(c.source),
    count: typeof c.execution_count === 'number' ? c.execution_count : null,
    outputs: all
      .slice(0, NOTEBOOK_OUTPUTS)
      .map(output)
      .filter((o) => o !== null),
    more: Math.max(0, all.length - NOTEBOOK_OUTPUTS),
    attachments: attachments(c.attachments),
  };
}

/** 'older' for a format before nbformat 4; throws on text that is not a whole notebook. */
export function parseNotebook(text: string): Notebook | 'older' {
  const book = record(JSON.parse(text));
  if (typeof book.nbformat === 'number' && book.nbformat < 4) return 'older';
  if (!Array.isArray(book.cells)) throw new Error('Not a notebook.');
  const metadata = record(book.metadata);
  const language = record(metadata.language_info).name ?? record(metadata.kernelspec).language;
  return { language: typeof language === 'string' ? language : 'python', cells: book.cells.map(cell) };
}
