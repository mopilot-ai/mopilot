// The Files pane editor's blame gutter: who last changed each line, the commit and author on the first line of each run of one commit, its age at the end, and its summary on hover.
import { gutter, GutterMarker, type BlockInfo, type EditorView } from '@codemirror/view';
import { blameAge, blameLabel, type BlameLine } from '../../../../lib/gitBlame';

class BlameMarker extends GutterMarker {
  readonly line: BlameLine | undefined;
  readonly first: boolean;
  readonly now: number;
  constructor(line: BlameLine | undefined, first: boolean, now: number) {
    super();
    this.line = line;
    this.first = first;
    this.now = now;
  }
  override eq(other: BlameMarker) {
    return other.line === this.line && other.first === this.first && other.now === this.now;
  }
  override toDOM() {
    const row = document.createElement('div');
    const b = this.line;
    row.className = `file-blame-row${this.first ? ' first' : ''}`;
    if (b && !b.uncommitted) row.title = b.summary;
    if (!this.first || !b) {
      row.textContent = '​';
      return row;
    }
    const who = document.createElement('span');
    who.className = 'file-blame-who';
    who.textContent = blameLabel(b);
    row.append(who);
    if (!b.uncommitted) {
      const age = document.createElement('span');
      age.className = 'file-blame-age';
      age.textContent = blameAge(b.time, this.now);
      row.append(age);
    }
    return row;
  }
}

/** The gutter for `lines` (one per line of the file as saved; none yet while an edit is unsaved: every row blank). */
export function blameGutter(lines: BlameLine[], now = Date.now()) {
  return gutter({
    class: 'file-blame',
    lineMarker(view: EditorView, block: BlockInfo) {
      const n = view.state.doc.lineAt(block.from).number;
      const b = lines[n - 1];
      return new BlameMarker(b, !!b && lines[n - 2]?.sha !== b.sha, now);
    },
  });
}
