// The declarations of a text (name, kind, place, nesting, local) and which positions are code: from CodeMirror's parser for the languages that have one, else from line patterns. One extractor for the outline and go to definition.

import type { SyntaxNode, Tree } from '@lezer/common';
import { extensionOf, type Decl, type ParsedFile, type SymbolKind } from '../../../../lib/codeNav';
import { languageFor } from './editorLanguage';
import { patternParse } from './symbolPatterns';

/** The extensions CodeMirror parses into a tree, each with the name its parser is found by. */
const TREE: Record<string, string> = {
  ts: 'ts',
  mts: 'ts',
  cts: 'ts',
  tsx: 'tsx',
  js: 'js',
  mjs: 'js',
  cjs: 'js',
  jsx: 'jsx',
  py: 'py',
  pyi: 'py',
  rs: 'rs',
  go: 'go',
  java: 'java',
  c: 'c',
  h: 'h',
  cpp: 'cpp',
  cc: 'cpp',
  cxx: 'cpp',
  hpp: 'cpp',
  hh: 'cpp',
  hxx: 'cpp',
  php: 'php',
  vue: 'vue',
  md: 'md',
  markdown: 'md',
};

// a Vue file's `@click="..."` and `:x="..."` hold a `ScriptAttributeValue`: an expression, so code
const NOT_CODE = /Comment|String|^Char|Rune|RegExp|JSXText|^(?:JSX)?AttributeValue/;
// PHP reads `"$name"` as a variable inside the string
const INSIDE = /Interpolation|FormatReplacement|^VariableName$/;
/** Declarations reached through something else (`x.name`): no bare name means them, and no scope holds them in. */
const MEMBER = /^(Property|PropertyDeclaration|FieldDeclaration)$/;
const FUNCTION =
  /^(FunctionDeclaration|FunctionExpression|ArrowFunction|MethodDeclaration|FunctionDefinition|LambdaExpression|FunctionItem|ClosureExpression|FunctionDecl|MethodDecl|FunctionLiteral|ConstructorDeclaration)$/;

const children = (node: SyntaxNode) => {
  const out: SyntaxNode[] = [];
  for (let c = node.firstChild; c; c = c.nextSibling) out.push(c);
  return out;
};
const child = (node: SyntaxNode, ...names: string[]) => children(node).find((c) => names.includes(c.name));
const has = (node: SyntaxNode, ...names: string[]) => !!child(node, ...names);
/** Every node called `name` under `node`, not looking into functions (their own names are theirs). */
function deep(node: SyntaxNode, name: string): SyntaxNode[] {
  return children(node).flatMap((c) => (c.name === name ? [c] : FUNCTION.test(c.name) ? [] : deep(c, name)));
}
const inside = (node: SyntaxNode, name: RegExp) => {
  for (let p = node.parent; p; p = p.parent) if (name.test(p.name)) return p;
  return null;
};
/** The function `node` is declared in: an object's method counts. */
function enclosing(node: SyntaxNode): SyntaxNode | null {
  for (let p = node.parent; p; p = p.parent) if (FUNCTION.test(p.name) || (p.name === 'Property' && has(p, 'ParamList'))) return p;
  return null;
}

type Found = { at: SyntaxNode; kind: SymbolKind; local?: boolean };

const valueKind = (def: SyntaxNode): SymbolKind => {
  const value = def.nextSibling?.name === 'Equals' ? def.nextSibling.nextSibling?.name : undefined;
  if (value === 'ArrowFunction' || value === 'FunctionExpression') return 'function';
  return value === 'ClassExpression' ? 'class' : 'value';
};
const one = (at: SyntaxNode | undefined, kind: SymbolKind, local?: boolean): Found[] => (at ? [{ at, kind, local }] : []);
const many = (nodes: SyntaxNode[], kind: SymbolKind, local?: boolean): Found[] => nodes.map((at) => ({ at, kind, local }));

/** Whether a Python statement stands in a class's body, decorated or not. */
function inClass(node: SyntaxNode): boolean {
  const statement = node.parent!.name === 'DecoratedStatement' ? node.parent! : node;
  return statement.parent?.parent?.name === 'ClassDefinition';
}

/** The function name in a C declarator, through its pointers and references. */
function cName(node: SyntaxNode): SyntaxNode | undefined {
  let name = deep(node, 'FunctionDeclarator')[0]?.firstChild ?? undefined;
  while (name?.name === 'ScopedIdentifier') name = name.lastChild!;
  return name;
}

