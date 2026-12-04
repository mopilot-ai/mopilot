// The wire-shape recorder (scripts/wire-shape.mjs): the fields a parser reads, what an older peer would notice, and when a record is refused.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  channelShape,
  compare,
  fieldsRead,
  modulesOf,
  main as command,
  breaksWithoutNote,
  readModules,
  report,
  serialize,
  shapeDiff,
} from '../scripts/wire-shape.mjs';
import { allRaised, clientSources, floorsNeeded, notesIn, sendersOf, unnoted } from '../scripts/wireShapeBreaks.mjs';

// the parsers below name helpers that live only in the source text the modules are read from
declare const chatOf: any,
  pick: any,
  loop: any,
  nested: any,
  unnamed: any,
  field: any,
  copy: any,
  entry: any,
  twin: any,
  handed: any,
  rest: any,
  spread: any;
const helpers = `
const chatOf = (p) => p.chatId;
function pick(params, extra) { const { model, effort: e = 1, ...rest } = params; return [model, e, rest, extra]; }
const loop = (p) => loop(p) + p.looped;
const nested = ({ deep: { value } }) => value;
const field = (p, name, max) => p[name].slice(0, max);
const copy = (p) => { const o = p ?? {}; const g = o.given && typeof o === 'object' ? o.given : {}; return g.iab || o.token; };
const entry = (m) => m.chatId;
import { twin } from './other.mjs';
export const MAX_PATH = 4 * 1024;
const rest = (p) => { const { ...all } = p.quoted; const [first] = p.pair; return [all, first]; };
const spread = ({ 'a-b': dashed, ...others }) => [dashed, others];
const [UNNAMED_A] = [1];
let MAX_UNSET;
const DEFAULT_PAGE = 5 + 1 - 2;
const MAX_WORD = 'x';
const MAX_ODD = 4 / 2;
const MAX_CALL = Math.max(1) * 2;
`;
const other = `export const twin = (p) => p.mine; const handed = (p) => p.fromOther;`;
const sources: Record<string, string> = {
  'shared/a.mjs': helpers,
  'shared/other.mjs': other,
  'shared/third.mjs': 'const twin = (p) => p.notMine;',
};
const files = Object.keys(sources);
const modules = readModules(files, (f: string) => sources[f]);
const reads = (parser: Function) => fieldsRead(parser, modules);

test('a parser’s fields: its own, its helpers’, nested ones, and what it takes whole', () => {
  assert.deepEqual(
    reads((p: any) => ({ id: chatOf(p), t: p.tab?.url, n: p['name'], long: p.text.length })),
    ['chatId', 'name', 'tab', 'tab.url', 'text'],
  );
  assert.deepEqual(
    reads((p: any) => pick(p, p.extra)),
    ['*', 'effort', 'extra', 'model'],
  );
  assert.deepEqual(
    reads((p: any) => loop(p)),
    ['looped'],
  );
  assert.deepEqual(
    reads((p: any) => nested(p)),
    ['deep', 'deep.value'],
  );
  assert.deepEqual(
    reads((p: any) => p),
    ['*'],
  );
  assert.deepEqual(
    reads(() => ({})),
    [],
  );
  assert.deepEqual(
    reads((p: any) => ({ ...p.form })),
    ['form', 'form.*'],
  );
  assert.deepEqual(
    reads((p: any) => Object.keys(p).map((k: string) => p[k])),
    ['*'],
  );
  assert.deepEqual(
    reads((p: any) => {
      const q = p.quiet;
      return q.start ?? p.list[0];
    }),
    ['list', 'quiet', 'quiet.start'],
  );
  const { shorthand } = {
    shorthand(p: any) {
      return p.a + unnamed(1, p.b);
    },
  };
  assert.deepEqual(reads(shorthand), ['a', 'b']);
});

test('fields named by a word, reached through `??` and `?:`, or read of each entry', () => {
  assert.deepEqual(
    reads((p: any) => field(p, 'signature', 200)),
    ['signature'],
  );
  assert.deepEqual(
    reads((p: any) => copy(p)),
    ['given', 'given.iab', 'token'],
  );
  assert.deepEqual(
    reads((p: any) => p.moved.map((m: any) => [m.epoch, p.outer])),
    ['moved', 'moved[].epoch', 'outer'],
  );
  assert.deepEqual(
    reads((p: any) => p.moved.every(entry)),
    ['moved', 'moved[].chatId'],
  );
  assert.deepEqual(
    reads((p: any) => p.moved.map(2)),
    ['moved'],
  );
  assert.deepEqual(
    reads((p: any) => {
      for (const { id } of p.list) void id;
      let one: any;
      for (one of p.more) void one.name;
    }),
    ['list', 'list[].id', 'more', 'more[].name'],
  );
});

