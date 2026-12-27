// What a file's JavaScript or Python imports and re-exports mean to code navigation: where a name comes from, which names are modules, and the barrels followed to a declaration.

import { extensionOf, familyOf } from './codeNavLanguages';
import { dirname, fileName } from './paths';

/** How many files deep a declaration is followed through re-exports. */
const DEPTH = 5;

/** `rel` taken from `from`'s folder, with its `.` and `..` resolved. */
function resolveFrom(from: string, rel: string): string {
  const parts = dirname(from).replace(/\\/g, '/').split('/');
  for (const part of rel.split('/')) {
    if (part === '..') parts.pop();
    else if (part && part !== '.') parts.push(part);
  }
  return parts.join('/');
}

const withoutScript = (specifier: string) => specifier.replace(/\.(m?[jt]sx?)$/, '');
/** Python's `.a.b` or `..a`, taken from `from`'s folder. */
const pythonPath = (from: string, module: string) => {
  const dots = /^\.+/.exec(module)![0].length;
  return resolveFrom(from, `${'../'.repeat(dots - 1)}${module.slice(dots).replace(/\./g, '/')}`);
};

/** The files (without extension) the open file imports `word` from by a relative path. */
export function importSources(path: string, text: string, word: string): string[] {
  const out: string[] = [];
  const named = new RegExp(`(?<![\\w$])${word.replace(/\$/g, '\\$')}(?![\\w$])`);
  const family = familyOf(path);
  if (family === 'js')
    for (const m of text.matchAll(/\bimport\s+(?:type\s+)?([\w$*\s{},]+?)\s+from\s+['"](\.[^'"]*)['"]/g)) {
      if (named.test(m[1])) out.push(resolveFrom(path, withoutScript(m[2])));
    }
  if (family === 'py')
    for (const m of text.matchAll(/^\s*from\s+(\.[\w.]*)\s+import\s+(\([^)]*\)|[^\n]+)/gm))
      if (named.test(m[2])) out.push(pythonPath(path, m[1]));
  return out;
}

/**
 * An import that binds a name to a whole module: what its specifier ends in, and the file it means if relative. `object`:
 * a default import or a require, which may bring in an object whose members the name reaches.
 */
export type ModuleBinding = { stem: string; source: string | null; object?: boolean };

const jsBinding = (path: string, specifier: string, object: boolean): ModuleBinding => ({
  object,
  stem:
    withoutScript(specifier)
      .split('/')
      .filter((part) => !['', '.', '..', 'index'].includes(part))
      .at(-1) ?? '',
  source: specifier.startsWith('.') ? resolveFrom(path, withoutScript(specifier)) : null,
});

function jsModules(path: string, text: string, name: string): ModuleBinding[] {
  const n = name.replace(/\$/g, '\\$');
  const namespace = `import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+${n}\\s+from\\s*['"]([^'"]+)['"]`;
  // a default import or a require under a capital is a class or an object of its own, whose methods are what it names
  const others = /^\p{Lu}/u.test(name)
    ? []
    : [
        `import\\s+(?:type\\s+)?${n}\\s*(?:,\\s*(?:\\{[^}]*\\}|\\*\\s*as\\s+[\\w$]+)\\s*)?\\s+from\\s*['"]([^'"]+)['"]`,
        `import\\s+${n}\\s*=\\s*require\\s*\\(\\s*['"]([^'"]+)['"]`,
        `(?:export\\s+)?(?:const|let|var)\\s+${n}\\s*(?::[^=\\n]+)?=\\s*(?:await\\s+)?(?:require|import)\\s*\\(\\s*['"]([^'"]+)['"]\\s*\\)(?!\\s*\\??\\.)`,
      ];
  return [namespace, ...others].flatMap((pattern) =>
    [...text.matchAll(new RegExp(`^[ \\t]*${pattern}`, 'gm'))].map((m) => jsBinding(path, m[1], pattern !== namespace)),
  );
}

