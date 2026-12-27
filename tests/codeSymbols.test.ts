// The declarations code navigation reads from a file (files/editor/symbols.ts and symbolPatterns.ts): each language's, none from a comment, string or call, and every declaration line found by its family's search pattern.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { declarationPattern, familyOf, FAMILIES, hasSymbols, type Decl } from '../src/lib/codeNav.ts';
import { CASES } from './support/code-fixtures.ts';

const { parseFile } = await import('../src/components/panels/files/editor/symbols.ts');
const { quietRanges } = await import('../src/components/panels/files/editor/symbolPatterns.ts');

const shown = (d: Decl) => `${'  '.repeat(d.depth)}${d.kind} ${d.name}${d.local ? ' local' : ''}`;

/** What each file declares, indented by depth. */
const EXPECTED: Record<string, string> = {
  'a.tsx':
    'value text | function top |   value a local |   value b local |   value c local |   value inner local |   value y local |   value e local |   function g local |   value q local | class Box |   method run |     value p local |   method make |   value count |   method size |   method #hide | value obj | method k | method j | method i | value u | value w | class Anon | interface Shape | type Id | enum Color | type Space |   value zed | function ambient | value k',
  'a.py':
    'value LIMIT | function top |   value a local |   value b local |   value c local |   value d local |   value y local |   value i local |   value h local | class Box |   value size |   method run |     value self local',
  'a.rs':
    'value A | value B | type Box | type Un | enum Color | interface Run |   method go | method size |   value amount local |   value x local |   value p local |   value q local |   value c local | type Id | type inner | function shout | function main |   value s local',
  'a.go':
    'value A | value B | type Box | interface Runner | method Size |   value s local |   value amount local |   value x local |   value y local |   value i local |   value v local | function Top',
  'a.java':
    'class Box |   value f |   method Box |   method run |     value a local |     value x local |     value i local | interface Runner |   method go | enum Color | class Point',
  'a.cpp':
    'value MAX | type Node |   class node | class Point |   method move | class Box |   method size | class Un | enum Color | type space | value total | function find |   value a local |   value b local |   value x local | function grow | function proto',
  'a.php': 'value LIMIT | function top |   value a local | class Box |   method run | interface Runner | class Shares | enum Color',
  'a.vue': 'value count | function go',
  'a.md': 'heading One |   heading Two | heading Three',
  'a.rb': 'value LIMIT | class Outer |   class Inner |     method make |     method ok',
  'a.swift': 'class Box |   value size |   method run |     value inner local | interface Runner | enum Color | type Id',
  'a.kt': 'class Shop |   method open |   value total | class Item | interface Runner | type Id',
  'a.scala': 'class Shop |   method open |   value total | interface Runner | type Id',
  'a.cs': 'class Shop |   class Box |     method ToString |     method Items',
  'a.dart': 'class Box |   method load | class Runs',
  'a.sh': 'value ROOT | value count | function deploy |   value target local | function build',
  'a.lua': 'value M | function open |   value y local | function close | function helper',
  'a.m': 'value MAX | class Box | method openWith | function helper',
  'a.svelte': 'type Id | value count | function double | function go',
};

test('each language’s declarations, and no comment, string or call among them', async () => {
  assert.deepEqual(Object.keys(EXPECTED), Object.keys(CASES));
  for (const [name, source] of Object.entries(CASES)) {
    const parsed = (await parseFile(name, source))!;
    assert.equal(parsed.decls.map(shown).join(' | '), EXPECTED[name], name);
    for (const d of parsed.decls) {
      assert.equal(source.slice(d.from, d.from + d.name.length), d.name, `${name} ${d.name}`);
      assert.equal(source.split('\n')[d.line - 1].slice(d.column, d.column + d.name.length), d.name, `${name} ${d.name}`);
    }
  }
});

test('every declaration line is found by its family’s search pattern', async () => {
  for (const [name, source] of Object.entries(CASES)) {
    const lines = source.split('\n');
    for (const d of (await parseFile(name, source))!.decls.filter((d) => !d.local && d.kind !== 'heading'))
      assert.match(lines[d.line - 1], new RegExp(declarationPattern(familyOf(name)!, d.name)), `${name} ${d.name}`);
  }
});

test('which positions are code: not a comment or a string, but an interpolation in one', async () => {
  const at = async (name: string, source: string, needle: string) => (await parseFile(name, source))!.isCode(source.indexOf(needle) + 1);
  assert.equal(await at('a.ts', 'const a = `x ${inner} y`;', 'inner'), true);
  assert.equal(await at('a.ts', 'const a = `x inner y`;', 'inner'), false);
  assert.equal(await at('a.ts', '// inner', 'inner'), false);
  assert.equal(await at('a.tsx', '<a>inner</a>', 'inner'), false);
  assert.equal(await at('a.py', 'f"{inner}"', 'inner'), true);
  assert.equal(await at('a.go', "var x = 'inner'", 'inner'), false);
  assert.equal(await at('a.md', '`inner`', 'inner'), true);
  assert.equal(await at('a.rb', 'x = "inner" # y', 'inner'), false);
  assert.equal(await at('a.rb', 'x = "a" + inner', 'inner'), true);
  assert.equal(await at('a.rb', 'x = 1 # inner', 'inner'), false);
});