/** What each grammar's node declares. */
function declared(node: SyntaxNode, language: string): Found[] {
  const name = node.name;
  if (language === 'py') {
    if (name === 'FunctionDefinition') return one(child(node, 'VariableName'), inClass(node) ? 'method' : 'function');
    if (name === 'ClassDefinition') return one(child(node, 'VariableName'), 'class');
    if (name === 'AssignStatement') {
      const all = children(node);
      const end = all.findIndex((c) => c.name === 'AssignOp' || c.name === 'TypeDef');
      return many(
        all.slice(0, end).filter((c) => c.name === 'VariableName'),
        'value',
      );
    }
    if (name === 'ParamList')
      return many(
        children(node).filter((c) => c.name === 'VariableName' && c.prevSibling?.name !== 'AssignOp'),
        'value',
        true,
      );
    if (name === 'ForStatement' || name === 'WithStatement') {
      const all = children(node);
      return many(
        all.filter((c) => c.name === 'VariableName' && ['for', 'as', ','].includes(c.prevSibling!.name)),
        'value',
      );
    }
    return [];
  }
  if (language === 'rs') {
    if (name === 'FunctionItem') return one(child(node, 'BoundIdentifier'), inside(node, /^(ImplItem|TraitItem)$/) ? 'method' : 'function');
    if (name === 'StructItem' || name === 'UnionItem' || name === 'TypeItem') return one(child(node, 'TypeIdentifier'), 'type');
    if (name === 'EnumItem') return one(child(node, 'TypeIdentifier'), 'enum');
    if (name === 'TraitItem') return one(child(node, 'TypeIdentifier'), 'interface');
    if (name === 'ModItem') return one(child(node, 'BoundIdentifier'), 'type');
    if (name === 'ConstItem' || name === 'StaticItem') return one(child(node, 'BoundIdentifier'), 'value');
    if (name === 'MacroDefinition') return one(child(node, 'Identifier'), 'function');
    if (name === 'LetDeclaration' || name === 'Parameter') return many(deep(node, 'BoundIdentifier'), 'value', true);
    return [];
  }
  if (language === 'go') {
    if (name === 'FunctionDecl') return one(child(node, 'DefName'), 'function');
    if (name === 'MethodDecl') return one(child(node, 'FieldName'), 'method');
    if (name === 'TypeSpec') return one(child(node, 'DefName'), has(node, 'InterfaceType') ? 'interface' : 'type');
    if (name === 'ConstSpec' || name === 'VarSpec' || name === 'VarDecl' || name === 'RangeClause')
      return many(
        children(node).filter((c) => c.name === 'DefName'),
        'value',
      );
    if (name === 'Parameter')
      return many(
        children(node).filter((c) => c.name === 'DefName'),
        'value',
        true,
      );
    return [];
  }
  if (language === 'java') {
    const def = child(node, 'Definition');
    if (name === 'ClassDeclaration' || name === 'RecordDeclaration') return one(def, 'class');
    if (name === 'InterfaceDeclaration' || name === 'AnnotationTypeDeclaration') return one(def, 'interface');
    if (name === 'EnumDeclaration') return one(def, 'enum');
    if (name === 'MethodDeclaration' || name === 'ConstructorDeclaration') return one(def, 'method');
    if (name === 'VariableDeclarator') return one(def, 'value');
    if (name === 'FormalParameter' || name === 'ForSpec') return one(def, 'value', true);
    return [];
  }
  if (language === 'c' || language === 'h' || language === 'cpp') {
    if (name === 'FunctionDefinition') return one(cName(node), inside(node, /^(ClassSpecifier|StructSpecifier)$/) ? 'method' : 'function');
    if (name === 'ClassSpecifier' || name === 'StructSpecifier' || name === 'UnionSpecifier')
      return has(node, 'FieldDeclarationList') ? one(child(node, 'TypeIdentifier'), 'class') : [];
    if (name === 'EnumSpecifier') return has(node, 'EnumeratorList') ? one(child(node, 'TypeIdentifier'), 'enum') : [];
    if (name === 'TypeDefinition')
      return one(
        children(node)
          .filter((c) => c.name === 'TypeIdentifier')
          .at(-1),
        'type',
      );
    if (name === 'NamespaceDefinition') return one(child(node, 'Identifier'), 'type');
    if (name === 'PreprocDirective') return one(child(node, 'Identifier'), 'value');
    if (name === 'FieldDeclaration') return has(node, 'FunctionDeclarator') ? one(cName(node), 'method') : [];
    if (name === 'Declaration') {
      if (has(node, 'FunctionDeclarator', 'PointerDeclarator') && deep(node, 'FunctionDeclarator').length)
        return one(cName(node), 'function');
      return children(node)
        .filter((c) => c.name === 'InitDeclarator')
        .flatMap((c) => one(child(c, 'Identifier') ?? deep(c, 'Identifier')[0], 'value'));
    }
    if (name === 'ParameterDeclaration') return one(child(node, 'Identifier') ?? deep(node, 'Identifier')[0], 'value', true);
    return [];
  }
  if (language === 'php') {
    const def = child(node, 'Name');
    if (name === 'FunctionDefinition') return one(def, 'function');
    if (name === 'MethodDeclaration') return one(def, 'method');
    if (name === 'ClassDeclaration' || name === 'TraitDeclaration') return one(def, 'class');
    if (name === 'InterfaceDeclaration') return one(def, 'interface');
    if (name === 'EnumDeclaration') return one(def, 'enum');
    if (name === 'VariableDeclarator') return one(def, 'value');
    if (name === 'Parameter') return one(child(node, 'VariableName'), 'value', true);
    return [];
  }
  // JavaScript, TypeScript, JSX and a Vue file's scripts
  const def = child(node, 'VariableDefinition');
  const member = child(node, 'PropertyDefinition', 'PrivatePropertyDefinition');
  const type = child(node, 'TypeDefinition');
  const isFunction = has(node, 'ArrowFunction', 'FunctionExpression');
  if (name === 'FunctionDeclaration' || name === 'AmbientFunctionDeclaration') return one(def, 'function');
  if (name === 'ClassDeclaration') return one(def, 'class');
  if (name === 'MethodDeclaration') return one(member, 'method');
  if (name === 'PropertyDeclaration') return one(member, isFunction ? 'method' : 'value');
  if (name === 'Property') return isFunction || has(node, 'ParamList') ? one(member, 'method') : [];
  if (name === 'InterfaceDeclaration') return one(type, 'interface');
  if (name === 'TypeAliasDeclaration') return one(type, 'type');
  if (name === 'EnumDeclaration') return one(type, 'enum');
  if (name === 'NamespaceDeclaration') return one(def, 'type');
  if (name === 'VariableDeclaration' || name === 'ForOfSpec' || name === 'ForInSpec' || name === 'CatchClause')
    return children(node)
      .flatMap((c) =>
        c.name === 'VariableDefinition' ? [c] : /Pattern$/.test(c.name) ? deep(c, 'VariableDefinition') : ([] as SyntaxNode[]),
      )
      .map((at) => ({ at, kind: valueKind(at) }));
  if (name === 'ParamList') return many(deep(node, 'VariableDefinition'), 'value', true);
  return [];
}

