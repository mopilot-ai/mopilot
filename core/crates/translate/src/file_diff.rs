//! Whole-file old and new text as unified hunks (shared/acpItems/editChanges.mjs fileDiff): Myers' line diff with three lines
//! of context, so an ACP diff block that carries the whole file counts what changed, not every line of it (#6260).

use crate::reads::{text_of, text_or_empty};
use crate::Thrown;
use jsvalue::value::{Text, Value};

/// Lines of context around a change in a file's hunks, as git shows them.
const CONTEXT: usize = 3;
/// How many lines may differ before the changed span is shown as replaced whole: Myers' cost grows with them.
const MAX_EDITS: usize = 1000;

/// A file's lines, each with its newline but the last one when the file has none: a final newline starts no line.
fn file_lines(text: &[u8]) -> Vec<&[u8]> {
    let mut lines = Vec::new();
    let mut start = 0;
    for (at, byte) in text.iter().enumerate() {
        if *byte == b'\n' {
            lines.push(&text[start..=at]);
            start = at + 1;
        }
    }
    if start < text.len() {
        lines.push(&text[start..]);
    }
    lines
}

#[derive(Clone, Copy, PartialEq)]
enum Op {
    Same,
    Removed,
    Added,
}

/// Whether Myers' step `d` reached diagonal `k` from `k + 1` (a line added) rather than from `k - 1` (one removed), by the
/// furthest x each diagonal had at step `d - 1` (`prev`, indexed at `k + d - 1`).
fn down(prev: &[usize], d: usize, k: isize) -> bool {
    let d = d as isize;
    let at = |k: isize| prev[(k + d - 1) as usize];
    k == -d || (k != d && at(k - 1) < at(k + 1))
}

/// The edits from `a` to `b` by Myers' greedy algorithm, first to last; None when they differ in more than MAX_EDITS lines.
fn myers(a: &[&[u8]], b: &[&[u8]]) -> Option<Vec<Op>> {
    let (n, m) = (a.len(), b.len());
    let mut trace: Vec<Vec<usize>> = Vec::new();
    for d in 0..=(n + m).min(MAX_EDITS) {
        let mut v = vec![0; 2 * d + 1];
        let di = d as isize;
        for k in (-di..=di).step_by(2) {
            let mut x = if d == 0 {
                0
            } else {
                let prev = &trace[d - 1];
                if down(prev, d, k) {
                    prev[(k + di) as usize]
                } else {
                    prev[(k + di - 2) as usize] + 1
                }
            };
            while x < n && ((x as isize) - k) < m as isize && a[x] == b[((x as isize) - k) as usize] {
                x += 1;
            }
            v[(k + di) as usize] = x;
            if x >= n && (x as isize) - k >= m as isize {
                trace.push(v);
                return Some(backtrack(&trace, n, m));
            }
        }
        trace.push(v);
    }
    None
}

/// The edits Myers' trace leads back through, first to last.
fn backtrack(trace: &[Vec<usize>], n: usize, m: usize) -> Vec<Op> {
    let mut ops = Vec::new();
    let mut x = n;
    let mut k = n as isize - m as isize;
    for d in (1..trace.len()).rev() {
        let prev = &trace[d - 1];
        let down = down(prev, d, k);
        let from = if down { k + 1 } else { k - 1 };
        let px = prev[(from + d as isize - 1) as usize];
        let start = if down { px } else { px + 1 };
        while x > start {
            ops.push(Op::Same);
            x -= 1;
        }
        ops.push(if down { Op::Added } else { Op::Removed });
        x = px;
        k = from;
    }
    // step 0 follows no diagonal: the lines both texts start with were cut off before (file_diff's head)
    ops.reverse();
    ops
}

