// src/components/harness/installSize.ts: the terminal size an install run is started for, worked out before its output
// view exists: a progress bar is drawn for the width main is told, so it must fit the view that will show it.

/** A terminal cell's width in em: wider than Menlo's 0.602 and Consolas' 0.55, so the columns are never over-counted. */
const CELL_EM = 0.62;
/** The output box's left padding (harnesses.css .basic-login-term) and the room xterm keeps for its scrollbar. */
const BOX_PAD_PX = 10 + 15;
/** A view narrower than this draws no bar worth fitting; main's own narrow default applies. */
const MIN_COLS = 20;

/** The columns of an output box as wide as `widthPx`, or none when that is not known (not laid out, or too narrow). */
export function installCols(widthPx: number, fontSize: number): number | undefined {
  if (!(widthPx > 0) || !(fontSize > 0)) return undefined;
  const cols = Math.floor((widthPx - BOX_PAD_PX) / (fontSize * CELL_EM));
  return cols >= MIN_COLS ? cols : undefined;
}

/** The `size` argument of harnessRuns.start for the box under `el`; empty when its width is not known. */
export function installSize(el: Pick<HTMLElement, 'clientWidth'> | null, fontSize: number): { cols?: number } {
  const cols = el ? installCols(el.clientWidth, fontSize) : undefined;
  return cols === undefined ? {} : { cols };
}
