// The file-type table behind every file mention's icon (picker row, composer chip, bubble chip, reply path link): path -> kind.

export type FileKind =
  | 'folder'
  | 'html'
  | 'typescript'
  | 'react'
  | 'javascript'
  | 'python'
  | 'rust'
  | 'css'
  | 'code'
  | 'json'
  | 'markdown'
  | 'pdf'
  | 'image'
  | 'spreadsheet'
  | 'word'
  | 'slides'
  | 'notebook'
  | 'shell'
  | 'config'
  | 'archive'
  | 'build'
  | 'hash'
  | 'text'
  | 'file';

const BY_EXT: Record<string, FileKind> = {};
function add(kind: FileKind, exts: string) {
  for (const e of exts.split(' ')) BY_EXT[e] = kind;
}
add('html', 'html htm');
add('typescript', 'ts mts cts');
add('react', 'tsx jsx');
add('javascript', 'js mjs cjs');
add('python', 'py pyw');
add('rust', 'rs');
add('css', 'css scss less sass');
add('code', 'java php hs c cc cpp cxx h hh hpp rb go kt swift m mm cs sql lua dart vue svelte');
add('json', 'json jsonc json5');
add('markdown', 'md mdx markdown mkd mdown');
add('pdf', 'pdf');
add('image', 'png jpg jpeg gif webp bmp svg ico heic avif');
add('spreadsheet', 'csv tsv xls xlsm xlsx');
add('word', 'doc docx');
add('slides', 'ppt pptx');
add('notebook', 'ipynb');
add('shell', 'sh bash zsh fish ps1');
add('config', 'yaml yml toml ini cfg conf env dotenv plist xml');
add('archive', 'zip gz tgz tar bz2 xz 7z rar');
add('build', 'gradle bazel bzl ninja mk');
add('hash', 'sha sha1 sha256 md5 checksum sum');
add('text', 'txt log rtf lock gitignore');

/** Names with no extension (or a dotfile) that still say what they are, lower-cased. */
const BY_NAME: Record<string, FileKind> = {
  dockerfile: 'shell',
  makefile: 'build',
  '.env': 'config',
  '.gitignore': 'text',
};

/** The last segment of a path, without a trailing `/` (a folder's name). */
export function fileBaseName(path: string) {
  const trimmed = path.length > 1 ? path.replace(/\/+$/, '') : path;
  return trimmed.slice(trimmed.lastIndexOf('/') + 1) || trimmed;
}

/** The kind a path reads as: a trailing `/` (or `isDir`) is a folder, else its name, else its extension, else a plain file. */
export function fileKind(path: string, isDir = false): FileKind {
  if (isDir || path.endsWith('/')) return 'folder';
  const name = fileBaseName(path).toLowerCase();
  const byName = BY_NAME[name];
  if (byName) return byName;
  const dot = name.lastIndexOf('.');
  return (dot > 0 ? BY_EXT[name.slice(dot + 1)] : undefined) ?? 'file';
}