/// The unified hunks that turn whole-file `old` into `new` (shared/acpItems/editChanges.mjs fileDiff): real line numbers and
/// three lines of context, so a whole-file diff block counts what changed, not every line of the file. Alike makes no hunk.
pub fn file_diff(old: Option<&Value>, new: Option<&Value>) -> Result<Text, Thrown> {
    let (mut old, mut new) = (text_of(old)?, text_or_empty(new)?);
    // neither ending in a newline is how a fragment reads (Claude Code's blocks hold the replaced text alone): no line is
    // marked as the file's last, so Undo's `git apply` still finds it in the middle of the file
    let unended = |text: &Text| !text.as_bytes().is_empty() && !text.as_bytes().ends_with(b"\n");
    if unended(&old) && unended(&new) {
        old.push_str("\n");
        new.push_str("\n");
    }
    let (a, b) = (file_lines(old.as_bytes()), file_lines(new.as_bytes()));
    let mut head = 0;
    while head < a.len() && head < b.len() && a[head] == b[head] {
        head += 1;
    }
    let mut tail = 0;
    while tail < a.len() - head && tail < b.len() - head && a[a.len() - 1 - tail] == b[b.len() - 1 - tail] {
        tail += 1;
    }
    let (mid_a, mid_b) = (&a[head..a.len() - tail], &b[head..b.len() - tail]);
    let mid = myers(mid_a, mid_b)
        .unwrap_or_else(|| std::iter::repeat_n(Op::Removed, mid_a.len()).chain(std::iter::repeat_n(Op::Added, mid_b.len())).collect());
    let ops = std::iter::repeat_n(Op::Same, head).chain(mid).chain(std::iter::repeat_n(Op::Same, tail));
    // each step with its line, a run of changes with its removed lines first, as git shows them
    let mut steps: Vec<(Op, &[u8])> = Vec::new();
    let (mut i, mut j) = (0, 0);
    let mut added: Vec<(Op, &[u8])> = Vec::new();
    for op in ops {
        match op {
            Op::Same => {
                steps.append(&mut added);
                steps.push((Op::Same, a[i]));
                i += 1;
                j += 1;
            }
            Op::Removed => {
                steps.push((Op::Removed, a[i]));
                i += 1;
            }
            Op::Added => {
                added.push((Op::Added, b[j]));
                j += 1;
            }
        }
    }
    steps.append(&mut added);
    let mut hunks = Vec::new();
    let mut at = 0;
    while at < steps.len() {
        if steps[at].0 == Op::Same {
            at += 1;
            continue;
        }
        let mut last = at;
        let mut next = at + 1;
        while next < steps.len() && next - last <= 2 * CONTEXT + 1 {
            if steps[next].0 != Op::Same {
                last = next;
            }
            next += 1;
        }
        let to = (last + CONTEXT + 1).min(steps.len());
        hunks.push((at.saturating_sub(CONTEXT), to));
        at = to;
    }
    let (mut old_at, mut new_at, mut seen) = (0, 0, 0);
    let mut out = Text::default();
    for (index, (from, to)) in hunks.into_iter().enumerate() {
        while seen < from {
            old_at += usize::from(steps[seen].0 != Op::Added);
            new_at += usize::from(steps[seen].0 != Op::Removed);
            seen += 1;
        }
        let span = &steps[from..to];
        let old_len = span.iter().filter(|step| step.0 != Op::Added).count();
        let new_len = span.iter().filter(|step| step.0 != Op::Removed).count();
        let start = |at: usize, len: usize| if len > 0 { at + 1 } else { at };
        if index > 0 {
            out.push_str("\n");
        }
        out.push_str(&format!("@@ -{},{old_len} +{},{new_len} @@", start(old_at, old_len), start(new_at, new_len)));
        for (op, line) in span {
            out.push_str(match op {
                Op::Same => "\n ",
                Op::Removed => "\n-",
                Op::Added => "\n+",
            });
            match line.strip_suffix(b"\n") {
                Some(line) => out.push_bytes(line),
                None => {
                    out.push_bytes(line);
                    out.push_str("\n\\ No newline at end of file");
                }
            }
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn diff_of(old: &str, new: &str) -> String {
        file_diff(Some(&Value::text(old)), Some(&Value::text(new))).expect("a diff").lossy()
    }

    #[test]
    fn a_whole_file_block_counts_only_what_changed() {
        // one line added to a long file is +1, not every line removed and added again (#6260)
        let old: String = (1..=20).map(|n| format!("{n}\n")).collect();
        let new = old.replace("10\n", "10\nnew\n");
        assert_eq!(diff_of(&old, &new), "@@ -8,6 +8,7 @@\n 8\n 9\n 10\n+new\n 11\n 12\n 13");
        // changes more than six lines apart are hunks of their own; closer ones share one
        let apart = old.replace("2\n", "X\n").replace("14\n", "Y\n");
        assert_eq!(diff_of(&old, &apart).matches("@@ -").count(), 2);
        let near = old.replace("2\n", "X\n").replace("9\n", "Y\n");
        assert_eq!(diff_of(&old, &near).matches("@@ -").count(), 1);
        assert_eq!(diff_of("same\n", "same\n"), "");
        assert_eq!(diff_of("x\n", ""), "@@ -1,1 +0,0 @@\n-x");
        assert_eq!(diff_of("", "a\n"), "@@ -0,0 +1,1 @@\n+a");
        // only a file that changes its last newline says so; two fragments say nothing of one
        assert_eq!(diff_of("a\n", "a"), "@@ -1,1 +1,1 @@\n-a\n+a\n\\ No newline at end of file");
        assert_eq!(diff_of("a", "b"), "@@ -1,1 +1,1 @@\n-a\n+b");
    }

    #[test]
    fn a_change_too_large_for_myers_is_shown_replaced_whole() {
        let old: String = (0..1200).map(|n| format!("o{n}\n")).collect();
        let new: String = (0..1200).map(|n| format!("n{n}\n")).collect();
        let diff = diff_of(&old, &new);
        assert!(diff.starts_with("@@ -1,1200 +1,1200 @@\n-o0\n"));
        assert_eq!(diff.lines().filter(|line| line.starts_with('-')).count(), 1200);
    }
}
