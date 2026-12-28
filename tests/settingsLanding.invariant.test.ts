// Every Settings search word finds something its own page draws (src/lib/settingsLanding.ts): a title there, or a part that carries its
// name. The real app presses each of them in tests/e2e/sweep-settings-pages.spec.ts, which no pull request runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { CONNECTION_TABS } from '../src/lib/connectionsRoute.ts';
import { matchRow } from '../src/lib/settingsFocus.ts';
import { landingFor, tabOfWord } from '../src/lib/settingsLanding.ts';
import { HARNESS_TABS, splitTab } from '../src/lib/settingsNav.ts';
import { KEYWORDS } from '../src/lib/settingsSearch.ts';
import { drawnFrom } from './support/drawnFrom.ts';
import { PAGE_WORDS } from './support/settingsPageWords.ts';

export const GUARDS = [
  'src/components/',
  'src/lib/settingsFocus.ts',
  'src/lib/settingsLanding.ts',
  'src/lib/settingsSearch.ts',
  'shared/harnesses/',
];

const SETTINGS = 'src/components/pages/Settings.tsx';

/** The components each page of Settings.tsx starts from: what stands in its `{section === '…' && …}`, or `{momo && …}`. */
const START = new Map<string, string[]>();
for (const [, page, drawn] of readFileSync(SETTINGS, 'utf8').matchAll(
  /\n {8}\{(?:section === ')?([\w-]+)'? && ([^]*?)(?=\n {8}[<{]|\n {6}<)/g,
))
  START.set(
    page,
    [...drawn.matchAll(/<([A-Z]\w+)/g)].map((m) => m[1]),
  );
/** The tabs of the pages that have some, the one a page opens on first. */
const TABS: Record<string, readonly string[]> = {
  about: ['', 'resources'],
  codex: HARNESS_TABS.map((t) => t.id),
  claude: HARNESS_TABS.map((t) => t.id),
  connections: CONNECTION_TABS.map((t) => t.id),
  momo: [...readFileSync('src/components/momo/settings/MomoSettings.tsx', 'utf8').matchAll(/\{ value: '(\w+)', label: /g)].map((m) => m[1]),
};
/** The tab of `page` that a hit on `word` opens. */
const tabFor = (page: string, word: string) => splitTab(tabOfWord(page, word)).tab ?? TABS[page]?.[0];
/** The source a page draws with on `tab`: only what its components name, since a file it imports may hold other pages' rows. */
const sourceOf = (page: string, tab?: string): string[] => {
  const shut = (id: string) => TABS[page]?.includes(id) === true && id !== tab;
  const from = (file: string, name: string) => drawnFrom(file, name, /^src\/components\//, shut);
  const drawn = ['codex', 'claude'].includes(page)
    ? from(`src/components/harness/${page}/Page.tsx`, page === 'codex' ? 'CodexPage' : 'ClaudePage')
    : page === 'about'
      ? from(SETTINGS, tab === 'resources' ? 'Resources' : 'About')
      : (START.get(page) ?? []).flatMap((name) => from(SETTINGS, name));
  assert.ok(drawn.length, `${page} stands in ${SETTINGS}`);
  return drawn;
};

/** Every fixed title in a declaration: a `title` (on a plain element it is a tooltip), a heading, a constant one of them shows, or the name in a table's `[id, name]`. */
const titlesIn = (src: string) =>
  [
    /(?<!<[a-z][^<>]*)\btitle[=:]\s*\{?\s*(["'`])((?:(?!\1).)+)\1/g,
    /_(?:TITLE|LABEL)\s*=\s*(["'`])((?:(?!\1).)+)\1/g,
    /\btitle\s*=\s*(["'`])((?:(?!\1).)+)\1/g,
    /<h[1-3][^>]*()>([^<{]+)<\/h/g,
    /^\s*\['\w+', (["'`])((?:(?!\1).)+)\1\],$/gm,
    // a title chosen between two
    /\btitle=\{[^}]*?[?:]\s*(["'`])((?:(?!\1).)+)\1/g,
  ].flatMap((re) => [...src.matchAll(re)].map((m) => m[2]));
/** The titles of its groups, which is all that `group:` looks through. */
const groupsIn = (src: string) =>
  [/<Group\b[^>]*?\btitle=()"([^"]+)"/g, /settings-group-title"?()>([^<{]+)</g].flatMap((re) => [...src.matchAll(re)].map((m) => m[2]));
/** The names parts of a page carry; one made for each harness is written with it. */
const partsIn = (src: string) =>
  [...src.matchAll(/data-setting=(?:"([^"]+)"|\{`([^`]+)`\})/g)].flatMap((m) =>
    (m[1] ?? m[2]).split(' ').flatMap((name) => (name.includes('${h}') ? ['codex', 'claude'].map((h) => name.replace('${h}', h)) : [name])),
  );

test('every search word lands on a title its own page draws, or on a part of it that carries its name', () => {
  const lost: string[] = [];
  for (const [page, words] of Object.entries(KEYWORDS))
    for (const tab of new Set(words.map((word) => tabFor(page, word)))) {
      const sources = sourceOf(page, tab);
      const titles = sources.flatMap(titlesIn);
      const groups = sources.flatMap(groupsIn);
      const parts = new Set(sources.flatMap(partsIn));
      for (const word of words) {
        if (tabFor(page, word) !== tab || PAGE_WORDS.has(word)) continue;
        // found by the rule the page itself is searched with
        const missing = landingFor(page, word).filter((target) =>
          target.startsWith('part:')
            ? !parts.has(target.slice('part:'.length))
            : target.startsWith('group:')
              ? matchRow(groups, target.slice('group:'.length)) < 0
              : matchRow(titles, target) < 0,
        );
        if (missing.length) lost.push(`${page}${tab ? ` (${tab})` : ''}: ${word} → ${missing.join(', ')}`);
      }
    }
  assert.deepEqual(lost, [], 'name what the word finds in src/lib/settingsLanding.ts');
});

test('a tab a word opens is one its page has', () => {
  for (const [page, words] of Object.entries(KEYWORDS))
    for (const word of words) {
      const tab = tabOfWord(page, word);
      if (tab === undefined) continue;
      const agent = /^harness:(.+)$/.exec(tab)?.[1];
      if (agent) assert.ok(existsSync(`shared/harnesses/${agent}.json`), `${page}: ${word} opens ${agent}`);
      else assert.ok(TABS[page].includes(splitTab(tab).tab!), `${page}: ${word} opens ${tab}`);
    }
});
