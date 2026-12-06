// The cost of a long streamed reply per 16 ms frame: 10,000 tokens (about 45,000 characters) paced, parsed, annotated and faded on a fake clock, so a frame never grows with the length of the reply.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/phone/component-kit';

const base = '../mobile/src/ui/render/';
const { Reveal } = await import(`${base}reveal`);
const { annotate, fadeEnd, liveSteps, splitFades, walked } = await import(`${base}fade`);
const { parseGrowingMobileMarkdownTree } = await import(String('../mobile/vendor/orca/render/markdown/growing-tree'));

const PROSE = new Set(['paragraph', 'heading', 'list', 'blockquote', 'footnoteDefinition']);
const TOKENS = 10_000;
const TOKEN_MS = 6;
const FRAME_MS = 16;

/** A reply of every kind of block, about 45,000 characters, the same every run. */
function makeReply() {
  const parts: string[] = [];
  for (let i = 0; parts.join('').length < TOKENS * 4.5; i++) {
    parts.push(`## Section ${i}\n\n`);
    parts.push(
      `Paragraph ${i} has **bold words**, *slanted ones*, \`inline code\` and a [link text](https://example.com/${i}) among plain words that keep arriving while the reader follows along, and more plain words after that so the line wraps ${i} times.\n\n`,
    );
    parts.push(
      `- first item ${i} with some words\n- second item with **strong** text\n- third item, the longest one of the three, with several words in it\n\n`,
    );
    parts.push(`> a quoted remark number ${i} that spans a line or two of the reply.\n\n`);
    if (i % 3 === 0) parts.push(`\`\`\`ts\nconst value${i} = compute(${i});\nconsole.log(value${i});\n\`\`\`\n\n`);
    if (i % 5 === 0) parts.push(`| name | count |\n|------|-------|\n| a${i} | ${i} |\n\n`);
  }
  return parts.join('').slice(0, Math.round(TOKENS * 4.5));
}

const texts = (node: any, out: any[] = []) => {
  if (node.type === 'text') out.push(node);
  for (const child of node.children ?? []) texts(child, out);
  return out;
};

/** Streams the reply and reports what each 16 ms frame cost. */
function stream(reply: string) {
  let now = 0;
  const reveal = new Reveal('long', '', () => now);
  const size = reply.length / TOKENS;
  let received = '';
  let token = 0;
  let due: number | null = null;
  let cache: any = null;
  let total = 0;
  let steps: { at: number; time: number }[] = [];
  let root: any = { children: [] };
  let plain = annotate(root);
  let shownLength = 0;
  const costs: number[] = [];
  const stats = { parses: 0, maxVisits: 0, maxSplits: 0, frames: 0, steps: 0, visits: [] as number[], splitsPerFrame: [] as number[] };
  for (let frame = 0; frame < 20_000; frame++) {
    now = frame * FRAME_MS;
    const began = performance.now();
    let arrived = false;
    while (token < TOKENS && token * TOKEN_MS <= now) {
      received = reply.slice(0, Math.round(++token * size));
      arrived = true;
    }
    if (arrived) {
      reveal.push(received, token < TOKENS);
      due = now;
    }
    while (due !== null && due <= now) {
      const wait = reveal.tick(due);
      due = wait === null ? null : due + wait;
    }
    if (reveal.length !== shownLength) {
      shownLength = reveal.length;
      const before = walked.nodes;
      const parsed = parseGrowingMobileMarkdownTree(cache, reveal.view(received), token < TOKENS);
      cache = parsed.cache;
      root = parsed.root;
      plain = annotate(root);
      stats.parses++;
      stats.visits.push(walked.nodes - before);
      stats.maxVisits = Math.max(stats.maxVisits, walked.nodes - before);
      if (plain.total > total) {
        steps = [...liveSteps(steps, now), { at: total, time: now }];
        stats.steps++;
      } else if (plain.total < total) steps = [];
      total = plain.total;
    }
    // the frame draws the blocks the live steps reach, word by word
    let splits = 0;
    if (steps.length && now < fadeEnd(steps))
      root.children.forEach((block: any, at: number) => {
        const span = plain.blocks[at]!;
        if (!PROSE.has(block.type) || span.end <= steps[0]!.at) return;
        for (const node of texts(block)) {
          splitFades(node.value, span.start + span.rel.get(node)!, steps, now);
          splits++;
        }
      });
    stats.splitsPerFrame.push(splits);
    stats.maxSplits = Math.max(stats.maxSplits, splits);
    costs.push(performance.now() - began);
    if (token === TOKENS && reveal.length >= received.length && (!steps.length || now >= fadeEnd(steps))) break;
  }
  stats.frames = costs.length;
  return { costs, stats, shown: reveal.view(received), received };
}

test('a 10,000-token reply costs a bounded amount of counted work per step and per frame, and it does not grow with the length of the reply', (t) => {
  const reply = makeReply();
  assert.ok(reply.length > 40_000);
  const runs = [0, 1].map(() => stream(reply));
  for (const run of runs) {
    assert.equal(run.shown, reply, 'the whole reply showed');
    assert.ok(run.stats.frames > 1500, `a long stream: ${run.stats.frames} frames`);
    assert.ok(run.stats.parses <= run.stats.frames, 'at most one parse a frame');
    assert.ok(run.stats.steps > 500);
    assert.ok(run.stats.maxVisits <= 64, `a parse walks only the blocks that changed: ${run.stats.maxVisits} nodes`);
    assert.ok(run.stats.maxSplits <= 48, `a frame fades only the live blocks: ${run.stats.maxSplits} text nodes`);
    // the work per appended chunk does not grow with the reply: the last quarter of the stream costs about what the first did
    const quarter = (counts: number[], from: number) => counts.slice(from, from + Math.floor(counts.length / 4));
    const mean = (counts: number[]) => counts.reduce((a, b) => a + b, 0) / counts.length;
    const { visits, splitsPerFrame } = run.stats;
    assert.ok(
      mean(quarter(visits, visits.length - Math.floor(visits.length / 4))) <= mean(quarter(visits, 0)) * 2 + 8,
      'parse work per step grows with the length of the reply',
    );
    assert.ok(
      mean(quarter(splitsPerFrame, splitsPerFrame.length - Math.floor(splitsPerFrame.length / 4))) <=
        mean(quarter(splitsPerFrame, 0)) * 2 + 4,
      'fade work per frame grows with the length of the reply',
    );
    // and the whole stream is linear in its steps: a constant number of nodes per parse, a constant number of fades per frame
    assert.ok(visits.reduce((a, b) => a + b, 0) <= 40 * visits.length, 'nodes walked per parse');
    assert.ok(splitsPerFrame.reduce((a, b) => a + b, 0) <= 30 * splitsPerFrame.length, 'text nodes faded per frame');
  }
  const means = runs.map((r) => r.costs.reduce((a, b) => a + b, 0) / r.costs.length);
  // wall time is reported, not asserted: the counts above are what a frame costs on any machine
  t.diagnostic(
    `frames ${runs[0]!.stats.frames}, mean ${means.map((m) => m.toFixed(3)).join('/')} ms, walk ${runs[0]!.stats.maxVisits} nodes, split ${runs[0]!.stats.maxSplits} nodes`,
  );
});
