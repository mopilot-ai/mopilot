// Auto-route replay's scoring: how each router's picks line up with the work your turns actually took, and the report.
import { costOf, priceFor } from '../../../shared/host/prices.mjs';
import { EFFORT_SCALE, sizeClass } from '../../../shared/autoRoute.mjs';
import { CORRECTION } from './routers.mjs';

/** @typedef {import('./transcripts.mjs').Turn} Turn */
/** @typedef {import('./routers.mjs').Pick} Pick */

/** A turn that took this much work needed a capable model: tool calls, output tokens, or minutes. */
export const HEAVY = Object.freeze({ toolCalls: 15, outputTokens: 20_000, minutes: 10 });
/** A turn this small (no tool call, a short answer) needed little. */
export const LIGHT = Object.freeze({ outputTokens: 2_000 });
/** The weakest efforts: thinking a heavy turn should not be held to. */
const LOW_EFFORTS = new Set(['none', 'minimal', 'low']);
const BUCKETS = /** @type {const} */ (['small', 'standard', 'large']);
const WARM_LIMIT_MS = 200;

/**
 * A model's size bucket: by its output price where it has one (under $2 per million small, under $15 standard), else by
 * its name (shared/autoRoute.mjs sizeClass), which does not know every family's size words.
 * @param {string | null} model
 * @returns {'small' | 'standard' | 'large' | null}
 */
export function bucketOf(model) {
  if (!model) return null;
  const price = priceFor(model);
  if (price) return price.output < 2 ? 'small' : price.output < 15 ? 'standard' : 'large';
  const c = sizeClass(model);
  return c <= 1 ? 'small' : c === 2 ? 'standard' : 'large';
}

/** A pick's strength for ordering, for a pick with a model: its bucket, then its effort (none said counts as medium). */
const rankOf = (/** @type {Pick} */ p) =>
  BUCKETS.indexOf(/** @type {any} */ (bucketOf(p.model))) * 10 + Math.max(0, EFFORT_SCALE.indexOf(p.effort ?? 'medium'));

/** Whether a pick with a model holds a turn to a small model or one of the weakest efforts. */
export const underpowered = (/** @type {Pick} */ p) => bucketOf(p.model) === 'small' || LOW_EFFORTS.has(/** @type {string} */ (p.effort));

/**
 * What each turn turned out to need, read from what happened: heavy, light, and trouble (stopped, or the next request
 * in its session says it was wrong).
 * @param {Turn[]} turns oldest first
 */
export function labelTurns(turns) {
  /** @type {Map<string, Turn>} */
  const nextOf = new Map();
  /** @type {Map<string, Turn>} */
  const lastIn = new Map();
  for (const t of turns) {
    const prev = lastIn.get(t.session);
    if (prev) nextOf.set(prev.id, t);
    lastIn.set(t.session, t);
  }
  return turns.map((t) => {
    const heavy = t.toolCalls >= HEAVY.toolCalls || t.outputTokens >= HEAVY.outputTokens || (t.durationMs ?? 0) >= HEAVY.minutes * 60_000;
    const light = !heavy && t.toolCalls === 0 && t.outputTokens < LIGHT.outputTokens && !t.interrupted;
    const next = nextOf.get(t.id);
    const trouble = t.interrupted || (!!next && CORRECTION.test(next.text));
    return { heavy, light, trouble };
  });
}

const share = (/** @type {number} */ n, /** @type {number} */ d) => (d ? n / d : null);

/**
 * Spearman's rank correlation of two equal-length series (average ranks for ties); null when either is constant.
 * @param {number[]} a @param {number[]} b
 */
export function spearman(a, b) {
  const ranks = (/** @type {number[]} */ xs) => {
    const order = xs.map((v, i) => [v, i]).sort((x, y) => x[0] - y[0]);
    const r = new Array(xs.length);
    for (let i = 0; i < order.length; ) {
      let j = i;
      while (j + 1 < order.length && order[j + 1][0] === order[i][0]) j++;
      for (let k = i; k <= j; k++) r[order[k][1]] = (i + j) / 2;
      i = j + 1;
    }
    return r;
  };
  const ra = ranks(a);
  const rb = ranks(b);
  const mean = (/** @type {number[]} */ xs) => xs.reduce((s, v) => s + v, 0) / xs.length;
  const ma = mean(ra);
  const mb = mean(rb);
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < ra.length; i++) {
    num += (ra[i] - ma) * (rb[i] - mb);
    da += (ra[i] - ma) ** 2;
    db += (rb[i] - mb) ** 2;
  }
  return da && db ? num / Math.sqrt(da * db) : null;
}

/** The value at fraction `q` of a non-empty list. */
const quantile = (/** @type {number[]} */ xs, /** @type {number} */ q) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * (s.length - 1)))];
};

/**
 * One router's scores over the turns it picked for (a turn it gave no model is left out), against what ran.
 * @param {Turn[]} turns @param {ReturnType<typeof labelTurns>} labels @param {Pick[]} picks @param {Pick[]} own
 */
