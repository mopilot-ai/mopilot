// Auto-route replay's scoring and command: labels, metrics, the report, options and the written files.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { runScript, tempDir } from './support/scripts-shared-cli.ts';
import { turn } from './support/autoRouteReplay.ts';

const score = await import('../scripts/auto-route/replay/score.mjs');
const cli = await import('../scripts/auto-route/replay.mjs');

const made: string[] = [];
const scratch = () => {
  const dir = tempDir('auto-route-replay-');
  made.push(dir);
  return dir;
};
after(() => {
  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
});

test('bucketOf sizes by price, else by name', () => {
  assert.equal(score.bucketOf(null), null);
  assert.equal(score.bucketOf('claude-haiku-5-5'), 'small');
  assert.equal(score.bucketOf('claude-sonnet-5-5'), 'standard');
  assert.equal(score.bucketOf('claude-opus-5-5'), 'large');
  assert.equal(score.bucketOf('acme-mini'), 'small');
  assert.equal(score.bucketOf('acme'), 'standard');
  assert.equal(score.bucketOf('acme-pro'), 'large');
});

test('labelTurns reads heavy, light and trouble from what happened', () => {
  const labels = score.labelTurns([
    turn({ id: 'a', toolCalls: 15 }),
    turn({ id: 'b', outputTokens: 20_000 }),
    turn({ id: 'c', durationMs: 600_000 }),
    turn({ id: 'd', durationMs: null }),
    turn({ id: 'e', text: 'no, wrong' }),
    turn({ id: 'f', session: 's2', interrupted: true }),
    turn({ id: 'g', session: 's2', toolCalls: 1 }),
  ]);
  assert.deepEqual(
    labels.map((l: any) => [l.heavy, l.light, l.trouble]),
    [
      [true, false, false],
      [true, false, false],
      [true, false, false],
      [false, true, true],
      [false, true, false],
      [false, false, true],
      [false, false, false],
    ],
  );
});

test('spearman ranks with ties and is null for a constant series', () => {
  assert.equal(score.spearman([1, 2, 3], [10, 20, 30]), 1);
  assert.ok((score.spearman([1, 1, 2], [3, 2, 1]) ?? 0) < 0);
  assert.equal(score.spearman([1, 1, 1], [1, 2, 3]), null);
});

test('scoreRouter and renderReport compare a router with what ran', () => {
  const turns = [
    turn({ toolCalls: 20 }),
    turn({ toolCalls: 0, outputTokens: 10 }),
    turn({ toolCalls: 5, interrupted: true }),
    turn({ toolCalls: 2, model: 'unpriced-model' }),
    turn({ model: null }),
  ];
  const labels = score.labelTurns(turns);
  const own = turns.map((t: any) => ({ model: t.model, effort: t.effort }));
  const picks = [
    { model: 'claude-haiku-5-5', effort: 'low', ms: 100 },
    { model: 'claude-opus-5-5', effort: 'high', ms: 300 },
    { model: 'claude-haiku-5-5', effort: null, ms: 120 },
    { model: 'unpriced-model', effort: 'medium' },
    { model: 'claude-opus-5-5', effort: 'high' },
  ];
  const s = score.scoreRouter(turns, labels, picks, own);
  assert.equal(s.turns, 4);
  assert.equal(s.heavyUnderpowered, 1);
  assert.equal(s.troubleSmall, 1);
  assert.equal(s.lightOverpowered, 1);
  assert.equal(s.belowOwn, 0.5);
  assert.equal(s.sameAsOwn, 0.25);
  assert.ok(s.costVsOwn! > 0 && s.costVsOwn! < 1);
  assert.deepEqual(s.latency, { p50: 120, p95: 120, overWarmLimit: 1 / 3 });
  assert.equal(typeof s.workCorrelation, 'number');
  assert.deepEqual(s.efforts, { low: 1, high: 1, none: 1, medium: 1 });
  const ownScore = score.scoreRouter(turns, labels, own, own);
  assert.equal(ownScore.latency, null);
  const empty = score.scoreRouter(
    [turn({ model: 'mystery' })],
    score.labelTurns([turn()]),
    [{ model: 'mystery', effort: null }],
    [{ model: 'mystery', effort: null }],
  );
  assert.equal(empty.costVsOwn, null);
  assert.equal(empty.workCorrelation, null);
  assert.equal(empty.heavyUnderpowered, null);
  const md = score.renderReport(
    { turns: 5, scored: 4, since: '2026-12-01', harnesses: { claude: 5 }, notes: ['a note'] },
    { own: ownScore, test: s, empty },
  );
  assert.match(md, /\| test \| 50% \/ 25% \/ 25% \| 100% of 1 \|/);
  assert.match(md, /120 \/ 120 ms \(33% over 200 ms\)/);
  assert.match(md, /\| empty \| .* \| n\/a of 0 \|/);
  assert.match(md, /> a note/);
  assert.doesNotMatch(score.renderReport({ turns: 1, scored: 1, since: 'x', harnesses: {}, notes: [] }, { own: ownScore }), />/);
});