test('a helper’s name means what it means where it is used', () => {
  assert.deepEqual(
    reads((p: any) => twin(p)),
    ['mine', 'notMine'],
    'a parser from no module: every namesake',
  );
  const written = '(p) => { return twin(p) }';
  const own = readModules(files, (f: string) => (f === 'shared/a.mjs' ? `${helpers}\nconst use = ${written};` : sources[f]));
  assert.deepEqual(fieldsRead((0, eval)(written), own), ['mine'], 'the import wins over a namesake elsewhere');
  assert.deepEqual(
    reads((p: any) => handed(p)),
    ['fromOther'],
  );
});

const schema = (over: object = {}) => ({
  PARSERS: { 'a.one': (p: any) => p.x, 'a.two': (p: any) => p.y },
  REQUIRES: { 'a.two': ['b', 'a'] },
  CAPABILITY_KEYS: ['y', 'x'],
  NOT_WORDS: [1],
  FEATURES: ['b', 'a'],
  PROTOCOL: { minor: 1, floor: 1 },
  ...over,
});
const limits = (text: string) => () => text;
const shape = (over?: object, constants = 'const MAX_TEXT = 10; const DEFAULT_PAGE = 5;') =>
  channelShape(schema(over), ['shared/a.mjs'], limits(constants));

test('a channel’s shape: methods, the limits of its modules, exported lists, features and protocol', () => {
  assert.deepEqual(shape(), {
    methods: { 'a.one': { reads: ['x'] }, 'a.two': { reads: ['y'], requires: ['a', 'b'] } },
    limits: { 'a:DEFAULT_PAGE': 5, 'a:MAX_TEXT': 10 },
    lists: { CAPABILITY_KEYS: ['x', 'y'] },
    features: ['a', 'b'],
    protocol: { minor: 1, floor: 1 },
  });
  assert.deepEqual(channelShape({ PARSERS: {} }, [], limits('')), { methods: {}, limits: {}, lists: {}, features: [], protocol: null });
  assert.deepEqual(channelShape({ PARSERS: {} }, ['shared/a.mjs'], (f) => sources[f]).limits, { 'a:DEFAULT_PAGE': 4, 'a:MAX_PATH': 4096 });
  assert.deepEqual(JSON.parse(serialize(shape())), shape());
  assert.deepEqual(JSON.parse(serialize(channelShape({ PARSERS: {} }, [], limits('')))).methods, {});
});

test('what an older peer would notice is breaking; what only adds is not', () => {
  assert.deepEqual(shapeDiff(shape(), shape(), 'h'), { breaking: [], added: [] });
  const broken = shapeDiff(
    shape(),
    shape(
      {
        PARSERS: { 'a.two': (p: any) => p.z, 'a.three': () => 1 },
        REQUIRES: { 'a.two': ['a', 'c'] },
        CAPABILITY_KEYS: ['x', 'z'],
        NEW_KEYS: ['n'],
        FEATURES: ['a', 'c'],
        PROTOCOL: { minor: 2, floor: 2 },
      },
      'const MAX_TEXT = 9; const MAX_NEW = 1;',
    ),
    'h',
  );
  assert.deepEqual(broken.breaking, [
    'h: removed method a.one',
    'h: a.two no longer reads y',
    'h: a.two now requires c',
    'h: removed feature b',
    'h: CAPABILITY_KEYS lost y',
    'h: removed limit a:DEFAULT_PAGE',
    'h: lowered a:MAX_TEXT from 10 to 9',
    'h: protocol {"minor":1,"floor":1} → {"minor":2,"floor":2}',
  ]);
  assert.deepEqual(broken.added, [
    'h: a.two reads z',
    'h: a.two no longer requires b',
    'h: new method a.three',
    'h: new feature c',
    'h: CAPABILITY_KEYS gained z',
    'h: NEW_KEYS gained n',
    'h: new limit a:MAX_NEW',
  ]);
  const grew = shapeDiff(shape(), shape({ PROTOCOL: { minor: 2, floor: 1 } }, 'const MAX_TEXT = 11; const DEFAULT_PAGE = 5;'), 'h');
  assert.deepEqual(grew.breaking, []);
  assert.equal(grew.added.length, 2);
  assert.equal(shapeDiff(shape(), shape({ PROTOCOL: undefined, CAPABILITY_KEYS: undefined }), 'h').breaking.length, 3);
  assert.deepEqual(shapeDiff(shape({ PROTOCOL: undefined }), shape(), 'h').breaking, []);
  assert.equal(shapeDiff(shape(), shape({ PROTOCOL: { minor: 0, floor: 0 } }), 'h').breaking.length, 1);
});

