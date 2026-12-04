// The wire-shape snapshot of the two request schemas (docs/compatibility.md#the-wire-shape-snapshot): what each method's parser reads of a request, the features and limits, recorded under tests/fixtures/wire-shape/; recording a change that breaks an older peer needs a raised floor or a written reason.
//   node scripts/wire-shape.mjs            says what differs from the recorded snapshot
//   node scripts/wire-shape.mjs --record [--keep-floor "<why older peers still work>"]
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseAst } from 'vite';
import { allRaised, floorsNeeded, notesIn, recordedAtMain, sendersOf, unnoted } from './wireShapeBreaks.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
export const SNAPSHOT_DIR = path.join(ROOT, 'tests/fixtures/wire-shape');
/** The two channels: the schema file each one's parsers come from. */
export const CHANNELS = { remote: 'shared/remote/schema.mjs', host: 'shared/host/schema.mjs' };
/** A limit an older peer may already send up to: lowering it breaks that peer. */
const LIMIT = /^(MAX|DEFAULT)_[A-Z0-9_]+$/;

/** Every node of a tree. @param {any} node @param {(n: any) => void} visit */
function walk(node, visit) {
  if (Array.isArray(node)) return node.forEach((n) => walk(n, visit));
  if (!node || typeof node.type !== 'string') return;
  visit(node);
  for (const value of Object.values(node)) if (value && typeof value === 'object') walk(value, visit);
}

const isFunction = (/** @type {any} */ n) => /Function(Expression|Declaration)$/.test(n?.type ?? '');

/** @typedef {{ source: string, functions: Map<string, any[]>, imports: Map<string, { file: string, name: string }>, constants: [string, number][] }} Module */

/** The value of a numeric constant written as numbers and arithmetic, or null. @param {any} node @returns {number | null} */
function numberOf(node) {
  if (node?.type === 'Literal') return typeof node.value === 'number' ? node.value : null;
  if (node?.type !== 'BinaryExpression') return null;
  const [a, b] = [numberOf(node.left), numberOf(node.right)];
  if (a === null || b === null) return null;
  return node.operator === '*' ? a * b : node.operator === '+' ? a + b : node.operator === '-' ? a - b : null;
}

/** What one module declares: its named functions at any depth, what it imports from beside it, and its own limits. @param {string} file @param {string} source @returns {Module} */
export function readModule(file, source) {
  /** @type {Module} */
  const out = { source, functions: new Map(), imports: new Map(), constants: [] };
  const tree = parseAst(source);
  walk(tree, (n) => {
    const [name, fn] =
      n.type === 'FunctionDeclaration' ? [n.id?.name, n] : n.type === 'VariableDeclarator' ? [n.id?.name, n.init] : [undefined, null];
    if (name && isFunction(fn)) out.functions.set(name, [...(out.functions.get(name) ?? []), fn]);
    if (n.type === 'ImportDeclaration' && n.source.value.startsWith('.'))
      for (const s of n.specifiers)
        if (s.type === 'ImportSpecifier')
          out.imports.set(s.local.name, { file: path.posix.join(path.posix.dirname(file), n.source.value), name: s.imported.name });
  });
  for (const statement of /** @type {any} */ (tree).body) {
    const declared = statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement;
    if (declared?.type !== 'VariableDeclaration') continue;
    for (const d of declared.declarations) {
      const value = LIMIT.test(d.id.name ?? '') ? numberOf(d.init) : null;
      if (value !== null) out.constants.push([d.id.name, value]);
    }
  }
  return out;
}

/** The modules of a channel, read. @param {string[]} files @param {(f: string) => string} read @returns {Map<string, Module>} */
export const readModules = (files, read) => new Map(files.map((f) => [f, readModule(f, read(f))]));

/**
 * The functions a name means where it is used: that module's own, else what it imports under the name; a name neither gives (a helper
 * handed in by its caller) means the schema's function of that name, else every one. @param {string} name @param {string} file @param {Map<string, Module>} modules
 * @returns {{ fn: any, file: string }[]}
 */
