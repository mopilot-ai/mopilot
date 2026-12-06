// Reads unified diff text (git or plain) into files, hunks and numbered lines, and cuts the result to a window of lines; null for text that is not a diff.

/** `no` is the new line number (the old one for a removed line); 0 for a note, which has none. */
export type DiffLine = { id: number; kind: 'add' | 'del' | 'ctx' | 'note'; text: string; no: number };
export type DiffHunk = { id: number; header: string; from: number; to: number; lines: DiffLine[] };
export type DiffFile = {
  id: number;
  oldPath: string | null;
  newPath: string | null;
  binary: boolean;
  added: number;
  removed: number;
  hunks: DiffHunk[];
};

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;
const GIT = /^diff --git a\/(.*?) b\/(.*)$/;

/** A path of a `---` / `+++` / rename line: no timestamp, no quotes, no a/ b/ prefix; null for /dev/null. */
const pathOf = (raw: string): string | null => {
  const path = raw.replace(/\t.*$/, '').replace(/^"|"$/g, '');
  return path === '/dev/null' ? null : path.replace(/^[ab]\//, '');
};

const blank = (id: number, oldPath: string | null = null, newPath: string | null = null): DiffFile => ({
  id,
  oldPath,
  newPath,
  binary: false,
  added: 0,
  removed: 0,
  hunks: [],
});

/** The files of a unified diff, or null when the text has no diff in it (empty, prose, a hunk that does not read). */
export function parseDiff(text: string): DiffFile[] | null {
  const rows = text.split(/\r?\n/);
  if (rows.at(-1) === '') rows.pop();
  const files: DiffFile[] = [];
  let file = null as DiffFile | null;
  let hunk = null as DiffHunk | null;
  // lines the open hunk still expects, so a removed line that reads `-- x` is not taken for the next file's `---`
  let oldLeft = 0;
  let newLeft = 0;
  let oldNo = 0;
  let newNo = 0;
  // whether the open file has had its --- / +++ pair
  let titled = false;
  const start = (next: DiffFile): DiffFile => {
    file = next;
    files.push(next);
    hunk = null;
    titled = false;
    return next;
  };
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (file && hunk && row.startsWith('\\')) {
      hunk.lines.push({ id: hunk.lines.length, kind: 'note', text: row.slice(1).trim(), no: 0 });
    } else if (file && hunk && (oldLeft > 0 || newLeft > 0)) {
      const sign = row.slice(0, 1);
      if (sign === '+') {
        hunk.lines.push({ id: hunk.lines.length, kind: 'add', text: row.slice(1), no: newNo++ });
        file.added++;
        newLeft--;
      } else if (sign === '-') {
        hunk.lines.push({ id: hunk.lines.length, kind: 'del', text: row.slice(1), no: oldNo++ });
        file.removed++;
        oldLeft--;
      } else if (sign === ' ' || sign === '') {
        // an empty line is a blank context line whose trailing space was trimmed
        hunk.lines.push({ id: hunk.lines.length, kind: 'ctx', text: row.slice(1), no: newNo++ });
        oldNo++;
        oldLeft--;
        newLeft--;
      } else {
        return null;
      }
    } else if (row.startsWith('diff ')) {
      const git = GIT.exec(row);
      start(blank(files.length, git?.[1] ?? null, git?.[2] ?? null));
    } else if (row.startsWith('--- ') && (rows[i + 1] ?? '').startsWith('+++ ')) {
      const open = !file || titled || hunk || file.binary ? start(blank(files.length)) : file;
      open.oldPath = pathOf(row.slice(4));
      open.newPath = pathOf(rows[i + 1].slice(4));
      titled = true;
      i++;
    } else if (row.startsWith('@@')) {
      const at = HUNK.exec(row);
      if (!at) return null;
      const open = file ?? start(blank(files.length));
      oldNo = Number(at[1]);
      newNo = Number(at[3]);
      oldLeft = at[2] === undefined ? 1 : Number(at[2]);
      newLeft = at[4] === undefined ? 1 : Number(at[4]);
      hunk = { id: open.hunks.length, header: row, from: newNo, to: newNo + Math.max(newLeft - 1, 0), lines: [] };
      open.hunks.push(hunk);
    } else if (file && !hunk) {
      // the header lines of a git diff: only the ones that name a path or say the file is binary matter here
      if (row.startsWith('rename from ')) file.oldPath = pathOf(row.slice(12));
      else if (row.startsWith('rename to ')) file.newPath = pathOf(row.slice(10));
      else if (row.startsWith('Binary files ') || row.startsWith('GIT binary patch')) file.binary = true;
    } else {
      return null;
    }
  }
  return files.length ? files : null;
}

/** The first `limit` lines (hunk headers count as lines) of the files, whole files and hunks past it left out, and how many lines were left. */
export function windowFiles(files: DiffFile[], limit: number): { files: DiffFile[]; hidden: number } {
  let left = limit;
  let hidden = 0;
  const shown: DiffFile[] = [];
  for (const file of files) {
    const hunks: DiffHunk[] = [];
    for (const hunk of file.hunks) {
      if (left <= 0) {
        hidden += 1 + hunk.lines.length;
        continue;
      }
      left -= 1;
      const lines = hunk.lines.slice(0, left);
      left -= lines.length;
      hidden += hunk.lines.length - lines.length;
      hunks.push({ ...hunk, lines });
    }
    if (hunks.length || !file.hunks.length) shown.push({ ...file, hunks });
  }
  return { files: shown, hidden };
}
