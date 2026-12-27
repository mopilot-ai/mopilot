// A folder in memory for code navigation's tests: its search, its reads, the real parsers, and a question asked at a word.
import assert from 'node:assert/strict';
import { lookup, type LookupKind, type NavDeps } from '../../src/lib/codeNav.ts';

export const { parseFile } = await import('../../src/components/panels/files/editor/symbols.ts');

/** A folder `/r` holding `disk`, searched as ripgrep would be. */
export function folder(disk: Record<string, string>, extra: Partial<NavDeps> = {}) {
  const searches: { query: string; opts: Parameters<NavDeps['search']>[2] }[] = [];
  const deps: NavDeps = {
    search: async (root, query, opts) => {
      searches.push({ query, opts });
      const pattern = new RegExp(opts.regex ? query : `\\b${query}\\b`, 'm');
      const matches = Object.entries(disk)
        .filter(([path, text]) => path.startsWith(`${root}/`) && opts.extensions.includes(path.split('.').at(-1)!) && pattern.test(text))
        .map(([path]) => ({ path: path.slice(root.length + 1) }));
      return { matches, truncated: false };
    },
    read: async (path) => disk[path] ?? null,
    parse: parseFile,
    drafts: () => [],
    alive: () => true,
    ...extra,
  };
  return { deps, searches };
}

/** Ask at the `nth` place `needle` stands in `text`. */
export function ask(
  kind: LookupKind,
  deps: NavDeps,
  text: string,
  needle: string,
  { nth = 0, path = '/r/src/a.ts', root = '/r' as string | null } = {},
) {
  let offset = -1;
  for (let i = 0; i <= nth; i++) offset = text.indexOf(needle, offset + 1);
  assert.ok(offset >= 0, needle);
  return lookup(kind, { root, path, text, offset }, deps);
}

export const places = (r: Awaited<ReturnType<typeof lookup>>) => r!.hits.map((h) => `${h.path}:${h.line}`);
