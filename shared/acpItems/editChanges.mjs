// An ACP edit tool call's file changes: from a unified patch in its output, its diff blocks, or its input (#1942).
import { contentBlocks } from '../contentBlocks.mjs';

const UPDATE = Object.freeze({ type: 'update', move_path: null });

/** A hunk replacing `oldStr` with `newStr`, numbered from line 1: the best a fragment or whole-file pair can say. */
export function replaceDiff(oldStr, newStr) {
  const o = String(oldStr).split('\n');
  const n = String(newStr ?? '').split('\n');
  return `@@ -1,${o.length} +1,${n.length} @@\n${o.map((l) => '-' + l).join('\n')}\n${n.map((l) => '+' + l).join('\n')}`;
}

const headerPath = (line) => line.slice(4).replace(/\t.*$/, '');
/** Git's a/ and b/ prefixes come off a pair of header paths (/dev/null has none). */
const unprefix = (from, to) =>
  from.startsWith('a/') || to.startsWith('b/') ? [from.replace(/^a\//, ''), to.replace(/^b\//, '')] : [from, to];

/**
 * A unified patch's files as changes, each with only its hunks (Undo adds headers relative to the chat's folder).
 * opencode puts one in rawOutput.metadata.diff, with "Index:" lines and absolute paths, and with real line numbers
 * where its diff blocks hold only the replaced fragments. A hunk's lines are counted from its header, so a removed
 * "-- x" line followed by an added "++ y" line is content, not the next file.
 */
export function patchChanges(text) {
  if (typeof text !== 'string') return [];
  const lines = text.split('\n');
  /** @type {{ from: string, to: string, hunks: string[] }[]} */
  const files = [];
  /** @type {{ from: string, to: string, hunks: string[] } | null} */
  let file = null;
  /** the hunk being read: its lines go to its file */
  let into = /** @type {string[]} */ ([]);
  let oldLeft = 0;
  let newLeft = 0;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (oldLeft > 0 || newLeft > 0) {
      into.push(l);
      if (l[0] !== '+' && l[0] !== '\\') oldLeft--;
      if (l[0] !== '-' && l[0] !== '\\') newLeft--;
      continue;
    }
    const hunk = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/.exec(l);
    if (l.startsWith('--- ') && lines[i + 1]?.startsWith('+++ ')) {
      const [from, to] = unprefix(headerPath(l), headerPath(lines[++i]));
      file = { from, to, hunks: [] };
      files.push(file);
    } else if (file && hunk) {
      into = file.hunks;
      into.push(l);
      oldLeft = Number(hunk[1] ?? 1);
      newLeft = Number(hunk[2] ?? 1);
    } else if (file?.hunks.length && l.startsWith('\\')) file.hunks.push(l);
  }
  return files
    .filter((f) => f.hunks.length)
    .map((f) => ({
      path: f.to === '/dev/null' ? f.from : f.to,
      kind: f.from === '/dev/null' ? { type: 'add' } : f.to === '/dev/null' ? { type: 'delete' } : { ...UPDATE },
      diff: f.hunks.join('\n'),
    }));
}

/** A hunk inserting `newStr` into nothing: how a block with an empty old text (opencode's new file) counts, +N and no -1. */
const insertDiff = (newStr) => {
  const text = String(newStr ?? '');
  // a file's final newline ends its last line; it doesn't start another one (a new 1-line file is +1, not +2)
  const n = (text.endsWith('\n') ? text.slice(0, -1) : text).split('\n');
  return `@@ -0,0 +1,${n.length} @@\n${n.map((l) => '+' + l).join('\n')}`;
};

/** Lines of context around a change in a file's hunks, as git shows them. */
const CONTEXT = 3;
/** How many lines may differ before the changed span is shown as replaced whole: Myers' cost grows with them. */
const MAX_EDITS = 1000;

/** A file's lines, each ending in its newline but the last one when the file has none: a final newline starts no line. */
const fileLines = (text) => {
  const lines = text.split('\n').map((l) => `${l}\n`);
  const last = lines.pop();
  if (last !== '\n') lines.push(last.slice(0, -1));
  return lines;
};

/**
 * The edits from `a` to `b` by Myers' greedy algorithm, as `e` (same), `d` (only in a) and `i` (only in b); null when
 * they differ in more than MAX_EDITS lines.
 * @param {string[]} a @param {string[]} b @returns {string[] | null}
 */
function myers(a, b) {
  const n = a.length;
  const m = b.length;
  /** each step's furthest x by diagonal k, at k + d */
  const trace = [];
  let prev = /** @type {number[]} */ ([]);
  for (let d = 0; d <= Math.min(n + m, MAX_EDITS); d++) {
    const v = new Array(2 * d + 1);
    for (let k = -d; k <= d; k += 2) {
      const down = k === -d || (k !== d && prev[k - 1 + d - 1] < prev[k + 1 + d - 1]);
      let x = d === 0 ? 0 : down ? prev[k + 1 + d - 1] : prev[k - 1 + d - 1] + 1;
      while (x < n && x - k < m && a[x] === b[x - k]) x++;
      v[k + d] = x;
      if (x >= n && x - k >= m) {
        trace.push(v);
        return backtrack(trace, n, m);
      }
    }
    trace.push(v);
    prev = v;
  }
  return null;
}

/** The edits Myers' trace leads back through, first to last. @param {number[][]} trace @param {number} n @param {number} m */
function backtrack(trace, n, m) {
  const ops = [];
  let x = n;
  let k = n - m;
  for (let d = trace.length - 1; d > 0; d--) {
    const prev = trace[d - 1];
    const down = k === -d || (k !== d && prev[k - 1 + d - 1] < prev[k + 1 + d - 1]);
    const from = down ? k + 1 : k - 1;
    const px = prev[from + d - 1];
    for (const start = down ? px : px + 1; x > start; x--) ops.push('e');
    ops.push(down ? 'i' : 'd');
    x = px;
    k = from;
  }
  // step 0 follows no diagonal: the lines both texts start with were cut off before (fileDiff's head)
  return ops.reverse();
}

/**
 * The unified hunks that turn whole-file `oldStr` into `newStr`, with real line numbers and three lines of context: what an
 * agent's whole-file diff block changed, not every line of the file (#6260). Two texts alike make no hunk.
 */
export function fileDiff(oldStr, newStr) {
  const oldText = String(oldStr);
  const newText = String(newStr ?? '');
  // neither ending in a newline is how a fragment reads (Claude Code's blocks hold the replaced text alone): no line is
  // marked as the file's last, so Undo's `git apply` still finds it in the middle of the file
  const open = oldText !== '' && newText !== '' && !oldText.endsWith('\n') && !newText.endsWith('\n') ? '\n' : '';
  const a = fileLines(oldText + open);
  const b = fileLines(newText + open);
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const midA = a.slice(head, a.length - tail);
  const midB = b.slice(head, b.length - tail);
  const mid = myers(midA, midB) ?? [...midA.map(() => 'd'), ...midB.map(() => 'i')];
  const ops = [...a.slice(0, head).map(() => 'e'), ...mid, ...a.slice(a.length - tail).map(() => 'e')];
  // each step with its line, a run of changes with its removed lines first, as git shows them
  /** @type {{ op: string, line: string }[]} */
  const steps = [];
  let i = 0;
  let j = 0;
  for (let at = 0; at < ops.length; ) {
    if (ops[at] === 'e') {
      steps.push({ op: 'e', line: a[i++] });
      j++;
      at++;
      continue;
    }
    const added = [];
    for (; at < ops.length && ops[at] !== 'e'; at++) {
      if (ops[at] === 'd') steps.push({ op: 'd', line: a[i++] });
      else added.push({ op: 'i', line: b[j++] });
    }
    steps.push(...added);
  }
  const hunks = [];
  for (let at = 0; at < steps.length; at++) {
    if (steps[at].op === 'e') continue;
    let last = at;
    for (let next = at + 1; next < steps.length && next - last <= 2 * CONTEXT + 1; next++) if (steps[next].op !== 'e') last = next;
    const from = Math.max(0, at - CONTEXT);
    const to = Math.min(steps.length, last + CONTEXT + 1);
    hunks.push([from, to]);
    at = to - 1;
  }
  let oldAt = 0;
  let newAt = 0;
  let seen = 0;
  const out = [];
  for (const [from, to] of hunks) {
    for (; seen < from; seen++) {
      if (steps[seen].op !== 'i') oldAt++;
      if (steps[seen].op !== 'd') newAt++;
    }
    const span = steps.slice(from, to);
    const oldLen = span.filter((s) => s.op !== 'i').length;
    const newLen = span.filter((s) => s.op !== 'd').length;
    out.push(`@@ -${oldLen ? oldAt + 1 : oldAt},${oldLen} +${newLen ? newAt + 1 : newAt},${newLen} @@`);
    for (const s of span) {
      const ends = s.line.endsWith('\n');
      out.push(`${s.op === 'e' ? ' ' : s.op === 'd' ? '-' : '+'}${ends ? s.line.slice(0, -1) : s.line}`);
      if (!ends) out.push('\\ No newline at end of file');
    }
  }
  return out.join('\n');
}

/**
 * A block's old and new text as hunks. A new text that is empty keeps the one replacing hunk: Claude Code's fragment that
 * removed text looks just like that, and a hunk with no new line would be put back at the top of the file by Undo.
 */
const blockDiff = (oldText, newText) => (String(newText ?? '') === '' ? replaceDiff(oldText, newText) : fileDiff(oldText, newText));

/** ACP diff blocks: whole-file old and new text by the spec (a new file has no old text). */
const blockChanges = (diffs) =>
  diffs.map((d) =>
    d.oldText == null
      ? { path: d.path, kind: { type: 'add' }, diff: String(d.newText ?? '') }
      : { path: d.path, kind: { ...UPDATE }, diff: d.oldText === '' ? insertDiff(d.newText) : blockDiff(d.oldText, d.newText) },
  );

/**
 * An edit call's input, for an agent that sends no diff block for it (opencode's write never does, its edit only once
 * done): a replacement (`oldString`/`old_string`) or a whole file (`content`). A write is a new file only when the
 * agent says the file did not exist (opencode's rawOutput.metadata.exists), or as a preview while it runs; a finished
 * one that existed, or that never said (a turn that ended first), carries no patch, since its old text is unknown:
 * Undo must neither empty nor delete the file.
 */
function inputChanges(tc) {
  const input = tc.rawInput ?? {};
  const path = [input.filePath, input.file_path, input.path, tc.locations?.[0]?.path].find((p) => typeof p === 'string' && p);
  if (!path) return [];
  const oldText = input.oldString ?? input.old_string;
  if (typeof oldText === 'string') return [{ path, kind: { ...UPDATE }, diff: replaceDiff(oldText, input.newString ?? input.new_string) }];
  if (typeof input.content !== 'string') return [];
  const running = tc.status !== 'completed' && tc.status !== 'failed';
  if (tc.rawOutput?.metadata?.exists === false || (running && tc.rawOutput?.metadata?.exists !== true))
    return [{ path, kind: { type: 'add' }, diff: input.content }];
  return [{ path, kind: { ...UPDATE }, diff: '' }];
}

/**
 * The changes a tool call made, or none when it is not a file edit we can place: a patch in its output first, then its
 * diff blocks (any kind, as before), then an edit's input.
 */
export function editChanges(tc, diffs = contentBlocks(tc.content).filter((c) => c?.type === 'diff')) {
  const patched = tc.kind === 'edit' || diffs.length ? patchChanges(tc.rawOutput?.metadata?.diff) : [];
  if (patched.length) return patched;
  if (diffs.length) return blockChanges(diffs);
  return tc.kind === 'edit' ? inputChanges(tc) : [];
}
