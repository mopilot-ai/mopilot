// Code navigation's lookup, with no editor or bridge of its own: which languages it reads, the word at the caret, and the order in which a definition or the references are found (server, the file's locals, parsed declarations, text matches).

import { noteIgnored } from './ignored';
import { followImports, importSources, moduleBindings, namedBy } from './codeNavImports';
import { declarationPattern, extensionOf, FAMILIES, familyOf } from './codeNavLanguages';
import { dirname, fileName, isUnder, joinPath } from './paths';

export { importSources, moduleSources } from './codeNavImports';
export * from './codeNavLanguages';

export type SymbolKind = 'function' | 'method' | 'class' | 'type' | 'interface' | 'enum' | 'value' | 'heading';

/** A declaration in a text: `column` and `from` point at its name; a local is visible in `scope` only. */
export type Decl = {
  name: string;
  kind: SymbolKind;
  from: number;
  line: number;
  column: number;
  depth: number;
  local: boolean;
  scope?: [number, number];
  /** a method or property: written `x.name`, never by its bare name */
  member?: boolean;
};
export type ParsedFile = { decls: Decl[]; isCode: (offset: number) => boolean };

const WORD = /[\p{L}\p{N}_$]/u;

/** The identifier at or just before `offset`, with where it starts; null when there is none. */
export function wordAt(text: string, offset: number): { word: string; from: number } | null {
  let from = offset;
  let to = offset;
  while (from > 0 && WORD.test(text[from - 1])) from--;
  while (to < text.length && WORD.test(text[to])) to++;
  // PHP's `$name` is declared as `name`
  if (text[from] === '$') from++;
  const word = text.slice(from, to);
  return word && !/^\d/.test(word) ? { word, from } : null;
}

/** Whether the word at `from` is a member of something (`a.word`, `a?.word`, `a->word`). */
export const isMember = (text: string, from: number) => /(?:[^.]|^)\.\s*$|->\s*$/.test(text.slice(Math.max(0, from - 80), from));

export type NavHit = { path: string; line: number; column: number; text: string };
export type NavResult = {
  title: string;
  word: string;
  hits: NavHit[];
  /** the result opened at once */
  jump?: NavHit;
  /** what an empty list says */
  empty?: string;
  more?: boolean;
  note?: string;
};
export type Location = { path: string; line: number; column: number };
export type LookupKind = 'definition' | 'references';

export type NavDeps = {
  search: (
    root: string,
    query: string,
    opts: { extensions: string[]; word?: boolean; regex?: boolean; limit: number; lane: string },
  ) => Promise<{ matches: { path: string }[]; truncated: boolean }>;
  /** a file's text: its unsaved edit, else what is on disk */
  read: (path: string) => Promise<string | null>;
  parse: (path: string, text: string) => Promise<ParsedFile | null>;
  server?: (kind: LookupKind) => Promise<Location[] | null>;
  /** the paths with unsaved edits */
  drafts: () => string[];
  /** false once nobody waits for the answer */
  alive: () => boolean;
};

export type NavAsk = {
  /** the folder searched, or null for this file alone */
  root: string | null;
  path: string;
  /** the open file's text as the editor holds it, with \n endings */
  text: string;
  offset: number;
};

export const MAX_FILE_CHARS = 400_000;
export const MAX_FILES = 40;
export const MAX_ROWS = 200;
export const ONE_FILE_NOTE = 'Open a project folder to search other files.';
const SEARCH_LIMIT = 1000;

const lineStarts = (text: string) => {
  const starts = [0];
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) starts.push(i + 1);
  return starts;
};

/** The 1-based line and 0-based column of `offset`. */
export function placeAt(text: string, offset: number): { line: number; column: number } {
  const before = text.slice(0, offset);
  const line = before.split('\n').length;
  return { line, column: offset - before.lastIndexOf('\n') - 1 };
}

const hitAt = (path: string, lines: string[], line: number, column: number): NavHit => ({
  path,
  line,
  column,
  text: (lines[line - 1] ?? '').trim().slice(0, 300),
});