function resolve(name, file, modules) {
  const here = modules.get(file);
  const local = here?.functions.get(name);
  if (local) return local.map((fn) => ({ fn, file }));
  const from = here?.imports.get(name);
  const imported = from && modules.get(from.file)?.functions.get(from.name);
  if (from && imported) return imported.map((fn) => ({ fn, file: from.file }));
  const all = [...modules].flatMap(([f, m]) => (m.functions.get(name) ?? []).map((fn) => ({ fn, file: f })));
  // a helper handed to a parser factory is the schema's own
  const schemas = all.filter((x) => x.file.endsWith('/schema.mjs'));
  return schemas.length ? schemas : all;
}

/** The dotted path an expression takes from one of `roots`, through `??`, `||`, `&&` and `?:`, or null. @param {any} node @param {Map<string, string>} roots @param {Map<string, string>} words @returns {string | null} */
function pathOf(node, roots, words) {
  if (node?.type === 'ChainExpression') return pathOf(node.expression, roots, words);
  if (node?.type === 'Identifier') return roots.has(node.name) ? /** @type {string} */ (roots.get(node.name)) : null;
  if (node?.type === 'LogicalExpression') return pathOf(node.left, roots, words) ?? pathOf(node.right, roots, words);
  if (node?.type === 'ConditionalExpression') return pathOf(node.consequent, roots, words) ?? pathOf(node.alternate, roots, words);
  if (node?.type !== 'MemberExpression') return null;
  const base = pathOf(node.object, roots, words);
  const key = keyOfMember(node, words);
  if (base === null || key === null) return null;
  return base ? `${base}.${key}` : key;
}

/** The field a member expression names: written out, or held in a variable whose word the caller passed. @param {any} node @param {Map<string, string>} words */
function keyOfMember(node, words) {
  if (!node.computed) return String(node.property.name);
  if (typeof node.property.value === 'string') return node.property.value;
  return node.property.type === 'Identifier' ? (words.get(node.property.name) ?? null) : null;
}

/** Methods of arrays and strings: reading one off a field is not a field of the request. */
const BUILTIN = new Set(
  'length map filter slice trim replace startsWith endsWith test includes some every join split toString toLowerCase forEach reduce find match at flatMap'.split(
    ' ',
  ),
);
/** Array methods that hand each entry to their callback. */
const EACH = new Set('map filter some every forEach find flatMap'.split(' '));

/**
 * Adds to `out` the fields a function reads of the request, following it into the helpers it is passed to and the callbacks that take
 * its entries.
 * @param {any} fn @param {{ file: string, bound: [number, string][], words?: Map<string, string>, modules: Map<string, Module>, out: Set<string>, stack: Set<any>, outer?: Map<string, string> }} o
 */