/** Whether the text at `offset` is code rather than a comment or a string. */
function codeAt(tree: Tree, offset: number): boolean {
  for (let node: SyntaxNode | null = tree.resolveInner(offset, 1); node; node = node.parent) {
    if (INSIDE.test(node.name)) return true;
    if (NOT_CODE.test(node.name)) return false;
  }
  return true;
}

/** Each declaration's depth: how many outlined ones hold it. */
export function nest(found: { decl: Decl; from: number; to: number }[]): Decl[] {
  const open: number[] = [];
  return found
    .sort((a, b) => a.from - b.from || b.to - a.to || a.decl.from - b.decl.from)
    .map(({ decl, from, to }) => {
      while (open.length && open.at(-1)! <= from) open.pop();
      decl.depth = open.length;
      if (!decl.local && decl.kind !== 'value') open.push(to);
      return decl;
    });
}

function treeDecls(tree: Tree, text: string, language: string): Decl[] {
  const starts = [0];
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) starts.push(i + 1);
  const lineOf = (at: number) => {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      if (starts[mid] <= at) low = mid;
      else high = mid - 1;
    }
    return low;
  };
  const make = (name: string, kind: SymbolKind, from: number): Decl => {
    const line = lineOf(from);
    return { name, kind, from, line: line + 1, column: from - starts[line], depth: 0, local: false };
  };
  const found: { decl: Decl; from: number; to: number }[] = [];
  const headings: Decl[] = [];
  tree.iterate({
    enter(ref) {
      if (language === 'md') {
        const level = /^(?:ATX|Setext)Heading(\d)$/.exec(ref.name)?.[1];
        if (!level) return;
        const line = text.slice(ref.from, ref.to).split('\n')[0];
        const name = line.replace(/^\s*#+\s*/, '').replace(/\s+#+\s*$/, '');
        if (name) headings.push({ ...make(name, 'heading', ref.from + line.indexOf(name)), depth: Number(level) - 1 });
        return;
      }
      const node = ref.node;
      for (const { at, kind, local } of declared(node, language)) {
        // `$name` in PHP is `name`
        const raw = text.slice(at.from, at.to);
        const skip = raw.startsWith('$') && language === 'php' ? 1 : 0;
        const decl = make(raw.slice(skip), kind, at.from + skip);
        const scope = enclosing(node);
        const member =
          kind === 'method' || MEMBER.test(node.name) || (language === 'py' && node.name === 'AssignStatement' && inClass(node));
        if (member) decl.member = true;
        if (local || (scope && !member)) {
          decl.local = true;
          const held = scope ?? node.parent!;
          decl.scope = [held.from, held.to];
        }
        found.push({ decl, from: node.from, to: node.to });
      }
    },
  });
  return language === 'md' ? headings : nest(found);
}

/** The declarations of `text` as the file at `path` reads them; null for a language with no symbols. */
export async function parseFile(path: string, text: string): Promise<ParsedFile | null> {
  const ext = extensionOf(path);
  const language = TREE[ext];
  if (!language) return patternParse(ext, text);
  const support = await languageFor(`x.${language}`, '')!.load();
  const tree = support.language.parser.parse(text);
  return { decls: treeDecls(tree, text, language), isCode: language === 'md' ? () => true : (offset) => codeAt(tree, offset) };
}
