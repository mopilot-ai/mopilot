// Declarations and comment or string ranges by line patterns, for the languages the editor has no syntax tree for.

import type { Decl, ParsedFile, SymbolKind } from '../../../../lib/codeNav';
import { nest } from './symbols';

type Rule = [RegExp, SymbolKind];

const TYPE_WORDS: Rule[] = [
  [/\benum\s+(?:class\s+)?([A-Za-z_]\w*)/, 'enum'],
  [/\b(?:interface|protocol|trait)\s+([A-Za-z_]\w*)/, 'interface'],
  [/\b(?:class|struct|object|actor|extension|mixin|record|namespace)\s+([A-Za-z_]\w*)/, 'class'],
  [/\b(?:typealias|typedef)\s+([A-Za-z_]\w*)/, 'type'],
];
/** `Type name(...)`, where the type is no statement's keyword. */
const TYPED_FUNCTION =
  /^\s*(?:(?:public|private|protected|internal|static|virtual|override|async|abstract|sealed|extern|partial|new|unsafe|external)\s+)*(?!(?:return|new|else|await|throw|yield|if|in|case|const|final|var)\b)[\w<>[\],.?]+\s+([A-Za-z_]\w*)\s*(?:<[^>()]*>)?\s*\([^;]*$|^\s*(?:(?:public|private|protected|internal|static|virtual|override|async|abstract)\s+)+[\w<>[\],.?]+\s+([A-Za-z_]\w*)\s*(?:<[^>()]*>)?\s*\(/;

const RULES: Record<string, Rule[]> = {
  rb: [
    [/^\s*def\s+(?:self\.)?([A-Za-z_]\w*)/, 'function'],
    [/^\s*(?:class|module)\s+(?:[A-Z]\w*::)*([A-Z]\w*)/, 'class'],
    [/^\s*([A-Z][A-Z0-9_]*)\s*=(?!=)/, 'value'],
  ],
  swift: [[/\bfunc\s+([A-Za-z_]\w*)/, 'function'], ...TYPE_WORDS, [/\b(?:let|var)\s+([A-Za-z_]\w*)/, 'value']],
  kt: [
    [/\bfun\s+(?:<[^>]*>\s*)?(?:[\w<>?]+\.)?([A-Za-z_]\w*)\s*\(/, 'function'],
    ...TYPE_WORDS,
    [/\b(?:val|var)\s+([A-Za-z_]\w*)/, 'value'],
  ],
  scala: [
    [/\bdef\s+([A-Za-z_]\w*)/, 'function'],
    ...TYPE_WORDS,
    [/\btype\s+([A-Za-z_]\w*)/, 'type'],
    [/\b(?:val|var)\s+([A-Za-z_]\w*)/, 'value'],
  ],
  cs: [...TYPE_WORDS, [TYPED_FUNCTION, 'method']],
  dart: [...TYPE_WORDS, [TYPED_FUNCTION, 'function']],
  sh: [
    [/^\s*(?:function\s+)?([A-Za-z_][\w-]*)\s*\(\)/, 'function'],
    [/^\s*function\s+([A-Za-z_][\w-]*)/, 'function'],
    [/^\s*(?:(?:export|readonly|local|declare)\s+)?([A-Za-z_]\w*)=/, 'value'],
  ],
  lua: [
    [/^\s*(?:local\s+)?function\s+(?:\w+[.:])*([A-Za-z_]\w*)/, 'function'],
    [/^\s*(?:local\s+)?(?:\w+\.)*([A-Za-z_]\w*)\s*=\s*function\b/, 'function'],
    [/^\s*local\s+([A-Za-z_]\w*)/, 'value'],
  ],
  m: [
    [/^\s*[-+]\s*\([^)]*\)\s*([A-Za-z_]\w*)/, 'method'],
    [/^\s*@(?:interface|implementation|protocol)\s+([A-Za-z_]\w*)/, 'class'],
    [/^\s*#\s*define\s+([A-Za-z_]\w*)/, 'value'],
    [/^(?!(?:if|for|while|switch|return|else)\b)[A-Za-z_][\w \t*]*[ \t*]([A-Za-z_]\w*)\s*\([^;]*$/, 'function'],
    ...TYPE_WORDS,
  ],
  svelte: [
    [/\bfunction\*?\s+([A-Za-z_$][\w$]*)/, 'function'],
    ...TYPE_WORDS,
    [/\btype\s+([A-Za-z_$][\w$]*)\s*[=<]/, 'type'],
    [/\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[\w$]+)\s*=>/, 'function'],
    [/\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)/, 'value'],
  ],
};
const ALIASES: Record<string, string> = { kts: 'kt', sc: 'scala', bash: 'sh', zsh: 'sh', mm: 'm' };

type Interpolation = {
  /** the quotes that interpolate, and what must stand before them */
  quotes: string[];
  before?: RegExp;
  unless?: RegExp;
  /** sticky: `$name`, which is code itself, or an opening `${`, `#{`, `\(` or `{` */
  opens: RegExp;
};
const DOLLAR = /\$\{|\$[A-Za-z_]\w*/y;
const INTERPOLATION: Record<string, Interpolation> = {
  sh: { quotes: ['"'], opens: /\$[{(]|\$[A-Za-z_]\w*/y },
  kt: { quotes: ['"', '"""'], opens: DOLLAR },
  scala: { quotes: ['"', '"""'], before: /(?:[sf]|raw)$/, opens: DOLLAR },
  dart: { quotes: ['"', "'", '"""', "'''"], unless: /(?<![\w$])r$/, opens: DOLLAR },
  swift: { quotes: ['"', '"""'], opens: /\\\(/y },
  rb: { quotes: ['"', '`'], opens: /#\{/y },
  cs: { quotes: ['"', '"""'], before: /\$@?$/, opens: /\{\{?/y },
  svelte: { quotes: ['`'], opens: /\$\{/y },
};

/** The comments and strings of `text` as [from, to) ranges, in order; what a string interpolates is left out of them. */
export function quietRanges(language: string, text: string): [number, number][] {
  const hash = language === 'rb' || language === 'sh';
  const lua = language === 'lua';
  const line = hash ? '#' : lua ? '--' : '//';
  const block: [string, string] | null = lua
    ? ['--[[', ']]']
    : language === 'rb'
      ? ['=begin', '=end']
      : language === 'sh'
        ? null
        : ['/*', '*/'];
  // a shell's back quotes hold a command, not a string
  const quotes = language === 'sh' ? ['"', "'"] : ['"""', "'''", '"', "'", '`'];
  const rules = INTERPOLATION[language];
  const out: [number, number][] = [];
  const quiet = (from: number, to: number) => {
    if (to > from) out.push([from, to]);
  };
  const until = (close: string, from: number) => {
    const at = text.indexOf(close, from);
    return at < 0 ? text.length : at + close.length;
  };

  /** The string opened at `i`; returns where it ends. */
  const string = (i: number, quote: string): number => {
    // a plain quote ends with its line; a triple or back quote may span lines
    const spans = quote.length > 1 || quote === '`';
    const head = text.slice(Math.max(0, i - 4), i);
    const interpolates = rules?.quotes.includes(quote) && (rules.before?.test(head) ?? true) && !rules.unless?.test(head);
    let from = i;
    let at = i + quote.length;
    while (at < text.length && !text.startsWith(quote, at) && (spans || text[at] !== '\n')) {
      let opened: RegExpExecArray | null = null;
      if (interpolates) {
        rules!.opens.lastIndex = at;
        opened = rules!.opens.exec(text);
      }
      // C#'s `{{` is a brace written as itself
      if (!opened || opened[0] === '{{') {
        at += opened || text[at] === '\\' ? 2 : 1;
        continue;
      }
      quiet(from, at);
      const last = opened[0].at(-1)!;
      at += opened[0].length;
      if (last === '{') at = code(at, '{', '}');
      else if (last === '(') at = code(at, '(', ')');
      from = at;
    }
    const end = text.startsWith(quote, at) ? at + quote.length : at;
    quiet(from, end);
    return end;
  };

  /** Code from `i`, up to the bracket that closes it when it stands inside a string. */
  const code = (i: number, open: string, close: string): number => {
    let depth = 0;
    while (i < text.length) {
      if (text[i] === close && !depth) return i;
      if (text[i] === open) depth++;
      else if (text[i] === close) depth--;
      // `$#` and `${#a}` are not comments
      const comment = text.startsWith(line, i) && (!hash || i === 0 || /[\s;]/.test(text[i - 1]));
      if (block && text.startsWith(block[0], i)) {
        const end = until(block[1], i + block[0].length);
        quiet(i, end);
        i = end;
      } else if (comment) {
        const at = text.indexOf('\n', i);
        const end = at < 0 ? text.length : at;
        quiet(i, end);
        i = end;
      } else {
        const quote = quotes.find((q) => text.startsWith(q, i));
        i = quote ? string(i, quote) : i + 1;
      }
    }
    return i;
  };

  code(0, '', '');
  return out;
}

/** A plain attribute string of a Svelte tag is text; what `{}` holds in it is code. */
function attributeRanges(markup: string): [number, number][] {
  return [...markup.matchAll(/(?<=<[A-Za-z][^<>]*\s[\w:|-]+=)("[^"]*"|'[^']*')/g)].flatMap((m) =>
    [...m[0].matchAll(/(?:^|(?<=\}))[^{}]+/g)].map((t): [number, number] => [m.index + t.index, m.index + t.index + t[0].length]),
  );
}

/** A Svelte file's scripts, the rest blanked: its markup declares nothing and its apostrophes open no string. */
function scripts(text: string): string {
  let out = text.replace(/[^\n]/g, ' ');
  for (const m of text.matchAll(/(<script[^>]*>)([\s\S]*?)<\/script>/g)) {
    const from = m.index + m[1].length;
    out = out.slice(0, from) + m[2] + out.slice(from + m[2].length);
  }
  return out;
}

export function patternParse(ext: string, text: string): ParsedFile | null {
  const language = ALIASES[ext] ?? ext;
  const rules = RULES[language];
  if (!rules) return null;
  const source = language === 'svelte' ? scripts(text) : text;
  let quiet = quietRanges(language, source);
  if (language === 'svelte') {
    const inScript = (at: number) => source[at] !== ' ' && source[at] !== '\n';
    quiet = [...quiet, ...attributeRanges(text).filter(([at]) => !inScript(at))].sort((a, b) => a[0] - b[0]);
  }
  const isCode = (offset: number) => {
    let low = 0;
    let high = quiet.length - 1;
    while (low <= high) {
      const mid = (low + high) >> 1;
      if (offset < quiet[mid][0]) high = mid - 1;
      else if (offset >= quiet[mid][1]) low = mid + 1;
      else return false;
    }
    return true;
  };
  const lines = source.split('\n');
  const indents = lines.map((l) => (l.trim() ? l.length - l.trimStart().length : -1));
  const found: { decl: Decl; from: number; to: number }[] = [];
  let start = 0;
  const starts = lines.map((l) => {
    const at = start;
    start += l.length + 1;
    return at;
  });
  lines.forEach((line, i) => {
    for (const [rule, kind] of rules) {
      const m = rule.exec(line);
      if (!m) continue;
      const name = m.slice(1).find(Boolean)!;
      const column = m.index + m[0].indexOf(name, m[0].search(new RegExp(`(?<![\\w$])${name.replace(/\$/g, '\\$')}(?![\\w$])`)));
      if (!isCode(starts[i] + column)) continue;
      // it holds the lines after it that are indented further
      let end = i + 1;
      while (end < lines.length && (indents[end] < 0 || indents[end] > indents[i])) end++;
      const decl: Decl = { name, kind, from: starts[i] + column, line: i + 1, column, depth: 0, local: false };
      found.push({ decl, from: starts[i], to: end < lines.length ? starts[end] : source.length });
      break;
    }
  });
  const functions: { from: number; to: number; at: number }[] = [];
  for (const { decl, from, to } of found) {
    const held = functions.findLast((f) => f.from < from && from < f.to);
    if (held) {
      decl.local = true;
      decl.scope = [held.from, held.to];
    } else if (decl.kind === 'function' && found.some((o) => o.decl.kind === 'class' && o.from < from && from < o.to)) decl.kind = 'method';
    if (decl.kind === 'function' || decl.kind === 'method') functions.push({ from, to, at: decl.from });
  }
  return { decls: nest(found), isCode };
}