export function scoreRouter(turns, labels, picks, own) {
  const idx = turns.map((_, i) => i).filter((i) => picks[i]?.model && own[i]?.model);
  const count = (/** @type {(i: number) => boolean} */ f) => idx.filter(f).length;
  const bucket = (/** @type {number} */ i) => bucketOf(picks[i].model);
  const heavy = idx.filter((i) => labels[i].heavy);
  const light = idx.filter((i) => labels[i].light);
  const trouble = idx.filter((i) => labels[i].trouble);
  let chosen = 0;
  let ran = 0;
  for (const i of idx) {
    const a = costOf(turns[i].usage, priceFor(picks[i].model));
    const b = costOf(turns[i].usage, priceFor(own[i].model));
    if (a === null || b === null) continue;
    chosen += a;
    ran += b;
  }
  const ms = idx.map((i) => picks[i].ms).filter((v) => typeof v === 'number');
  const tally = (/** @type {(i: number) => string} */ f) =>
    idx.reduce((m, i) => ((m[f(i)] = (m[f(i)] ?? 0) + 1), m), /** @type {Record<string, number>} */ ({}));
  return {
    turns: idx.length,
    buckets: Object.fromEntries(
      BUCKETS.map((b) => [
        b,
        share(
          count((i) => bucket(i) === b),
          idx.length,
        ),
      ]),
    ),
    models: tally((i) => /** @type {string} */ (picks[i].model)),
    efforts: tally((i) => picks[i].effort ?? 'none'),
    heavyTurns: heavy.length,
    heavyUnderpowered: share(heavy.filter((i) => underpowered(picks[i])).length, heavy.length),
    troubleTurns: trouble.length,
    troubleSmall: share(trouble.filter((i) => bucket(i) === 'small').length, trouble.length),
    lightTurns: light.length,
    lightOverpowered: share(
      light.filter(
        (i) => bucket(i) === 'large' && EFFORT_SCALE.indexOf(/** @type {string} */ (picks[i].effort)) >= EFFORT_SCALE.indexOf('high'),
      ).length,
      light.length,
    ),
    belowOwn: share(
      count((i) => rankOf(picks[i]) < rankOf(own[i])),
      idx.length,
    ),
    sameAsOwn: share(
      count((i) => picks[i].model === own[i].model && picks[i].effort === own[i].effort),
      idx.length,
    ),
    costVsOwn: ran ? chosen / ran : null,
    workCorrelation:
      idx.length > 2
        ? spearman(
            idx.map((i) => rankOf(picks[i])),
            idx.map((i) => turns[i].toolCalls),
          )
        : null,
    latency: ms.length
      ? { p50: quantile(ms, 0.5), p95: quantile(ms, 0.95), overWarmLimit: share(ms.filter((v) => v > WARM_LIMIT_MS).length, ms.length) }
      : null,
  };
}

const pct = (/** @type {number | null} */ v) => (v === null ? 'n/a' : `${Math.round(v * 100)}%`);
const fix = (/** @type {number | null} */ v, /** @type {number} */ d = 2) => (v === null ? 'n/a' : v.toFixed(d));

/**
 * The report as Markdown: one row per router, then each router's models and efforts.
 * @param {{ turns: number, scored: number, since: string, harnesses: Record<string, number>, notes: string[] }} meta
 * @param {Record<string, ReturnType<typeof scoreRouter>>} scores
 */
export function renderReport(meta, scores) {
  const lines = [
    '# Auto-route replay',
    '',
    `${meta.turns} turns since ${meta.since} (${Object.entries(meta.harnesses)
      .map(([h, n]) => `${h} ${n}`)
      .join(', ')}); ${meta.scored} ran on a known model and are scored.`,
    '',
    `Heavy: ≥${HEAVY.toolCalls} tool calls, ≥${HEAVY.outputTokens} output tokens or ≥${HEAVY.minutes} min. Trouble: stopped, or the next request corrects it. Light: no tool call and <${LIGHT.outputTokens} output tokens.`,
    'Cost holds each turn’s real tokens fixed and reprices them, so it ignores how a different model or effort would change the tokens.',
    '',
    '| Router | Small / standard / large | Heavy turns underpowered | Trouble turns on small | Light turns on large+high | Below your pick | Same as your pick | Cost vs yours | Tracks work (ρ) | Latency p50 / p95 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
  ];
  for (const [name, s] of Object.entries(scores)) {
    const b = s.buckets;
    const latency = s.latency
      ? `${fix(s.latency.p50, 0)} / ${fix(s.latency.p95, 0)} ms (${pct(s.latency.overWarmLimit)} over ${WARM_LIMIT_MS} ms)`
      : '–';
    lines.push(
      `| ${name} | ${pct(b.small)} / ${pct(b.standard)} / ${pct(b.large)} | ${pct(s.heavyUnderpowered)} of ${s.heavyTurns} | ${pct(s.troubleSmall)} of ${s.troubleTurns} | ${pct(s.lightOverpowered)} of ${s.lightTurns} | ${pct(s.belowOwn)} | ${pct(s.sameAsOwn)} | ${fix(s.costVsOwn)}× | ${fix(s.workCorrelation)} | ${latency} |`,
    );
  }
  lines.push('');
  for (const [name, s] of Object.entries(scores)) {
    const list = (/** @type {Record<string, number>} */ m) =>
      Object.entries(m)
        .sort((x, y) => y[1] - x[1])
        .map(([k, n]) => `${k} ${n}`)
        .join(', ');
    lines.push(`- **${name}**: ${list(s.models)}; effort ${list(s.efforts)}`);
  }
  if (meta.notes.length) lines.push('', ...meta.notes.map((n) => `> ${n}`));
  return `${lines.join('\n')}\n`;
}
