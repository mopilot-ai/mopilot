// What a compaction row says (src/lib/compactionRow.ts): sizes before and after, who started it, and adjacent rows merged into one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compactionRow, compactionSizes, mergeCompactions } from '../src/lib/compactionRow.ts';
import { presentItems, compactionLabel } from '../src/harness/codexTranslate.ts';

const c = (id: string, extra: Record<string, unknown> = {}) => ({ type: 'contextCompaction', id, trigger: null, ...extra });

test('sizes read as before and after, or what is known of them', () => {
  assert.equal(compactionSizes(182_000, 14_000), '182k → 14k tokens');
  assert.equal(compactionSizes(182_000, null), '182k tokens before');
  assert.equal(compactionSizes(null, 9000), '9k tokens after');
  assert.equal(compactionSizes(null, undefined), null);
});

test('a row says who started it: the user, the harness, or main while the chat sat idle; and takes its sizes from the facts by id', () => {
  assert.deepEqual(compactionRow({ id: 'a', trigger: 'manual' }, undefined), { label: 'Context compacted', sizes: null });
  assert.deepEqual(compactionRow({ id: 'a', trigger: 'auto' }, []), { label: 'Context automatically compacted', sizes: null });
  assert.deepEqual(compactionRow({ id: 'a', trigger: null }, [{ id: 'a', before: 10_000, after: 2000 }]), {
    label: 'Context automatically compacted',
    sizes: '10k → 2k tokens',
  });
  assert.deepEqual(compactionRow({ id: 'a', trigger: 'manual' }, [{ id: 'a', before: 10_000, after: 2000, auto: true }]), {
    label: 'Context compacted while idle',
    sizes: '10k → 2k tokens',
  });
  assert.equal(compactionLabel(null), 'Context automatically compacted');
});

test('adjacent compactions are one row: the first size before, the last after, the last summary, and how many', () => {
  const merged = mergeCompactions([
    c('a', { trigger: 'manual', summary: 'one' }),
    c('b', { trigger: 'manual', summary: 'two' }),
    c('d', { trigger: 'manual' }),
  ]);
  assert.equal(merged.length, 1);
  assert.deepEqual(merged[0], { type: 'contextCompaction', id: 'a', trigger: 'manual', summary: 'two', ids: ['a', 'b', 'd'] });
  assert.deepEqual(
    compactionRow(merged[0], [
      { id: 'a', before: 150_000, after: 90_000 },
      { id: 'd', before: 120_000, after: 8000 },
    ]),
    { label: 'Context compacted 3 times', sizes: '150k → 8k tokens' },
  );
  // one that is not the user's makes the row not the user's; none that says is none
  assert.equal(mergeCompactions([c('a', { trigger: 'manual' }), c('b', { trigger: 'auto' })])[0].trigger, 'auto');
  assert.equal(mergeCompactions([c('a'), c('b')])[0].trigger, null);
  // anything between them keeps them apart, and other items pass through
  const between = mergeCompactions([c('a'), { type: 'agentMessage', id: 'm' }, c('b')]);
  assert.deepEqual(
    between.map((i) => i.id),
    ['a', 'm', 'b'],
  );
  assert.deepEqual(
    presentItems([c('a'), c('b')]).map((i) => i.id),
    ['a'],
  );
});

test('a row read back from the transcript is matched by the summary line main saw, so its sizes and its "while idle" survive a reload', () => {
  const facts = [{ id: 'B', saved: 'S', before: 300_000, after: 21_000, auto: true as const }];
  assert.deepEqual(compactionRow({ id: 'S', trigger: 'manual' }, facts), {
    label: 'Context compacted while idle',
    sizes: '300k → 21k tokens',
  });
  assert.deepEqual(compactionRow({ id: 'B' }, facts).sizes, '300k → 21k tokens');
  assert.deepEqual(compactionRow({ id: 'other', trigger: 'manual' }, facts), { label: 'Context compacted', sizes: null });
});
