// The languages code navigation reads: each family's extensions, and the line pattern that finds a word's declarations.

export type Family =
  | 'js'
  | 'py'
  | 'rust'
  | 'go'
  | 'jvm'
  | 'c'
  | 'php'
  | 'ruby'
  | 'swift'
  | 'csharp'
  | 'shell'
  | 'lua'
  | 'dart'
  | 'markdown';

/** The files that may name one another, by extension. */
export const FAMILIES: Record<Family, string[]> = {
  js: ['ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'mts', 'cts', 'vue', 'svelte'],
  py: ['py', 'pyi'],
  rust: ['rs'],
  go: ['go'],
  jvm: ['java', 'kt', 'kts', 'scala', 'sc'],
  c: ['c', 'h', 'cpp', 'cc', 'cxx', 'hpp', 'hh', 'hxx', 'm', 'mm'],
  php: ['php'],
  ruby: ['rb'],
  swift: ['swift'],
  csharp: ['cs'],
  shell: ['sh', 'bash', 'zsh'],
  lua: ['lua'],
  dart: ['dart'],
  markdown: ['md', 'markdown'],
};

export const extensionOf = (path: string) => /\.([A-Za-z0-9]+)$/.exec(path)?.[1].toLowerCase() ?? '';
export function familyOf(path: string): Family | null {
  const ext = extensionOf(path);
  return (Object.keys(FAMILIES) as Family[]).find((f) => FAMILIES[f].includes(ext)) ?? null;
}
/** Whether a file's language has symbols for the outline. */
export const hasSymbols = (path: string) => familyOf(path) !== null;

const KEYWORDS =
  'def|fn|func|fun|function|class|struct|enum|union|trait|interface|type|typedef|typealias|protocol|extension|actor|object|mixin|module|namespace|record|mod|const|static|let|var|val|local|define|implementation';
const METHOD_WORDS = 'public|private|protected|internal|static|async|readonly|override|abstract|virtual|get|set|declare|accessor|export';

/** A ripgrep (and JavaScript) pattern for the lines that may declare `word`: a superset of what the parsers extract. */
export function declarationPattern(family: Family, word: string): string {
  const w = word.replace(/[$]/g, '\\$&');
  const keyword = `\\b(?:${KEYWORDS})\\b[^\\n]*\\b${w}\\b`;
  const typed = `[\\w\\*&>\\]\\?:~]\\s*[\\s\\*&:]${w}\\s*(?:<[^\\n]*>)?\\s*[(;=\\[,)]`;
  const member = `^\\s*(?:(?:${METHOD_WORDS})\\s+|[*#]\\s*)*#?${w}[?!]?\\s*(?:<[^\\n]*>)?\\s*[(=:]`;
  const assigned = `^\\s*${w}\\s*(?:\\(\\)|=|:)`;
  const extra: Record<Family, string[]> = {
    js: [member, `[\\{,(]\\s*(?:async\\s+)?${w}\\s*[(:]`],
    py: [`^[^#=\\n]*\\b${w}\\b[^=\\n]*=`],
    rust: [`macro_rules!\\s*${w}\\b`],
    go: [`^\\s*${w}\\b`],
    jvm: [typed, member],
    c: [typed, `\\}\\s*${w}\\s*;`, `#\\s*define\\s+${w}\\b`, `[-+]\\s*\\([^)]*\\)\\s*${w}\\b`, `^${w}\\s*\\(`, `@\\w+\\s+${w}\\b`],
    php: [],
    ruby: [assigned],
    swift: [],
    csharp: [typed, member],
    shell: [assigned, `\\b(?:export|readonly|declare)\\s+${w}=`],
    lua: [`\\b${w}\\s*=\\s*function`],
    dart: [typed, member],
    markdown: [`^#{1,6}\\s.*\\b${w}\\b`, `^${w}`],
  };
  return [keyword, ...extra[family]].map((p) => `(?:${p})`).join('|');
}