/** The names of a Python import list, each with what it is bound as. */
const pythonNames = (list: string) =>
  list
    .replace(/#[^\n]*/g, '')
    .replace(/[()\\]/g, ' ')
    .split(',')
    .flatMap((item) => {
      const m = /^\s*([\w.]+|\*)(?:\s+as\s+(\w+))?\s*;?\s*$/.exec(item);
      return m ? [{ from: m[1], as: m[2] }] : [];
    });

const lastPart = (module: string) => module.split('.').filter(Boolean).at(-1)!;

function pythonModules(path: string, text: string, name: string): ModuleBinding[] {
  const out: ModuleBinding[] = [];
  // `import a.b` binds `a`
  for (const m of text.matchAll(/^[ \t]*import[ \t]+([^\n]+)/gm))
    for (const { from, as } of pythonNames(m[1]))
      if ((as ?? from.split('.')[0]) === name) out.push({ stem: lastPart(as ? from : name), source: null });
  // a capital taken from a module is a class, not a module
  if (/^\p{Lu}/u.test(name)) return out;
  for (const m of text.matchAll(/^[ \t]*from[ \t]+([\w.]+)[ \t]+import[ \t]+(\([^)]*\)|[^\n]+)/gm))
    for (const { from, as } of pythonNames(m[2]))
      if ((as ?? from) === name) out.push({ stem: from, source: m[1].startsWith('.') ? `${pythonPath(path, m[1])}/${from}` : null });
  return out;
}

export function moduleBindings(path: string, text: string, name: string): ModuleBinding[] {
  const family = familyOf(path);
  if (family === 'js') return jsModules(path, text, name);
  return family === 'py' ? pythonModules(path, text, name) : [];
}

/** The files that `name` stands for as a whole module by a relative path, so that `name.word` is a declaration of one of them. */
export const moduleSources = (path: string, text: string, name: string) =>
  moduleBindings(path, text, name).flatMap((m) => (m.source ? [m.source] : []));

/** Whether `file` is the one an import's specifier names: `utils.py`, `lib/api.ts` or `lib/api/index.ts`. */
export function namedBy(file: string, binding: ModuleBinding): boolean {
  const base = fileName(file).replace(/\.\w+$/, '');
  return (base === 'index' || base === '__init__' ? fileName(dirname(file)) : base) === binding.stem;
}

/** The paths an import of `source` may mean, the likeliest first. */
const sourceFiles = (source: string, extensions: string[]) => [
  ...(extensions.includes(extensionOf(source)) ? [source] : []),
  ...extensions.map((ext) => `${source}.${ext}`),
  ...extensions.map((ext) => `${source}/${ext === 'py' ? '__init__' : 'index'}.${ext}`),
];

type Next = { source: string; word: string };

/** Where a barrel passes `word` on from, and under which name; a name it lists goes before what `*` brings. */
function reExports(path: string, text: string, word: string): Next[] {
  const named: Next[] = [];
  const stars: Next[] = [];
  const family = familyOf(path);
  if (family === 'js')
    for (const m of text.matchAll(/^[ \t]*export\s+(?:type\s+)?(\*|\{[^}]*\})\s*from\s*['"](\.[^'"]*)['"]/gm)) {
      const source = resolveFrom(path, withoutScript(m[2]));
      if (m[1] === '*') stars.push({ source, word });
      else
        for (const item of m[1].slice(1, -1).split(',')) {
          const [from, as = from] = item
            .trim()
            .replace(/^type\s+/, '')
            .split(/\s+as\s+/);
          if (as === word) named.push({ source, word: from });
        }
    }
  if (family === 'py' && /^__init__\./.test(fileName(path)))
    for (const m of text.matchAll(/^[ \t]*from[ \t]+(\.[\w.]*)[ \t]+import[ \t]+(\([^)]*\)|[^\n]+)/gm))
      for (const { from, as } of pythonNames(m[2])) {
        const source = pythonPath(path, m[1]);
        if (from === '*') stars.push({ source, word });
        else if ((as ?? from) === word) named.push({ source, word: from });
      }
  return named.length ? named : stars;
}

type Reader<F, H> = {
  load: (path: string) => Promise<F | null>;
  alive: () => boolean;
  declared: (file: F, word: string) => H[];
  /** the most files opened */
  limit: number;
};

/** `word`'s declarations in the files `sources` name, or in those they re-export it from; null once nobody waits. */
export async function followImports<F extends { path: string; text: string }, H>(
  sources: string[],
  word: string,
  extensions: string[],
  reader: Reader<F, H>,
): Promise<H[] | null> {
  const found: H[] = [];
  const seen = new Set<string>();
  const queue = sources.map((source) => ({ source, word, depth: 1 }));
  for (const next of queue) {
    for (const path of sourceFiles(next.source, extensions)) {
      if (!reader.alive()) return null;
      if (seen.has(path) || seen.size >= reader.limit) break;
      const file = await reader.load(path);
      if (!file) continue;
      seen.add(path);
      const here = reader.declared(file, next.word);
      found.push(...here);
      if (!here.length && next.depth < DEPTH)
        queue.push(...reExports(file.path, file.text, next.word).map((r) => ({ ...r, depth: next.depth + 1 })));
      break;
    }
  }
  return found;
}