function readsOf(fn, o) {
  const { modules, out, stack, file } = o;
  if (stack.has(fn)) return;
  /** @type {Map<string, string>} */
  const roots = new Map(o.outer);
  const words = new Map(o.words);
  const bind = (/** @type {any} */ pattern, /** @type {string} */ base) => {
    if (pattern.type === 'AssignmentPattern') return bind(pattern.left, base);
    if (pattern.type === 'Identifier') return void roots.set(pattern.name, base);
    if (pattern.type !== 'ObjectPattern') return;
    for (const prop of pattern.properties) {
      if (prop.type !== 'Property') {
        out.add(base ? `${base}.*` : '*');
        continue;
      }
      const key = String(prop.key.name ?? prop.key.value);
      const next = base ? `${base}.${key}` : key;
      out.add(next);
      bind(prop.value, next);
    }
  };
  for (const [at, base] of o.bound) if (fn.params[at]) bind(fn.params[at], base);
  stack.add(fn);
  const taken = (/** @type {any} */ x) => pathOf(x, roots, words);
  /** A callback or a named helper that is handed the entries of `list`. */
  const entries = (/** @type {any} */ callee, /** @type {string} */ list) => {
    const each = `${list}[]`;
    if (isFunction(callee)) readsOf(callee, { ...o, bound: [[0, each]], words, outer: roots });
    else if (callee?.type === 'Identifier')
      for (const h of resolve(callee.name, file, modules))
        readsOf(h.fn, { ...o, file: h.file, bound: [[0, each]], words: undefined, outer: undefined });
  };
  // fields reached by a key held in a variable nobody gave a word for, or the request (or a part of it) taken whole
  const whole = (/** @type {any} */ x) => {
    const path_ = taken(x);
    if (path_ !== null) out.add(path_ ? `${path_}.*` : '*');
  };
  walk(fn.body, (n) => {
    if (n.type === 'VariableDeclarator' && n.init) {
      const from = taken(n.init);
      if (from !== null) bind(n.id, from);
    }
    if (n.type === 'ForOfStatement') {
      const list = taken(n.right);
      if (list !== null) bind(n.left.type === 'VariableDeclaration' ? n.left.declarations[0].id : n.left, `${list}[]`);
    }
    if (n.type === 'SpreadElement') whole(n.argument);
    if (n.type === 'MemberExpression') {
      if (keyOfMember(n, words) === null && n.property.type !== 'Literal') whole(n.object);
      const read = taken(n);
      if (read === null) return;
      const parts = read.split('.');
      if (parts.length > 1 && BUILTIN.has(parts[parts.length - 1])) parts.pop();
      out.add(parts.join('.'));
    }
    if (n.type !== 'CallExpression') return;
    if (n.callee.type === 'MemberExpression') {
      if (n.callee.object.name === 'Object') n.arguments.forEach(whole);
      const list = taken(n.callee.object);
      if (list !== null && EACH.has(n.callee.property.name)) entries(n.arguments[0], list);
      return;
    }
    if (n.callee.type !== 'Identifier') return;
    /** @type {[number, string][]} */
    const bound = [];
    n.arguments.forEach((/** @type {any} */ arg, /** @type {number} */ i) => {
      const passed = taken(arg);
      if (passed !== null) bound.push([i, passed]);
    });
    if (!bound.length) return;
    for (const h of resolve(n.callee.name, file, modules)) {
      // a field named by a word in the call: `field(p, 'signature')`
      const named = new Map(
        n.arguments.flatMap((/** @type {any} */ arg, /** @type {number} */ i) => {
          const word = typeof arg.value === 'string' ? arg.value : arg.type === 'Identifier' ? words.get(arg.name) : undefined;
          const param = h.fn.params[i]?.name;
          return word !== undefined && param ? [[param, word]] : [];
        }),
      );
      readsOf(h.fn, { ...o, file: h.file, bound, words: named, outer: undefined });
    }
  });
  stack.delete(fn);
}

/** A parser's own tree, from its source as the runtime holds it. @param {Function} parser */
function treeOf(parser) {
  const source = parser.toString();
  try {
    return /** @type {any} */ (parseAst(`(${source})`)).body[0].expression;
  } catch {
    // a method written in an object literal: `name(p) { … }`
    return /** @type {any} */ (parseAst(`({${source}})`)).body[0].expression.properties[0].value;
  }
}

/**
 * The fields one parser reads of a request, sorted. `*` when it takes the request whole or by a key nothing names.
 * @param {Function} parser @param {Map<string, Module>} modules
 */
export function fieldsRead(parser, modules) {
  const fn = treeOf(parser);
  const source = parser.toString();
  // the module it is written in, so that the names it calls mean what they mean there
  const file = [...modules].find(([, m]) => m.source.includes(source))?.[0] ?? '';
  /** @type {Set<string>} */
  const out = new Set();
  readsOf(fn, { file, bound: [[0, '']], modules, out, stack: new Set() });
  // a parser that hands the request back as it came
  if (fn.params[0]?.type === 'Identifier' && fn.body.type === 'Identifier' && fn.body.name === fn.params[0].name) out.add('*');
  return [...out].filter(Boolean).sort();
}

