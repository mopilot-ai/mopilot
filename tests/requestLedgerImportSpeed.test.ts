// The imported usage's cost (electron/ledger importStore.cjs, importIndex.cjs): the store read a piece at a time, a question
// about some days touching only those, a press with nothing new writing nothing, and the same figures as a walk over every
// request whatever the time zone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import {
  ALL,
  DAY,
  T0,
  counted,
  dayOf,
  fresh,
  iso,
  none,
  on,
  rec,
  roots,
  tmp,
  total,
  transcripts,
  writes,
} from './support/ledgerImportKit.ts';

const require = createRequire(import.meta.url);

test('the store is read a piece at a time, never as one, and other work runs between the pieces', async () => {
  const dir = tmp();
  const root = tmp();
  transcripts(root, 300, 5);
  await fresh(dir).importOutside(roots(root), on);
  const { fsp, reads } = counted();
  let pauses = 0;
  const imp = fresh(dir, { fsp, pause: async () => void pauses++ });
  assert.equal(total(await imp.rows(ALL, none())), 1500);
  const sum = reads.reduce((a, b) => a + b, 0);
  const pieces = fs.readdirSync(path.join(dir, 'imported')).filter((n) => n !== 'manifest.json');
  assert.ok(pieces.length > 32, `${pieces.length} pieces`);
  assert.ok(Math.max(...reads) < sum / 4, `the largest read is ${Math.max(...reads)} of ${sum}`);
  assert.ok(pauses >= pieces.length);
});

test('a question about one day looks at that day’s requests only', async () => {
  const dir = tmp();
  const root = tmp();
  transcripts(root, 100, 20);
  const imp = fresh(dir);
  await imp.importOutside(roots(root), on);
  await imp.rows(ALL, none());
  let looked = 0;
  const keys = new (class extends Set<string> {
    has(k: string) {
      looked++;
      return super.has(k);
    }
  })();
  const today = dayOf(T0);
  assert.equal(total(await imp.rows({ from: today, to: today, oldest: '0000-00-00' }, { keys, spans: new Map() })), 20);
  assert.equal(looked, 20, 'of 2,000 imported');
});

test('a press with nothing new writes nothing and reads no piece', async () => {
  const dir = tmp();
  const root = tmp();
  transcripts(root, 50, 2);
  await fresh(dir).importOutside(roots(root), on);
  const { fsp, reads } = counted();
  const { done, write } = writes();
  const imp = fresh(dir, { fsp, write });
  const found = await imp.importOutside(roots(root), on);
  assert.equal(found.claude.read, 0);
  assert.deepEqual(done, []);
  assert.equal(reads.length, 1, 'the manifest alone');
});

/** The figures as a walk over every request gives them: each id once (most output, the first file's on a tie), by local day. */
function walked(files: Record<string, any[][]>, range: { from: string; to: string }, keys: Set<string>, spans: Map<string, string>) {
  const byId = new Map<string, any[]>();
  for (const file of Object.keys(files).sort())
    for (const r of files[file]) {
      const had = byId.get(r[0]);
      if (!had || r[5] > had[5]) byId.set(r[0], r);
    }
  const out = new Map<string, number[]>();
  for (const r of byId.values()) {
    const day = dayOf(Date.parse(r[2]));
    const last = spans.get(r[1]);
    if (keys.has(r[0]) || (last && r[2] <= last) || day < range.from || day > range.to) continue;
    const t = out.get(day) ?? [0, 0, 0];
    out.set(day, [t[0] + 1, t[1] + r[4], t[2] + r[5]]);
  }
  return [...out].sort();
}
const byDay = (rows: any[]) => {
  const out = new Map<string, number[]>();
  for (const r of rows) {
    const t = out.get(r.day) ?? [0, 0, 0];
    out.set(r.day, [t[0] + r.requests, t[1] + r.in, t[2] + r.out]);
  }
  return [...out].sort();
};

test('the same figures as a walk over every request: midnight, another time zone, copies across files, MoPilot’s own', async () => {
  const { spanKey } = require('../electron/ledger/backfill.cjs');
  const tz = process.env.TZ;
  try {
    process.env.TZ = 'Asia/Shanghai';
    const dir = tmp();
    const root = tmp();
    const made: Record<string, any[][]> = {};
    const midnight = Date.parse('2026-11-20T16:00:00.000Z');
    for (let f = 0; f < 80; f++) {
      const lines: string[] = [];
      const list: any[][] = [];
      const add = (id: string, session: string, ms: number, i: number, out: number) => {
        lines.push(rec(id, iso(ms), { session, in: i, out }));
        list.push([id, session, iso(ms), 'm', i, out]);
      };
      for (let n = 0; n < 8; n++) add(`r${f}-${n}`, `s${f}`, midnight - 3 * DAY + (f * 8 + n) * 1_234_567, n + 1, n);
      // a second either side of a midnight, and copies of one id: more output wins, and on a tie the first file's
      add(`edge-${f}`, `s${f}`, midnight + (f % 2 ? 1000 : -1000), 1, 1);
      add('copied', 'sc', midnight + f * 3_600_000, f + 1, f % 3);
      made[path.join(root, `f${f}.jsonl`)] = list;
      fs.writeFileSync(path.join(root, `f${f}.jsonl`), lines.join(''));
    }
    const imp = fresh(dir);
    await imp.importOutside(roots(root), on);
    const keys = new Set(['r3-1', 'r70-2', 'edge-5']);
    const spans = new Map([['s9', iso(midnight)]]);
    const live = () => ({
      keys,
      spans: new Map([[spanKey('claude', 's9'), { first: iso(0), last: iso(midnight) }]]),
    });
    for (const zone of ['Asia/Shanghai', 'America/Los_Angeles', 'Pacific/Kiritimati', 'UTC']) {
      process.env.TZ = zone;
      for (const range of [
        ALL,
        { from: '2026-11-20', to: '2026-11-20', oldest: '0000-00-00' },
        { from: '2026-11-21', to: '2026-11-22', oldest: '0000-00-00' },
      ])
        assert.deepEqual(byDay(await imp.rows(range, live())), walked(made, range, keys, spans), `${zone} ${range.from}`);
    }
  } finally {
    if (tz === undefined) delete process.env.TZ;
    else process.env.TZ = tz;
  }
});
