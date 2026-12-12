// Replays your recorded Claude Code and Codex turns through candidate Auto routers and reports how each would have picked.
//   npm run auto-route:replay [-- --days 30] [--limit 1500] [--routers own,squilla,squilla-floor,rules,fixed-standard,fixed-large]
//     [--decisions name=picks.jsonl] [--ladder claude=claude-haiku-5-5,claude-sonnet-5-5] [--assets <dir>] [--out <dir>]
// The turns, picks and report stay in --out (default: a folder in the temp directory): they hold your requests' text.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { collectTurns } from './replay/transcripts.mjs';
import { externalRouter, fixedRouter, floorPicks, ownRouter, rulesRouter, squillaRouter, untimedSquilla } from './replay/routers.mjs';
import { labelTurns, renderReport, scoreRouter, underpowered } from './replay/score.mjs';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/** Each harness's models and efforts besides the ones your turns used (the catalogs Auto would read). */
export const DEFAULT_SETUPS = Object.freeze({
  claude: { models: ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5'], efforts: ['low', 'medium', 'high', 'xhigh', 'max'] },
  codex: { models: [], efforts: ['low', 'medium', 'high', 'xhigh'] },
});
export const DEFAULT_ROUTERS = ['own', 'squilla', 'squilla-floor', 'rules', 'fixed-standard', 'fixed-large'];
const SHOWN_EXAMPLES = 12;

/**
 * The command line as options; an unknown flag or a malformed value is an error.
 * @param {string[]} argv
 */
export function parseArgs(argv) {
  const o = {
    days: 30,
    limit: 1500,
    routers: DEFAULT_ROUTERS,
    /** @type {Record<string, string>} */ decisions: {},
    /** @type {Record<string, string[]>} */ ladder: {},
    /** @type {string | null} */ assets: null,
    out: path.join(os.tmpdir(), 'mopilot-auto-route-replay'),
    claudeDir: path.join(os.homedir(), '.claude', 'projects'),
    codexDir: path.join(os.homedir(), '.codex', 'sessions'),
  };
  const pair = (/** @type {string} */ v, /** @type {string} */ flag) => {
    const at = v.indexOf('=');
    if (at < 1) throw new Error(`${flag} takes name=value`);
    return [v.slice(0, at), v.slice(at + 1)];
  };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    const value = argv[i + 1];
    if (value === undefined) throw new Error(`${flag} needs a value`);
    i++;
    if (flag === '--days' || flag === '--limit') {
      const n = Number(value);
      if (!Number.isInteger(n) || n <= 0) throw new Error(`${flag} takes a positive whole number`);
      o[flag === '--days' ? 'days' : 'limit'] = n;
    } else if (flag === '--routers') o.routers = value.split(',').filter(Boolean);
    else if (flag === '--decisions') {
      const [name, file] = pair(value, flag);
      o.decisions[name] = file;
    } else if (flag === '--ladder') {
      const [harness, ids] = pair(value, flag);
      o.ladder[harness] = ids.split(',').filter(Boolean);
    } else if (flag === '--assets') o.assets = value;
    else if (flag === '--out') o.out = value;
    else if (flag === '--claude-dir') o.claudeDir = value;
    else if (flag === '--codex-dir') o.codexDir = value;
    else throw new Error(`Unknown option ${flag}`);
  }
  return o;
}

/**
 * Each harness's setup: its listed models (a --ladder replaces the default list) plus every model its turns ran on,
 * and its efforts plus every effort its turns used.
 * @param {import('./replay/transcripts.mjs').Turn[]} turns @param {Record<string, string[]>} ladder
 */
export function setupsFor(turns, ladder) {
  /** @type {Record<string, { models: string[], efforts: string[] }>} */
  const setups = {};
  for (const t of turns) {
    const base = /** @type {Record<string, { models: string[], efforts: string[] }>} */ (DEFAULT_SETUPS)[t.harness] ?? {
      models: [],
      efforts: [],
    };
    const s = (setups[t.harness] ??= { models: [...(ladder[t.harness] ?? base.models)], efforts: [...base.efforts] });
    if (t.model && !s.models.includes(t.model)) s.models.push(t.model);
    if (t.effort && !s.efforts.includes(t.effort)) s.efforts.push(t.effort);
  }
  return setups;
}