const floorsFile = (floors: Record<string, string> = {}) => {
  const of = (pair: string, side: string) => floors[`${pair}.${side}`] ?? '0.0.0';
  return `${JSON.stringify({
    phoneMac: { phone: of('phoneMac', 'phone'), mac: of('phoneMac', 'mac') },
    macHost: { mac: of('macHost', 'mac') },
    phoneHost: { phone: of('phoneHost', 'phone') },
  })}\n`;
};
const both = () => ({ mac: true, phone: true });

test('a break asks for the floor of each side it breaks, and no other', () => {
  const senders = sendersOf({ mac: "call('only.mac'); call('two.ends')", phone: 'ask("only.phone"); ask(`two.ends`)' });
  const needed = (line: string) => floorsNeeded(line, senders);
  assert.deepEqual(needed('remote: removed method only.mac'), ['phoneMac.phone']);
  assert.deepEqual(needed('host: removed method only.mac'), ['macHost.mac']);
  assert.deepEqual(needed('host: only.phone no longer reads x'), ['phoneHost.phone']);
  assert.deepEqual(needed('host: two.ends now requires y'), ['macHost.mac', 'phoneHost.phone']);
  assert.deepEqual(needed('host: removed method nobody.says'), ['macHost.mac', 'phoneHost.phone']);
  assert.deepEqual(needed('host: removed feature b'), ['macHost.mac', 'phoneHost.phone']);
  assert.equal(allRaised(['phoneMac.phone'], '', floorsFile({ 'phoneMac.phone': '1.0.0' })), false);
  assert.equal(allRaised(['phoneMac.phone'], floorsFile(), floorsFile({ 'phoneMac.mac': '1.0.0' })), false, 'the other side');
  assert.equal(allRaised(['macHost.mac', 'phoneHost.phone'], floorsFile(), floorsFile({ 'macHost.mac': '1.0.0' })), false);
  assert.equal(allRaised(['phoneHost.host'], '{}', '{"phoneHost":{"host":"1.0.0"}}'), true);
  assert.equal(allRaised(['phoneMac.phone'], floorsFile({ 'phoneMac.phone': '1.0.0' }), floorsFile()), false, 'lowered');
  const real = clientSources();
  assert.deepEqual(sendersOf(real)('chat.send'), { mac: true, phone: true });
  assert.deepEqual(sendersOf()('no.such.method'), { mac: false, phone: false });
});

test('recording: additions freely; a break only with its sides’ floors raised or a written reason, and always noted', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wire-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const now = (over?: object, floors = floorsFile()) => ({ shapes: { host: shape(over) }, floors });
  const first = compare(now(), { dir });
  assert.deepEqual([first.same, first.recorded], [false, false]);
  assert.equal(compare(now(), { dir, record: true }).recorded, true);
  const clean = compare(now(), { dir, record: true });
  assert.deepEqual([clean.same, clean.recorded], [true, false]);
  assert.equal(report(clean), 'The wire shape matches the snapshot.');
  const more = { FEATURES: ['a', 'b', 'c'] };
  assert.match(report(compare(now(more), { dir })), /differs[\s\S]*added {5}host: new feature c\nRecord it/);
  assert.equal(report(compare(now(more), { dir, record: true })), 'Recorded the wire shape.');
  assert.equal(notesIn(dir), '');
  const cut = { FEATURES: ['a'] };
  const refused = compare(now(cut), { dir, record: true, keepFloor: '  ', senders: both });
  assert.deepEqual([refused.refused, refused.recorded, refused.needed], [true, false, ['macHost.mac', 'phoneHost.phone']]);
  assert.match(report(refused), /^Not recorded\. [\s\S]*breaking {2}host: removed feature b[\s\S]*raise macHost\.mac and phoneHost\.phone/);
  assert.match(report(compare(now(cut), { dir })), /raise the floor of each side it breaks/);
  // one side raised, or a pair of the other channel, answers nothing
  for (const floors of [{ 'macHost.mac': '1.0.0' }, { 'phoneMac.phone': '1.0.0' }] as Record<string, string>[])
    assert.equal(compare(now(cut, floorsFile(floors)), { dir, record: true, senders: both }).refused, true);
  assert.equal(compare(now(cut), { dir, record: true, keepFloor: 'Nothing reads b.', day: '2026-12-04', senders: both }).recorded, true);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'notes')), ['2026-12-04-host-removed-feature-b.md']);
  assert.match(notesIn(dir), /Floors kept: Nothing reads b\.[\s\S]*- host: removed feature b/);
  const raised = floorsFile({ 'macHost.mac': '1.0.0', 'phoneHost.phone': '1.0.0' });
  assert.equal(compare(now({ FEATURES: [] }, raised), { dir, record: true, day: '2026-12-05' }).recorded, true);
  assert.match(notesIn(dir), /Floors raised: macHost\.mac, phoneHost\.phone[\s\S]*- host: removed feature a/);
  assert.deepEqual(unnoted(['host: removed feature a', 'host: removed feature z'], notesIn(dir)), ['host: removed feature z']);
});