const relative = (path: string, root: string) => (path.startsWith(root) ? path.slice(root.length) : path).replace(/\\/g, '/');
const LAST =
  /(^|\/)(tests?|__tests__|specs?|e2e|fixtures|__mocks__|dist|build|vendor|out|generated|__generated__|node_modules)\/|[._](test|spec|generated)\.|_test\./i;

/** The open file first, then its folder, then the rest; tests and built or vendored files last. */
export function rankOf(path: string, open: string, root: string): number {
  if (path === open) return 0;
  if (LAST.test(relative(path, root))) return 3;
  return dirname(path) === dirname(open) ? 1 : 2;
}

type Loaded = { path: string; text: string; lines: string[]; parsed: ParsedFile | null };

/** A file's text, or null for one that cannot be read: it is then no part of the answer. */
async function readable(deps: NavDeps, path: string): Promise<string | null> {
  try {
    return await deps.read(path);
  } catch (error) {
    noteIgnored('read a file for code navigation', error);
    return null;
  }
}

async function load(deps: NavDeps, path: string): Promise<Loaded | null> {
  const raw = await readable(deps, path);
  if (raw == null || raw.length > MAX_FILE_CHARS || raw.includes('\0')) return null;
  const text = raw.replace(/\r\n/g, '\n');
  return { path, text, lines: text.split('\n'), parsed: await deps.parse(path, text) };
}

/** The files to read for `word`, best first: the open one, unsaved ones and what the search found. */
async function candidates(deps: NavDeps, ask: NavAsk, pattern: { query: string; regex?: boolean; word?: boolean; extensions: string[] }) {
  const found = new Set<string>([ask.path]);
  let truncated = false;
  if (ask.root) {
    const { query, ...opts } = pattern;
    const root = ask.root;
    const result = await deps.search(root, query, { ...opts, limit: SEARCH_LIMIT, lane: 'code-nav' });
    truncated = result.truncated;
    for (const m of result.matches) found.add(joinPath(root, m.path));
    for (const path of deps.drafts()) if (isUnder(path, root) && pattern.extensions.includes(extensionOf(path))) found.add(path);
  }
  const root = ask.root ?? dirname(ask.path);
  const sorted = [...found].sort((a, b) => rankOf(a, ask.path, root) - rankOf(b, ask.path, root) || a.localeCompare(b));
  return { files: sorted.slice(0, MAX_FILES), more: truncated || sorted.length > MAX_FILES };
}