test('parseArgs reads every option and refuses bad ones', () => {
  const o = cli.parseArgs([
    '--days',
    '3',
    '--limit',
    '9',
    '--routers',
    'own,rules,',
    '--decisions',
    'rl=/x.jsonl',
    '--ladder',
    'codex=a,b',
    '--assets',
    '/a',
    '--out',
    '/o',
    '--claude-dir',
    '/c',
    '--codex-dir',
    '/d',
  ]);
  assert.equal(o.days, 3);
  assert.equal(o.limit, 9);
  assert.deepEqual(o.routers, ['own', 'rules']);
  assert.deepEqual(o.decisions, { rl: '/x.jsonl' });
  assert.deepEqual(o.ladder, { codex: ['a', 'b'] });
  assert.deepEqual([o.assets, o.out, o.claudeDir, o.codexDir], ['/a', '/o', '/c', '/d']);
  assert.deepEqual(cli.parseArgs([]).routers, cli.DEFAULT_ROUTERS);
  assert.throws(() => cli.parseArgs(['--days']), /needs a value/);
  assert.throws(() => cli.parseArgs(['--limit', '0']), /positive whole number/);
  assert.throws(() => cli.parseArgs(['--ladder', 'nothing']), /name=value/);
  assert.throws(() => cli.parseArgs(['--bogus', '1']), /Unknown option --bogus/);
});

