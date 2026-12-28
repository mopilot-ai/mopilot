// One file-format decision shared by the file viewer, bounded binary reads and local media transport.
import { ownTable } from './ownTable.mjs';

const MEDIA = ownTable({
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  ico: 'image/x-icon',
  bmp: 'image/bmp',
  avif: 'image/avif',
  mp4: 'video/mp4',
  mov: 'video/mp4',
  m4v: 'video/mp4',
  webm: 'video/webm',
  ogv: 'video/ogg',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  wav: 'audio/wav',
  flac: 'audio/flac',
  opus: 'audio/ogg',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
});

/** A terminal extension, independent of host OS and never taken from a folder name. */
export function previewExtension(path) {
  return /\.([^./\\]+)$/.exec(path)?.[1].toLowerCase() ?? '';
}

export function previewMediaType(path) {
  return MEDIA[previewExtension(path)] ?? null;
}

const KINDS = ownTable({
  pdf: 'pdf',
  html: 'html',
  htm: 'html',
  csv: 'table',
  tsv: 'table',
  xlsx: 'workbook',
  xls: 'workbook',
  ods: 'workbook',
  docx: 'word',
  pptx: 'slides',
  doc: 'legacy',
  ppt: 'legacy',
  ipynb: 'notebook',
  sqlite: 'database',
  sqlite3: 'database',
  db: 'database',
  db3: 'database',
  epub: 'book',
  rtf: 'rich',
  odt: 'rich',
});

/** @returns {'image'|'audio'|'video'|'pdf'|'html'|'canvas'|'table'|'workbook'|'word'|'slides'|'legacy'|'notebook'|'database'|'book'|'rich'|'source'} */
export function filePreviewKind(path) {
  if (/\.canvas\.tsx$/i.test(path)) return 'canvas';
  const mime = previewMediaType(path);
  if (mime) return mime.split('/')[0];
  return KINDS[previewExtension(path)] ?? 'source';
}

/** Source and documents (with no preview here) that their default app only reads, on every system. */
const READ = new Set(
  (
    'avi c cc cpp css diff go h heic heif hpp ini java json jsonl key kt log m markdown md mkv mm numbers odp pages patch rs scss ' +
    'sql swift tif tiff toml ts tsx txt xml yaml yml'
  ).split(' '),
);

/**
 * Whether opening the file in its default app only shows it. A script, a program, an installer or a name with no known
 * extension may run instead, so this lists what is safe, not what is not.
 */
export function opensToRead(path) {
  const kind = filePreviewKind(path);
  return (kind !== 'source' && kind !== 'canvas') || READ.has(previewExtension(path));
}

const BINARY = ['pdf', 'workbook', 'word', 'slides', 'legacy', 'database', 'book', 'rich'];

export function isBinaryPreviewPath(path) {
  return BINARY.includes(filePreviewKind(path));
}