test('a local is visible in its own function only', async () => {
  const source = 'function a(x) {\n  return x;\n}\nfunction b() {}\n';
  const x = (await parseFile('a.ts', source))!.decls.find((d) => d.name === 'x')!;
  assert.deepEqual(x.scope, [0, source.indexOf('\nfunction b')]);
});

test('comment and string ranges by language: escapes, unclosed quotes and blocks, a hash inside a word', () => {
  const quiet = (language: string, text: string) => quietRanges(language, text).map(([from, to]) => text.slice(from, to));
  assert.deepEqual(quiet('sh', 'a=$# ; # c\n# d'), ['# c', '# d']);
  assert.deepEqual(quiet('kt', '"a\\"b" x \'open\nnext /* to the end'), ['"a\\"b"', "'open", '/* to the end']);
  assert.deepEqual(quiet('lua', '-- c\nx = 1 --[[ b ]] y'), ['-- c', '--[[ b ]]']);
  assert.deepEqual(quiet('swift', '`a\nb` // c'), ['`a\nb`', '// c']);
});

test('a language with no symbols has none to show', async () => {
  assert.equal(await parseFile('a.json', '{}'), null);
  assert.equal(await parseFile('Makefile', 'all:'), null);
  assert.equal(hasSymbols('a.json'), false);
  assert.equal(hasSymbols('A.TS'), true);
});

test('the odder shapes: defaults holding functions, object methods, C declarators, a dollar, parameters with no function', async () => {
  const of = async (name: string, source: string) => (await parseFile(name, source))!.decls.map(shown);
  assert.deepEqual(await of('a.js', 'const { a = () => { let b; } } = o;'), ['function a', '  value b local']);
  assert.deepEqual(await of('a.js', 'const o = { n: 1, k(x) {} }; const $el = 1;'), [
    'value o',
    'method k',
    '  value x local',
    'value $el',
  ]);
  assert.deepEqual(await of('a.c', 'enum Color shade; int *p = 0; int list[2] = {0}; int proto(int count);'), [
    'value p',
    'value list',
    'function proto',
    '  value count local',
  ]);
  await of('a.cpp', 'struct S { operator int() { return 1; } };');
});

test('every language of the outline is one it can read', async () => {
  for (const ext of Object.values(FAMILIES).flat()) assert.ok(await parseFile(`a.${ext}`, ''), ext);
});

test('what a string interpolates is code in each language that has it, and the string around it is not', async () => {
  const { quietRanges } = await import('../src/components/panels/files/editor/symbolPatterns.ts');
  const code = (language: string, text: string) => {
    const quiet = quietRanges(language, text);
    return [...text].map((c, i) => (quiet.some(([a, b]) => i >= a && i < b) ? '.' : c)).join('');
  };
  // the bracket that closes an interpolation stays with the string
  assert.equal(code('kt', 'a("x $b ${ c({ "d" }) } \\$e")'), 'a(...$b.${ c({ ... }) ......)');
  assert.equal(code('swift', '"a \\(f((1), "s")) b"'), '...\\(f((1), ...)....');
  assert.equal(code('rb', '"a #{b # c\n} d" + `#{e /* }`'), '...#{b ...\n.... + .#{e /* ..');
  assert.equal(code('dart', "'$a' r'$b'"), '.$a. r....');
  assert.equal(code('scala', 's"$a" "$b" raw"${c}"'), 's.$a. .... raw.${c..');
  assert.equal(code('cs', '$"{a} {{b}} {{{c}}}" + "{d}" + @$"{e}"'), '$.{a..........{c.... + ..... + @$.{e..');
  assert.equal(code('svelte', '`a ${b /* c */ // d\n}` "${e}"'), '...${b ....... ....\n.. ......');
  assert.equal(code('sh', 'x="${#a} $(echo "$b" # c\n)" `d`'), 'x=.${#a..$(echo .$b. ...\n.. `d`');
  assert.equal(code('dart', "'${unclosed"), '.${unclosed');
});

test('a plain attribute string of JSX, Vue or Svelte is text; a directive and what braces hold are code', async () => {
  const at = async (name: string, source: string, needle: string) => (await parseFile(name, source))!.isCode(source.indexOf(needle) + 1);
  for (const name of ['a.tsx', 'a.jsx']) assert.equal(await at(name, '<b title="save it" />', 'save'), false, name);
  assert.equal(await at('a.tsx', '<b title={save} />', 'save'), true);
  assert.equal(await at('a.vue', '<template><b title="save it" /></template>', 'save'), false);
  for (const directive of ['@click', ':x', 'v-if'])
    assert.equal(await at('a.vue', `<template><b ${directive}="save()" /></template>`, 'save'), true, directive);
  const svelte = (markup: string) => `<script>\n  const a = 1;\n</script>\n${markup}\n`;
  assert.equal(await at('a.svelte', svelte('<b\n  title="save it" />'), 'save'), false);
  assert.equal(await at('a.svelte', svelte("<b title='{n} save' />"), 'save'), false);
  assert.equal(await at('a.svelte', svelte('<b title="x {save}" />'), 'save'), true);
  assert.equal(await at('a.svelte', svelte('<b on:click={save} />'), 'save'), true);
  assert.equal(await at('a.svelte', '<script>\n  const h = `<b title="${save}">`;\n</script>', 'save'), true);
});