/** A JSONL file of picks by turn id, as an outside router writes them for turns.jsonl. */
export function readDecisions(/** @type {string} */ file) {
  /** @type {Map<string, { model?: string | null, effort?: string | null }>} */
  const byId = new Map();
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    const d = JSON.parse(line);
    if (typeof d?.id === 'string') byId.set(d.id, { model: d.model ?? null, effort: d.effort ?? null });
  }
  return byId;
}

/**
 * A loaded SquillaRouter runtime from the first installed copy of its weights (the given folder, else the installed
 * app's, else this checkout's build/vendor), or why there is none.
 * @param {string | null} assets
 * @param {{ findDir?: (dirs: string[]) => string | null, load?: (o: { dir: string, ort: any }) => Promise<any>, ort?: () => any }} [deps]
 */
export async function loadSquilla(assets, deps = {}) {
  const { candidateDirs, findAssetsDir } = require('../../electron/autoRoute/squilla/assets.cjs');
  const {
    findDir = findAssetsDir,
    load = require('../../electron/autoRoute/squilla/router.cjs').loadRuntime,
    ort = () => require('onnxruntime-node'),
  } = deps;
  const dirs = assets
    ? [assets]
    : candidateDirs({ resourcesPath: '/Applications/MoPilot.app/Contents/Resources', appRoot: root, userData: undefined });
  const dir = findDir(dirs);
  if (!dir)
    return { runtime: null, note: `SquillaRouter weights not found in ${dirs.join(', ')} (npm run auto-route:parity fetches them).` };
  const started = performance.now();
  const runtime = await load({ dir, ort: ort() });
  return {
    runtime,
    note: `SquillaRouter loaded from ${dir} in ${Math.round(performance.now() - started)} ms (the app gives a turn 200 ms).`,
  };
}

/**
 * Every router's picks for every turn, session by session, in turn order.
 * @param {import('./replay/transcripts.mjs').Turn[]} turns oldest first
 * @param {ReturnType<typeof setupsFor>} setups
 * @param {import('./replay/routers.mjs').Router[]} routers
 */
export async function replay(turns, setups, routers) {
  /** @type {Map<string, number[]>} */
  const sessions = new Map();
  turns.forEach((t, i) => {
    const key = `${t.harness}\n${t.session}`;
    if (!sessions.has(key)) sessions.set(key, []);
    /** @type {number[]} */ (sessions.get(key)).push(i);
  });
  /** @type {Record<string, import('./replay/routers.mjs').Pick[]>} */
  const picks = {};
  for (const router of routers) {
    const all = new Array(turns.length);
    for (const idx of sessions.values()) {
      const own = idx.map((i) => turns[i]);
      const got = await router.route(own, setups[own[0].harness]);
      idx.forEach((i, k) => (all[i] = got[k]));
    }
    picks[router.name] = all;
  }
  return picks;
}

/**
 * @param {string[]} argv
 * @param {{ log?: (s: string) => void, squilla?: typeof loadSquilla }} [deps]
 */