/** The modules a schema is made of: itself, what it imports from shared/, and the method files folder beside a host schema. @param {string} entry */
export function modulesOf(entry, read = (/** @type {string} */ f) => readFileSync(path.join(ROOT, f), 'utf8')) {
  const seen = new Set();
  const queue = [entry];
  const methods = path.posix.join(path.posix.dirname(entry), 'methods');
  if (existsSync(path.join(ROOT, methods)))
    queue.push(
      ...readdirSync(path.join(ROOT, methods))
        .filter((f) => f.endsWith('.mjs'))
        .map((f) => `${methods}/${f}`),
    );
  while (queue.length) {
    const file = /** @type {string} */ (queue.pop());
    if (seen.has(file)) continue;
    seen.add(file);
    walk(parseAst(read(file)), (n) => {
      const from = /^(Import|Export)/.test(n.type) && typeof n.source?.value === 'string' ? n.source.value : '';
      if (from.startsWith('.')) queue.push(path.posix.join(path.posix.dirname(file), from));
    });
  }
  return [...seen].filter((f) => f.startsWith('shared/') && f.endsWith('.mjs')).sort();
}

/**
 * The shape of one channel: each method, every limit its modules declare, the lists its schema exports (the features among them) and the protocol.
 * @param {Record<string, any>} schema the schema module @param {string[]} files its modules
 */
export function channelShape(schema, files, read = (/** @type {string} */ f) => readFileSync(path.join(ROOT, f), 'utf8')) {
  const modules = readModules(files, read);
  const methods = Object.fromEntries(
    Object.keys(schema.PARSERS)
      .sort()
      .map((name) => [
        name,
        {
          reads: fieldsRead(schema.PARSERS[name], modules),
          ...(schema.REQUIRES?.[name] ? { requires: [...schema.REQUIRES[name]].sort() } : {}),
        },
      ]),
  );
  const limits = Object.fromEntries(
    [...modules]
      .flatMap(([file, m]) => m.constants.map(([name, value]) => [`${file.replace(/^shared\/|\.mjs$/g, '')}:${name}`, value]))
      .sort(([a], [b]) => (a < b ? -1 : 1)),
  );
  const lists = Object.fromEntries(
    Object.keys(schema)
      .filter((k) => k !== 'FEATURES' && Array.isArray(schema[k]) && schema[k].every((/** @type {unknown} */ x) => typeof x === 'string'))
      .sort()
      .map((k) => [k, [...schema[k]].sort()]),
  );
  return {
    methods,
    limits,
    lists,
    features: [...(schema.FEATURES ?? [])].sort(),
    protocol: schema.PROTOCOL ? { ...schema.PROTOCOL } : null,
  };
}

/**
 * What changed between two shapes of a channel: what an older peer would notice, and what only adds.
 * @param {ReturnType<typeof channelShape>} before @param {ReturnType<typeof channelShape>} after @param {string} channel
 */