test('setupsFor adds the models and efforts turns used; readDecisions reads picks by id', () => {
  const setups = cli.setupsFor(
    [
      turn({ model: 'claude-fable-5-2', effort: 'max' }),
      turn({ model: 'claude-opus-5-5', effort: 'high' }),
      turn({ harness: 'codex', model: 'gpt-6.2-sol', effort: null }),
      turn({ harness: 'acme', model: null, effort: 'low' }),
    ],
    { codex: ['gpt-6-luna'] },
  );
  assert.deepEqual(setups.claude.models, ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5', 'claude-fable-5-2']);
  assert.ok(setups.claude.efforts.includes('max'));
  assert.deepEqual(setups.codex.models, ['gpt-6-luna', 'gpt-6.2-sol']);
  assert.deepEqual(setups.acme, { models: [], efforts: ['low'] });
  const file = path.join(scratch(), 'd.jsonl');
  fs.writeFileSync(file, '{"id":"a","model":"m","effort":"e"}\n\n{"id":"b"}\n{"nope":1}\n');
  const byId = cli.readDecisions(file);
  assert.deepEqual(
    [...byId.entries()],
    [
      ['a', { model: 'm', effort: 'e' }],
      ['b', { model: null, effort: null }],
    ],
  );
});

test('loadSquilla finds the weights or says where it looked', async () => {
  const missing = await cli.loadSquilla('/nowhere', { findDir: () => null });
  assert.equal(missing.runtime, null);
  assert.match(missing.note, /not found in \/nowhere/);
  const seen: any[] = [];
  const loaded = await cli.loadSquilla(null, {
    findDir: (dirs: string[]) => (seen.push(dirs), '/found'),
    load: async (o: any) => ({ o }),
    ort: () => 'ort',
  });
  assert.deepEqual(loaded.runtime, { o: { dir: '/found', ort: 'ort' } });
  assert.match(loaded.note, /loaded from \/found in \d+ ms/);
  assert.ok(seen[0].some((d: string) => d.includes('/Applications/MoPilot.app')));
  const withOrt = await cli.loadSquilla('/given', { findDir: (dirs: string[]) => dirs[0], load: async (o: any) => o });
  assert.equal(typeof withOrt.runtime.ort.InferenceSession, 'function', "ONNX Runtime is loaded for the router's sessions");
  const real = await cli.loadSquilla(path.join(scratch(), 'empty'));
  assert.equal(real.runtime, null);
});

test('replay routes each session separately; examples list the heavy turns a router underpowered', async () => {
  const turns = [
    turn({ id: 'a', session: 's1', toolCalls: 30, text: 'first\n  task' }),
    turn({ id: 'b', session: 's2' }),
    turn({ id: 'c', session: 's1', harness: 'codex', model: 'gpt-6.2-sol' }),
  ];
  const seen: string[][] = [];
  const spy = {
    name: 'spy',
    route: async (ts: any[]) => (seen.push(ts.map((t) => t.id)), ts.map(() => ({ model: 'claude-haiku-5-5', effort: 'low' }))),
  };
  const picks = await cli.replay(turns, cli.setupsFor(turns, {}), [spy]);
  assert.deepEqual(seen, [['a'], ['b'], ['c']]);
  assert.equal(picks.spy.length, 3);
  const md = cli.examples(turns, score.labelTurns(turns), {
    own: turns,
    spy: picks.spy,
    none: [
      { model: null, effort: null },
      { model: null, effort: null },
      { model: null, effort: null },
    ],
  });
  assert.match(md, /## spy \(1\)/);
  assert.match(md, /claude-haiku-5-5 low ← ran claude-opus-5-5 medium, 30 tool calls: “first task”/);
  assert.match(md, /## none \(0\)/);
  assert.doesNotMatch(md, /## own/);
});

test('main replays a transcript folder and writes the report, turns and picks', async () => {
  const root = scratch();
  const claude = path.join(root, 'claude', 'p');
  fs.mkdirSync(claude, { recursive: true });
  const now = Date.now();
  const lines: string[] = [];
  ['Plan the refactor of the router', 'ok', 'no, that is wrong'].forEach((text, i) => {
    lines.push(
      JSON.stringify({
        type: 'user',
        uuid: `u${i}`,
        timestamp: new Date(now - 10_000 + i * 1000).toISOString(),
        message: { content: text },
      }),
    );
    lines.push(
      JSON.stringify({
        type: 'assistant',
        message: { model: 'claude-opus-5-5', usage: { output_tokens: 100 }, content: [{ type: 'tool_use' }] },
      }),
    );
  });
  fs.writeFileSync(path.join(claude, 's.jsonl'), [...lines, '{"type":"user" cut off'].join('\n'));
  const decisions = path.join(root, 'outside.jsonl');
  fs.writeFileSync(decisions, JSON.stringify({ id: 'u0', model: 'claude-sonnet-5-5', effort: 'low' }) + '\n');
  const out = path.join(root, 'out');
  const logs: string[] = [];
  const runtime = { predict: async () => ({ tierProbs: [1, 0, 0, 0], intentProbs: { new_task: 1, continue: 0, redo: 0 } }) };
  const args = ['--claude-dir', path.join(root, 'claude'), '--codex-dir', path.join(root, 'none'), '--out', out, '--days', '1'];
  const result = await cli.main([...args, '--decisions', `outside=${decisions}`], {
    log: (s: string) => logs.push(s),
    squilla: async () => ({ runtime, note: 'loaded' }),
  });
  assert.equal(result.turns.length, 3);
  assert.deepEqual(Object.keys(result.scores), ['own', 'squilla', 'rules', 'fixed-standard', 'fixed-large', 'outside', 'squilla-floor']);
  assert.equal(result.picks['squilla-floor'][0].model, 'claude-sonnet-5-5');
  for (const f of ['turns.jsonl', 'picks.jsonl', 'report.md', 'report.json', 'examples.md']) assert.ok(fs.existsSync(path.join(out, f)), f);
  assert.equal(fs.statSync(path.join(out, 'turns.jsonl')).mode & 0o777, 0o600, 'your requests stay readable by you only');
  assert.match(logs.join('\n'), /> loaded/);
  assert.match(logs.join('\n'), /> 1 transcript lines were not JSON/);
  const floorOnly = await cli.main([...args, '--routers', 'own,squilla-floor'], {
    log: () => {},
    squilla: async () => ({ runtime, note: 'loaded' }),
  });
  assert.deepEqual(Object.keys(floorOnly.picks), ['own', 'squilla-floor']);
  const noWeights = await cli.main([...args, '--routers', 'own,squilla'], {
    log: () => {},
    squilla: async () => ({ runtime: null, note: 'none' }),
  });
  assert.deepEqual(Object.keys(noWeights.picks), ['own']);
  // a folder and file from an earlier, looser run are made private again
  fs.chmodSync(out, 0o755);
  fs.chmodSync(path.join(out, 'turns.jsonl'), 0o644);
  const plain = await cli.main([...args, '--routers', 'own'], { log: () => {} });
  assert.deepEqual(Object.keys(plain.picks), ['own']);
  assert.equal(fs.statSync(out).mode & 0o777, 0o700);
  assert.equal(fs.statSync(path.join(out, 'turns.jsonl')).mode & 0o777, 0o600);
  await assert.rejects(
    cli.main([...args.slice(0, 4), '--out', path.join(process.cwd(), 'coverage', 'replay')], { log: () => {} }),
    /--out must be outside the repository/,
  );
  await assert.rejects(cli.main([...args.slice(0, 4), '--out', process.cwd()], { log: () => {} }), /outside the repository/);
  await assert.rejects(
    cli.main(['--claude-dir', path.join(root, 'none'), '--codex-dir', path.join(root, 'none'), '--out', out], { log: () => {} }),
    /No turns/,
  );
});

test('the command reports a bad option and exits non-zero', () => {
  const r = runScript('scripts/auto-route/replay.mjs', ['--bogus', '1']);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /Unknown option --bogus/);
});