export async function main(argv, { log = console.log, squilla: loadRouter = loadSquilla } = {}) {
  const o = parseArgs(argv);
  const since = Date.now() - o.days * 86_400_000;
  let unreadable = 0;
  const onBad = () => void unreadable++;
  const out = path.resolve(o.out);
  // the outputs hold your requests' text: never somewhere a commit could pick them up
  if (out === root || out.startsWith(root + path.sep)) throw new Error(`--out must be outside the repository (${root}).`);
  // a turn that never reached a model (a usage limit) is still routed, as the app routes it, but is not scored
  const turns = await collectTurns({ claudeDir: o.claudeDir, codexDir: o.codexDir, since, limit: o.limit, onBad });
  const notes = unreadable ? [`${unreadable} transcript lines were not JSON (a transcript still being written) and were skipped.`] : [];
  if (!turns.some((t) => t.model)) throw new Error(`No turns that ran on a model in the last ${o.days} days.`);
  const setups = setupsFor(turns, o.ladder);
  /** @type {import('./replay/routers.mjs').Router[]} */
  const routers = [ownRouter()];
  /** @type {import('./replay/routers.mjs').Router | null} */
  let squilla = null;
  if (o.routers.some((r) => r.startsWith('squilla'))) {
    const loaded = await loadRouter(o.assets);
    notes.push(loaded.note);
    if (loaded.runtime) routers.push((squilla = squillaRouter(untimedSquilla(loaded.runtime))));
  }
  if (o.routers.includes('rules')) routers.push(rulesRouter());
  if (o.routers.includes('fixed-standard')) routers.push(fixedRouter('fixed-standard', 2, 'medium'));
  if (o.routers.includes('fixed-large')) routers.push(fixedRouter('fixed-large', 3, 'high'));
  for (const [name, file] of Object.entries(o.decisions)) routers.push(externalRouter(name, readDecisions(file)));
  const picks = await replay(turns, setups, routers);
  if (squilla && o.routers.includes('squilla-floor')) {
    picks['squilla-floor'] = turns.map((t, i) => floorPicks([picks.squilla[i]], setups[t.harness], 2)[0]);
  }
  if (!o.routers.includes('squilla') && picks.squilla) delete picks.squilla;

  const labels = labelTurns(turns);
  const scores = Object.fromEntries(Object.entries(picks).map(([name, p]) => [name, scoreRouter(turns, labels, p, picks.own)]));
  const harnesses = turns.reduce((m, t) => ((m[t.harness] = (m[t.harness] ?? 0) + 1), m), /** @type {Record<string, number>} */ ({}));
  for (const [h, s] of Object.entries(setups))
    notes.push(`${h} models Auto could pick: ${s.models.join(', ')}; efforts ${s.efforts.join(', ')}.`);
  const report = renderReport(
    { turns: turns.length, scored: scores.own.turns, since: new Date(since).toISOString().slice(0, 10), harnesses, notes },
    scores,
  );

  fs.mkdirSync(out, { recursive: true, mode: 0o700 });
  // a folder or file from an earlier run keeps its old mode unless it is set again
  fs.chmodSync(out, 0o700);
  const write = (/** @type {string} */ name, /** @type {string} */ body) => {
    fs.writeFileSync(path.join(out, name), body, { mode: 0o600 });
    fs.chmodSync(path.join(out, name), 0o600);
  };
  write('turns.jsonl', turns.map((t) => JSON.stringify(t)).join('\n') + '\n');
  write(
    'picks.jsonl',
    turns
      .map((t, i) => JSON.stringify({ id: t.id, ...labels[i], ...Object.fromEntries(Object.entries(picks).map(([n, p]) => [n, p[i]])) }))
      .join('\n') + '\n',
  );
  write('report.json', JSON.stringify({ notes, scores }, null, 2));
  write('report.md', report);
  write('examples.md', examples(turns, labels, picks));
  log(report);
  log(`Wrote turns.jsonl, picks.jsonl, report.md, report.json and examples.md to ${out}`);
  return { turns, picks, scores, report };
}

/** Per router, heavy turns it gave a small model or low effort, with the start of the request: where it would have hurt. */
export function examples(
  /** @type {import('./replay/transcripts.mjs').Turn[]} */ turns,
  /** @type {ReturnType<typeof labelTurns>} */ labels,
  /** @type {Record<string, import('./replay/routers.mjs').Pick[]>} */ picks,
) {
  const out = ['# Heavy turns each router underpowered', ''];
  for (const [name, p] of Object.entries(picks)) {
    if (name === 'own') continue;
    const hits = turns.map((t, i) => ({ t, p: p[i], l: labels[i] })).filter((x) => x.l.heavy && x.p.model && underpowered(x.p));
    out.push(`## ${name} (${hits.length})`, '');
    for (const x of hits.slice(-SHOWN_EXAMPLES)) {
      const said = x.t.text.replace(/\s+/g, ' ').slice(0, 160);
      out.push(`- ${[x.p.model, x.p.effort].join(' ')} ← ran ${[x.t.model, x.t.effort].join(' ')}, ${x.t.toolCalls} tool calls: “${said}”`);
    }
    out.push('');
  }
  return `${out.join('\n')}\n`;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    // main fails only with an Error that says what to fix
    console.error(error.message);
    process.exitCode = 1;
  });
}