export function shapeDiff(before, after, channel) {
  /** @type {string[]} */
  const breaking = [];
  /** @type {string[]} */
  const added = [];
  const lists = (/** @type {string[]} */ was, /** @type {string[]} */ is) => ({
    gone: was.filter((x) => !is.includes(x)),
    new: is.filter((x) => !was.includes(x)),
  });
  for (const [name, was] of Object.entries(before.methods)) {
    const is = after.methods[name];
    if (!is) {
      breaking.push(`${channel}: removed method ${name}`);
      continue;
    }
    const reads = lists(was.reads, is.reads);
    breaking.push(...reads.gone.map((f) => `${channel}: ${name} no longer reads ${f}`));
    added.push(...reads.new.map((f) => `${channel}: ${name} reads ${f}`));
    const needs = lists(was.requires ?? [], is.requires ?? []);
    breaking.push(...needs.new.map((f) => `${channel}: ${name} now requires ${f}`));
    added.push(...needs.gone.map((f) => `${channel}: ${name} no longer requires ${f}`));
  }
  added.push(
    ...Object.keys(after.methods)
      .filter((n) => !before.methods[n])
      .map((n) => `${channel}: new method ${n}`),
  );
  const features = lists(before.features, after.features);
  breaking.push(...features.gone.map((f) => `${channel}: removed feature ${f}`));
  added.push(...features.new.map((f) => `${channel}: new feature ${f}`));
  for (const name of new Set([...Object.keys(before.lists), ...Object.keys(after.lists)])) {
    const list = lists(before.lists[name] ?? [], after.lists[name] ?? []);
    breaking.push(...list.gone.map((x) => `${channel}: ${name} lost ${x}`));
    added.push(...list.new.map((x) => `${channel}: ${name} gained ${x}`));
  }
  for (const [name, value] of Object.entries(before.limits)) {
    const now = after.limits[name];
    if (now === undefined) breaking.push(`${channel}: removed limit ${name}`);
    else if (now < value) breaking.push(`${channel}: lowered ${name} from ${value} to ${now}`);
    else if (now > value) added.push(`${channel}: raised ${name} from ${value} to ${now}`);
  }
  added.push(
    ...Object.keys(after.limits)
      .filter((n) => !(n in before.limits))
      .map((n) => `${channel}: new limit ${n}`),
  );
  if (JSON.stringify(before.protocol) !== JSON.stringify(after.protocol)) {
    // a higher floor refuses older peers; a lower minor says less than they may expect
    const kept =
      !before.protocol ||
      (!!after.protocol && after.protocol.minor >= before.protocol.minor && after.protocol.floor <= before.protocol.floor);
    (kept ? added : breaking).push(`${channel}: protocol ${JSON.stringify(before.protocol)} → ${JSON.stringify(after.protocol)}`);
  }
  return { breaking, added };
}

/** One entry a line, so two changes to different methods merge. @param {ReturnType<typeof channelShape>} shape */
export function serialize(shape) {
  const entries = (/** @type {Record<string, unknown>} */ of) =>
    Object.entries(of).map(([k, v]) => `    ${JSON.stringify(k)}: ${JSON.stringify(v)}`);
  const block = (/** @type {string[]} */ lines, open = '{', close = '}') =>
    lines.length ? `${open}\n${lines.join(',\n')}\n  ${close}` : `${open}${close}`;
  const features = shape.features.map((f) => `    ${JSON.stringify(f)}`);
  return `{\n  "protocol": ${JSON.stringify(shape.protocol)},\n  "features": ${block(features, '[', ']')},\n  "lists": ${block(entries(shape.lists))},\n  "limits": ${block(entries(shape.limits))},\n  "methods": ${block(entries(shape.methods))}\n}\n`;
}

/** The shapes and floors as the tree has them now. */
export async function currentShapes() {
  /** @type {Record<string, ReturnType<typeof channelShape>>} */
  const shapes = {};
  for (const [channel, entry] of Object.entries(CHANNELS))
    shapes[channel] = channelShape(await import(pathToFileURL(path.join(ROOT, entry)).href), modulesOf(entry));
  const { FLOORS } = await import('../shared/compat.mjs');
  return { shapes, floors: `${JSON.stringify(FLOORS, null, 2)}\n` };
}

/**
 * Compares the tree with the recorded snapshot in `dir`, and records it when asked. Recording a breaking change is refused unless the
 * floor of each side it breaks is raised too, or a reason older peers still work is given. Either way the break is noted beside
 * the snapshot.
 * @param {Awaited<ReturnType<typeof currentShapes>>} now
 * @param {{ dir?: string, record?: boolean, keepFloor?: string, day?: string, senders?: ReturnType<typeof sendersOf> }} [o]
 */