test('a break since main without its note is found, however the snapshot was edited', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wire-main-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const was = serialize(shape());
  fs.writeFileSync(path.join(dir, 'host.json'), serialize(shape({ FEATURES: ['a'] })));
  const run = (args: string[]) => {
    if (args[0] === 'merge-base') return 'abc\n';
    if (args[1] === 'abc:tests/fixtures/wire-shape/host.json') return was;
    throw new Error('main had not recorded it');
  };
  assert.deepEqual(breaksWithoutNote({ dir, run }), ['host: removed feature b']);
  fs.mkdirSync(path.join(dir, 'notes'));
  fs.writeFileSync(path.join(dir, 'notes/n.md'), '- host: removed feature b\n');
  assert.deepEqual(breaksWithoutNote({ dir, run }), []);
  const shallow = () => {
    throw new Error('no origin/main');
  };
  assert.equal(breaksWithoutNote({ dir, run: shallow }), null);
  assert.ok(Array.isArray(breaksWithoutNote()) || breaksWithoutNote() === null);
});

test('the modules a schema is made of are those it imports from shared/, with its method files', () => {
  const host = modulesOf('shared/host/schema.mjs');
  for (const file of ['shared/host/protocol.mjs', 'shared/remote/schema.mjs', 'shared/host/methods/momo.mjs'])
    assert.ok(host.includes(file), file);
  assert.ok(modulesOf('shared/remote/schema.mjs').includes('shared/remote/momoSchema.mjs'));
  assert.deepEqual(
    modulesOf('shared/x/a.mjs', (f) => (f === 'shared/x/a.mjs' ? "export * from './b.mjs'; import 'node:fs';" : '')),
    ['shared/x/a.mjs', 'shared/x/b.mjs'],
  );
});

test('the command says what differs and exits by it', () => {
  const run = spawnSync(process.execPath, ['scripts/wire-shape.mjs'], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.match(run.stdout, /matches the snapshot/);
});

test('a helper handed to a parser factory is the schema’s own', () => {
  const own = readModules(['shared/x/schema.mjs', 'shared/other.mjs'], (f: string) =>
    f === 'shared/other.mjs' ? sources[f] : 'const handed = (p) => p.fromSchema;',
  );
  assert.deepEqual(
    fieldsRead((p: any) => handed(p), own),
    ['fromSchema'],
  );
});

test('rest and literal keys of a pattern are fields too', () => {
  assert.deepEqual(
    reads((p: any) => (globalThis as any).rest ?? rest(p)),
    ['pair', 'quoted', 'quoted.*'],
  );
  assert.deepEqual(
    reads((p: any) => spread(p)),
    ['*', 'a-b'],
  );
});

test('the command exits 1 on a difference, records on request, and wants a reason for a break', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wire-cmd-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const said: string[] = [];
  const log = (m: string) => void said.push(m);
  assert.equal(await command([], { dir, log }), 1);
  assert.equal(await command(['--record'], { dir, log }), 0);
  const file = path.join(dir, 'remote.json');
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('"methods": {', '"methods": {\n    "gone.method": {"reads":[]},'));
  assert.equal(await command(['--record', '--keep-floor'], { dir, log }), 1);
  assert.match(said.at(-1)!, /Not recorded/);
  assert.equal(await command(['--record', '--keep-floor', 'Never shipped.'], { dir, log }), 0);
  assert.equal(await command([], { dir, log }), 0);
});