/** The word's places in code in one file, one a line, except at `skip`. */
function occurrences(file: Loaded, word: string, skip: number, limit: number): NavHit[] {
  const hits: NavHit[] = [];
  const starts = lineStarts(file.text);
  // `$` is part of a name in JavaScript; a shell's `$A$B` is two names
  const after = familyOf(file.path) === 'js' ? '$' : '';
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}_])${word.replace(/\$/g, '\\$')}(?![\\p{L}\\p{N}_${after}])`, 'gu');
  let line = 0;
  let last = -1;
  for (const m of file.text.matchAll(pattern)) {
    const at = m.index;
    while (line + 1 < starts.length && starts[line + 1] <= at) line++;
    if (at === skip || line === last || file.parsed?.isCode(at) === false) continue;
    last = line;
    hits.push(hitAt(file.path, file.lines, line + 1, at - starts[line]));
    if (hits.length >= limit) break;
  }
  return hits;
}

async function textMatches(
  deps: NavDeps,
  ask: NavAsk,
  open: Loaded,
  word: string,
  extensions: string[],
  skip: number,
): Promise<{ hits: NavHit[]; more: boolean } | null> {
  const { files, more } = await candidates(deps, ask, { query: word, word: true, extensions });
  const hits: NavHit[] = [];
  let cut = more;
  for (const path of files) {
    if (!deps.alive()) return null;
    const file = path === ask.path ? open : await load(deps, path);
    if (!file) continue;
    hits.push(...occurrences(file, word, path === ask.path ? skip : -1, MAX_ROWS + 1 - hits.length));
    if (hits.length > MAX_ROWS) {
      cut = true;
      break;
    }
  }
  return { hits: hits.slice(0, MAX_ROWS), more: cut };
}

async function serverHits(deps: NavDeps, ask: NavAsk, open: Loaded, kind: LookupKind): Promise<NavHit[] | null> {
  const places = await deps.server?.(kind);
  if (!places?.length) return null;
  const lines = new Map<string, string[]>([[ask.path, open.lines]]);
  const hits: NavHit[] = [];
  for (const place of places.slice(0, MAX_ROWS)) {
    if (!lines.has(place.path)) lines.set(place.path, (await readable(deps, place.path))?.split('\n') ?? []);
    hits.push(hitAt(place.path, lines.get(place.path)!, place.line, place.column));
  }
  return hits;
}

/** The definition of, or references to, the word at the caret; null when nobody waits any more. */
export async function lookup(kind: LookupKind, ask: NavAsk, deps: NavDeps): Promise<NavResult | null> {
  const at = wordAt(ask.text, ask.offset);
  const nothing = kind === 'definition' ? 'No definition found' : 'No other references found';
  if (!at) return { title: 'Results', word: '', hits: [], empty: nothing };
  const { word, from } = at;
  const family = familyOf(ask.path);
  const extensions = family ? FAMILIES[family] : [extensionOf(ask.path)].filter(Boolean);
  const open: Loaded = { path: ask.path, text: ask.text, lines: ask.text.split('\n'), parsed: await deps.parse(ask.path, ask.text) };
  const note = ask.root ? undefined : ONE_FILE_NOTE;
  const caret = placeAt(ask.text, from);
  const atCaret = (h: NavHit) => h.path === ask.path && h.line === caret.line && h.column === caret.column;

  const references = async (): Promise<NavResult | null> => {
    const title = `References to ${word}`;
    let found: { hits: NavHit[]; more: boolean } | null;
    const server = await serverHits(deps, ask, open, 'references');
    if (server) found = { hits: server.length === 1 && atCaret(server[0]) ? [] : server, more: false };
    else found = await textMatches(deps, ask, open, word, extensions, from);
    if (!found || !deps.alive()) return null;
    const { hits, more } = found;
    if (!hits.length) return { title, word, hits, empty: 'No other references found', note };
    return { title, word, hits, more, note, jump: hits.length === 1 && !more ? hits[0] : undefined };
  };
  if (kind === 'references') return references();

  const title = `Definitions of ${word}`;
  const member = isMember(ask.text, from);
  // JavaScript and Python never reach a member by its bare name (a Vue template does), nor the reverse
  const strict = (family === 'js' && extensionOf(ask.path) !== 'vue') || family === 'py';
  /** the found declarations that are members, and those that are not */
  const members = new Set<NavHit>();
  const doubtful = (hit: NavHit) => strict && members.has(hit) !== member;
  /** the local or parameter of the open file that `name` means at the caret */
  const localOf = (name: string) =>
    (open.parsed?.decls ?? [])
      .filter((d) => d.local && d.name === name && d.scope![0] <= from && from <= d.scope![1])
      // the innermost scope, and in it the last declaration before the caret
      .sort((a, b) => a.scope![1] - a.scope![0] - (b.scope![1] - b.scope![0]) || Math.abs(from - a.from) - Math.abs(from - b.from))[0];
  /** the imports that make the word before the dot a module: it stands alone, and no local or parameter hides it */
  const modulesBeforeDot = () => {
    const before = ask.text.slice(Math.max(0, from - 80), from);
    const found = /([\p{L}\p{N}_$]+)\s*\??\.\s*$/u.exec(before);
    if (!found || isMember(ask.text, from - before.length + found.index)) return [];
    const local = localOf(found[1]);
    if (local && !/\b(?:require|import)\s*\(/.test(open.lines[local.line - 1])) return [];
    return moduleBindings(ask.path, ask.text, found[1]);
  };
  const modules = member ? modulesBeforeDot() : [];
  /** `module.word` is another file's own declaration: the file the import names goes first, there also with a member of the object it exports */
  const ofModule = (hits: NavHit[]) => {
    const own = hits.filter((h) => !members.has(h) && h.path !== ask.path);
    const named = own.filter((h) => modules.some((m) => namedBy(h.path, m)));
    const inObject = hits.filter((h) => members.has(h) && modules.some((m) => m.object && namedBy(h.path, m)));
    const best = [named, inObject, own].find((list) => list.length);
    return best?.length === 1 ? best[0] : undefined;
  };
  const onlyOne = (hits: NavHit[], parsed: boolean) => (hits.length === 1 && !(parsed && doubtful(hits[0])) ? hits[0] : undefined);
  /** the file's own declarations of the word (or of the name it is re-exported from) that are no locals */
  const declared = (file: Loaded, name = word) =>
    (file.parsed?.decls ?? [])
      .filter((d) => !d.local && d.name === name)
      .map((d) => {
        const hit = hitAt(file.path, file.lines, d.line, d.column);
        if (d.member) members.add(hit);
        return hit;
      });
  const answer = (hits: NavHit[], more = false, parsed = false): Promise<NavResult | null> | NavResult => {
    // asked on the declaration itself: what uses it is what is wanted
    if (hits.some(atCaret) && hits.length === 1) return references();
    const jump = more ? undefined : parsed && modules.length ? ofModule(hits) : onlyOne(hits, parsed);
    return { title, word, hits, more, note, jump };
  };
  const server = await serverHits(deps, ask, open, 'definition');
  if (!deps.alive()) return null;
  if (server) return answer(server);

  if (!member) {
    const local = localOf(word);
    if (local) return answer([hitAt(ask.path, open.lines, local.line, local.column)]);
  }

  if (family) {
    // what the open file imports decides, read straight away: a search cut at MAX_FILES could leave it out
    const sources = !ask.root
      ? []
      : member
        ? modules.flatMap((m) => (m.source ? [m.source] : []))
        : importSources(ask.path, ask.text, word);
    const imported = await followImports(sources, word, extensions, {
      load: (path) => load(deps, path),
      alive: deps.alive,
      // an import brings in no member by itself
      declared: (file, name) => declared(file, name).filter((hit) => !strict || !members.has(hit)),
      limit: MAX_FILES,
    });
    if (!imported) return null;
    if (imported.length) return answer(imported);

    const { files, more } = await candidates(deps, ask, { query: declarationPattern(family, word), regex: true, extensions });
    const hits: NavHit[] = [];
    for (const path of files) {
      if (!deps.alive()) return null;
      const file = path === ask.path ? open : await load(deps, path);
      if (file) hits.push(...declared(file));
    }
    if (hits.length) return answer(hits, more, true);
  }

  const words = await textMatches(deps, ask, open, word, extensions, from);
  if (!words || !deps.alive()) return null;
  if (!words.hits.length) return { title, word, hits: [], empty: 'No definition found', note };
  return { title: `Text matches for ${word}`, word, hits: words.hits, more: words.more, note };
}

/** The line to land on: `line` if it still holds `word`, else the nearest within 50 that does, else `line` kept inside the file. */
export function targetLine(lines: string[], line: number, word?: string): number {
  const clamped = Math.min(Math.max(line, 1), lines.length);
  if (word) for (let away = 0; away <= 50; away++) for (const n of [line - away, line + away]) if (lines[n - 1]?.includes(word)) return n;
  return clamped;
}

/** What a file is called in a list: under the folder, else by its name. */
export const shownPath = (path: string, root: string) =>
  path.startsWith(`${root}/`) || path.startsWith(`${root}\\`) ? path.slice(root.length + 1) : fileName(path);