export function compare(
  now,
  { dir = SNAPSHOT_DIR, record = false, keepFloor = '', day = new Date().toISOString().slice(0, 10), senders } = {},
) {
  const file = (/** @type {string} */ name) => path.join(dir, `${name}.json`);
  const read = (/** @type {string} */ name) => (existsSync(file(name)) ? readFileSync(file(name), 'utf8') : '');
  const floorsRecorded = read('floors');
  /** @type {string[]} */
  const breaking = [];
  /** @type {string[]} */
  const added = [];
  let same = floorsRecorded === now.floors;
  for (const [channel, shape] of Object.entries(now.shapes)) {
    const recorded = read(channel);
    same &&= recorded === serialize(shape);
    if (!recorded) continue;
    const diff = shapeDiff(JSON.parse(recorded), shape, channel);
    breaking.push(...diff.breaking);
    added.push(...diff.added);
  }
  if (!record || same) return { same, breaking, added, recorded: false, refused: false };
  const asked = breaking.length ? (senders ?? sendersOf()) : null;
  const floors = breaking.map((b) => floorsNeeded(b, /** @type {NonNullable<typeof asked>} */ (asked)));
  // the breaks whose sides did not all get a higher floor
  const unanswered = breaking.filter((_, i) => !allRaised(floors[i], floorsRecorded, now.floors));
  if (unanswered.length && !keepFloor.trim())
    return {
      same,
      breaking,
      added,
      recorded: false,
      refused: true,
      needed: [...new Set(unanswered.flatMap((b) => floors[breaking.indexOf(b)]))],
    };
  mkdirSync(dir, { recursive: true });
  for (const [channel, shape] of Object.entries(now.shapes)) writeFileSync(file(channel), serialize(shape));
  writeFileSync(file('floors'), now.floors);
  if (breaking.length) {
    mkdirSync(path.join(dir, 'notes'), { recursive: true });
    const slug = breaking[0]
      .replace(/[^A-Za-z0-9]+/g, '-')
      .slice(0, 60)
      .replace(/-$/, '');
    const why = unanswered.length ? `Floors kept: ${keepFloor.trim()}` : `Floors raised: ${[...new Set(floors.flat())].join(', ')}`;
    writeFileSync(path.join(dir, 'notes', `${day}-${slug}.md`), `# Wire break\n\n${why}\n\n${breaking.map((b) => `- ${b}`).join('\n')}\n`);
  }
  return { same, breaking, added, recorded: true, refused: false };
}

/**
 * The breaks since main that no note lists, whatever recorded them (an edit by hand included); null when this checkout has no
 * history of main to compare with.
 * @param {{ dir?: string, run?: (args: string[]) => string }} [o]
 */
export function breaksWithoutNote({ dir = SNAPSHOT_DIR, run } = {}) {
  const before = recordedAtMain(Object.keys(CHANNELS), run);
  if (!before) return null;
  const breaking = Object.entries(before).flatMap(
    ([channel, text]) => shapeDiff(JSON.parse(text), JSON.parse(readFileSync(path.join(dir, `${channel}.json`), 'utf8')), channel).breaking,
  );
  return unnoted(breaking, notesIn(dir));
}

/** What to do about a difference, in words. @param {ReturnType<typeof compare>} result */
export function report(result) {
  if (result.recorded) return 'Recorded the wire shape.';
  if (result.same) return 'The wire shape matches the snapshot.';
  const lines = [...result.breaking.map((b) => `breaking  ${b}`), ...result.added.map((a) => `added     ${a}`)];
  const todo = result.breaking.length
    ? `An older peer would notice this. Keep the old field, or raise ${result.needed?.join(' and ') ?? 'the floor of each side it breaks'} in shared/compat.mjs (with a row in docs/compatibility.md), then record; if older peers still work, record with --keep-floor "<why>".`
    : 'Record it: node scripts/wire-shape.mjs --record';
  return `${result.refused ? 'Not recorded. ' : 'The wire shape differs from tests/fixtures/wire-shape/. '}\n${lines.join('\n')}\n${todo}`;
}

/** The command: says what differs, or records it. Returns the exit code. @param {string[]} args @param {{ dir?: string, log?: (line: string) => void }} [o] */
export async function main(args, { dir, log = console.log } = {}) {
  const why = args.indexOf('--keep-floor');
  const result = compare(await currentShapes(), {
    dir,
    record: args.includes('--record'),
    keepFloor: why >= 0 ? (args[why + 1] ?? '') : '',
  });
  log(report(result));
  return result.same || result.recorded ? 0 : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  process.exitCode = await main(process.argv.slice(2));
