// The source of what a component draws with: its own declaration and every one that it names, in its file or another, all the way down.
import { readFileSync } from 'node:fs';
import { moduleFacts, resolveModule } from '../../scripts/load-order.mjs';

interface Module {
  facts: ReturnType<typeof moduleFacts>;
  /** Top-level name -> its declaration. */
  nodes: Map<string, any>;
  text: string;
}

const modules = new Map<string, Module>();
function moduleOf(file: string): Module {
  const known = modules.get(file);
  if (known) return known;
  const text = readFileSync(file, 'utf8');
  const facts = moduleFacts(file, text);
  const nodes = new Map<string, any>();
  for (const st of facts.program.body as any[]) {
    const decl = st.type.startsWith('Export') ? st.declaration : st;
    if (st.type === 'ExportDefaultDeclaration') nodes.set('default', decl);
    if (decl?.id) nodes.set(decl.id.name, decl);
    for (const d of decl?.declarations ?? []) if (d.id.type === 'Identifier') nodes.set(d.id.name, d);
  }
  const made = { facts, nodes, text };
  modules.set(file, made);
  return made;
}

/** A type draws nothing; the name of a property, an attribute or a member refers to nothing. */
const NOT_A_USE: Record<string, string> = {
  JSXAttribute: 'name',
  JSXMemberExpression: 'property',
  MemberExpression: 'property',
  Property: 'key',
};
const TYPES = /^(?:typeAnnotation|typeArguments|typeParameters|returnType)$/;

interface Uses {
  names: Set<string>;
  /** The members it takes of something (`parts.Banner`, `{ Banner } = parts`): of a table of components only these are drawn. */
  members: Set<string>;
  /** The files it loads only when it is drawn (`lazy(() => import('…'))`). */
  loads: Set<string>;
  /** Where in the file it draws something `shut` holds back. */
  cuts: [number, number][];
}
/** The id in `tab === 'id' && …`, which draws the rest only on that tab. */
const tabAt = (node: any): string | undefined =>
  node.type === 'LogicalExpression' && node.operator === '&&' && node.left.operator === '===' ? node.left.right.value : undefined;
/** What a declaration uses, without what stands on a tab that is `shut`. */
function usesOf(
  node: any,
  shut: (tab: string) => boolean,
  uses: Uses = { names: new Set(), members: new Set(), loads: new Set(), cuts: [] },
): Uses {
  if (Array.isArray(node)) for (const n of node) usesOf(n, shut, uses);
  else if (typeof node?.type === 'string') {
    const tab = tabAt(node);
    if (typeof tab === 'string' && shut(tab)) return uses.cuts.push([node.start, node.end]), uses;
    if (node.type === 'Identifier' || node.type === 'JSXIdentifier') uses.names.add(node.name);
    if (node.type === 'ImportExpression') uses.loads.add(node.source.value);
    const skipped = node.computed ? undefined : NOT_A_USE[node.type];
    if (skipped === 'property' || skipped === 'key') uses.members.add(node[skipped].name ?? node[skipped].value);
    for (const [key, value] of Object.entries(node))
      if (value && typeof value === 'object' && !TYPES.test(key) && key !== skipped) usesOf(value, shut, uses);
  }
  return uses;
}

/** The entries of a table (`const PARTS = { … }`) that a use of `members` takes: all of them where none is named (`PARTS[h]`). */
function entriesOf(node: any, members: Set<string>): any[] | null {
  let value = node.type === 'VariableDeclarator' ? node.init : null;
  while (value?.type === 'TSAsExpression' || value?.type === 'TSSatisfiesExpression') value = value.expression;
  if (value?.type !== 'ObjectExpression') return null;
  const taken = value.properties.filter((p: any) => p.type !== 'Property' || p.computed || members.has(p.key.name ?? p.key.value));
  return taken.some((p: any) => p.type === 'Property') ? taken : value.properties;
}

/** The source of every declaration that `name` of `file` draws with, from the files `within` matches, while the tabs `shut` names are. */
export function drawnFrom(file: string, name: string, within: RegExp, shut: (tab: string) => boolean = () => false): string[] {
  const seen = new Map<string, string>();
  const visit = (at: string, wanted: string, members: Set<string>) => {
    if (!within.test(at)) return;
    const { facts, nodes, text } = moduleOf(at);
    const node = nodes.get(wanted);
    const entries = node && entriesOf(node, members);
    // a declaration is read once, a table once for each set of entries, and a name from elsewhere once for each use of it
    const part = entries ? entries.map((e: any) => e.start) : node ? [] : [...members].sort();
    const id = `${at}#${wanted}:${part.join()}`;
    if (seen.has(id)) return;
    seen.set(id, '');
    if (!node) {
      const from = facts.imports.get(wanted) ?? facts.exported.get(wanted);
      if (from) 'from' in from ? visit(from.from, from.name, members) : visit(at, from.local, members);
      return;
    }
    const taken: any[] = entries ?? [node];
    const uses = usesOf(taken, shut);
    const open = uses.cuts.reduceRight((all, [from, to]) => all.slice(0, from) + ' '.repeat(to - from) + all.slice(to), text);
    seen.set(id, taken.map((n) => open.slice(n.start, n.end)).join('\n'));
    // a table hands on what is asked of it: `PARTS[h].Banner` asks its entry for Banner
    const asked = entries ? members : uses.members;
    for (const used of uses.names) if (nodes.has(used) || facts.imports.has(used)) visit(at, used, asked);
    for (const load of uses.loads) {
      const lazy = resolveModule(load, at)!;
      // `.then((m) => ({ default: m.Page }))` names one of the file's exports; without it the file's default is meant
      const picked = [...moduleOf(lazy).nodes.keys()].filter((n) => text.slice(node.start, node.end).includes(`m.${n} `));
      for (const n of picked.length ? picked : ['default']) visit(lazy, n, asked);
    }
  };
  visit(file, name, new Set());
  return [...seen.values()].filter(Boolean);
}
