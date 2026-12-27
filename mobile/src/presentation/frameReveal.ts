// A streaming reply's reveal as a flow, not as lumps: each frame shows the characters its speed owes, and the speed eases toward what the backlog asks, so no frame shows a burst and none stands still.
import { revealedPrefix } from '../../../src/lib/textPacer';
import { MAX_HOLD, safeEnd } from '../../../src/lib/streamCut';

/** How the flow moves. Speeds are characters per ms. */
export const FLOW = Object.freeze({
  /** the backlog is shown over about this long: the delay between the words arriving and reading them */
  lagMs: 450,
  /** a finished reply shows what is left within about this long */
  finishMs: 250,
  /** how fast the speed follows what the backlog asks (a time constant): steady in a burst, quick after a pause */
  easeMs: 120,
  /** under this, text still waiting shows at least this fast, so a short tail does not crawl */
  floor: 0.03,
  /** the longest a frame's gap counts for: a frame that was late (a busy thread, a hidden window) does not owe a jump */
  maxDtMs: 50,
  /** a reply quiet for this long shows what the reveal held back (its last word, an open link) */
  quietMs: 1000,
});

/** Where a frame that owes `want` characters after `from` may end: a safe Markdown cut, or `from` when none is yet. */
export type FlowCut = (from: number, want: number) => number;

export class FrameReveal {
  /** whole characters shown */
  shown: number;
  target: number;
  /** characters per ms now */
  private speed = 0;
  /** the fraction of a character the speed has paid so far, so a slow flow still moves one character at a time */
  private owed = 0;
  private last: number | null = null;
  private finishing = false;
  /** the last frame owed characters and `cut` held them back: only a new delta, or the pause that frees them, moves it on */
  held = false;

  constructor(shown: number, target = shown) {
    this.shown = Math.min(shown, target);
    this.target = target;
  }

  /** The reply is now `length` long. A shorter one is a correction: what shows is cut back. */
  push(length: number) {
    if (length !== this.target) this.held = false;
    this.target = length;
    this.shown = Math.min(this.shown, length);
  }

  /** The reply finished: what is left shows within about FLOW.finishMs. */
  finish() {
    this.finishing = true;
  }

  /** Completion, a hidden window or reduced motion: everything received shows now. */
  flush(): number {
    this.speed = 0;
    this.owed = 0;
    this.last = null;
    this.held = false;
    this.finishing = false;
    return (this.shown = this.target);
  }

  get done() {
    return this.shown >= this.target;
  }

  /**
   * One frame at `now` (ms). Returns how many characters it showed; 0 when there was nothing to show or `cut` held it back (an open
   * construct waits for the next delta, or for the pause that shows it).
   */
  tick(now: number, cut: FlowCut): number {
    const backlog = this.target - this.shown;
    this.held = false;
    const before = this.last;
    this.last = now;
    if (backlog <= 0) {
      this.speed = 0;
      this.owed = 0;
      this.last = null;
      return 0;
    }
    // the first frame after a pause pays one frame's worth, not the whole pause
    const dt = before === null ? 16 : Math.min(FLOW.maxDtMs, Math.max(0, now - before));
    const asked = Math.max(FLOW.floor, backlog / (this.finishing ? FLOW.finishMs / 3 : FLOW.lagMs));
    this.speed += (asked - this.speed) * (1 - Math.exp(-dt / FLOW.easeMs));
    this.owed += this.speed * dt;
    const want = Math.floor(this.owed);
    if (want < 1) return 0;
    const end = Math.min(this.target, cut(this.shown, Math.min(want, backlog)));
    if (end <= this.shown) {
      // held: the frames' pay does not pile up behind it, or the cut that frees would show a burst
      this.owed = 0;
      this.last = null;
      this.held = true;
      return 0;
    }
    const shown = end - this.shown;
    this.shown = end;
    this.owed = Math.max(0, this.owed - shown);
    return shown;
  }
}

/** What may end a construct: a safe point can only come after one of these. */
const CLOSERS = /[)\]`*_~>$};\n\uE201]/g;
/** The markers a line may begin with, before the construct that holds it. */
const LINE_MARKERS = /^[ \t]*(?:>[ \t]?)*(?:(?:[-*+]|\d{1,9}[.)]|#{1,6})[ \t]+)?/;
/** Emphasis, a tag or a bracket still open after this many characters is taken for plain text (`*args`, `<T`, `a[0`); a link's address, code and math may be longer (MAX_HOLD, as on the Mac). */
const SHORT_HOLD = 160;

/** Where the paragraph around `at` ended in what has arrived, or -1 while it grows (math runs over blank lines). */
function overAt(text: string, at: number): number {
  if (text.startsWith('$$', at)) return -1;
  const blank = /\n[ \t]*\n/g;
  blank.lastIndex = at;
  return blank.exec(text)?.index ?? -1;
}

/** Whether what opened at `at` is no construct after all: its paragraph is over, or it has been open for too long. */
function plainText(text: string, at: number, over: number): boolean {
  if (over !== -1) return true;
  const start = at + LINE_MARKERS.exec(text.slice(at, at + 40))![0].length;
  const short = /[*_<]/.test(text[start] ?? '') || (text[start] === '[' && !text.includes('](', start));
  return text.length - at > (short ? SHORT_HOLD : MAX_HOLD);
}

/** The first safe point after `cut`, before the paragraph's end; `from` when nothing that has arrived closes the construct. */
function closedAfter(text: string, from: number, cut: number, over: number): number {
  const stop = over === -1 ? text.length : over;
  // what the next few characters decide (an `&`, a backslash, a `!`)
  for (const ahead of [2, 6, 12]) {
    const end = safeEnd(text, from, Math.min(stop, cut + ahead), false);
    if (end > from) return end;
  }
  CLOSERS.lastIndex = cut;
  for (let m = CLOSERS.exec(text); m && m.index < stop; m = CLOSERS.exec(text)) {
    const end = safeEnd(text, from, Math.min(stop, m.index + 2), false);
    if (end > from) return end;
  }
  return from;
}

/**
 * Where the flow goes on to when the wanted point falls inside a construct that opened at `open` (at `from`, or before it): through it in one step once it has
 * arrived whole, on in ordinary steps when it is plain text after all, and nowhere (`from`) while it may still close. Waiting for the wanted point itself to
 * be safe would hold a link that is long since complete until a step as long as the link is due: seconds of standstill, then a burst.
 */
function onward(text: string, from: number, cut: number, open: number): number {
  const over = overAt(text, open);
  const plain = plainText(text, open, over);
  // shown open already: there is nothing left to wait for
  if (plain && open < from) return cut;
  const closed = closedAfter(text, from, cut, over);
  return closed > from ? closed : plain ? cut : from;
}

/** The cut a reply of `text` uses: the furthest safe point at or before the wanted one (part of a word may show: it fades in by the letter), a construct that has arrived whole in one step, held while one is still open, and anywhere once the reply is `final` or has been quiet. */
export function flowCut(id: string, text: string, final: boolean): FlowCut {
  return (from, want) => {
    let cut = Math.min(text.length, from + want);
    // a step that ends inside a letter's cluster (an emoji, a flag, a letter with its accent) takes the whole cluster
    for (let k = 0; k < 16 && cut < text.length && revealedPrefix(text, cut, id).length <= from; k++) cut++;
    let end = final ? cut : safeEnd(text, from, cut, false);
    if (end <= from) end = onward(text, from, cut, end);
    return end > from ? Math.max(from, revealedPrefix(text, end, id).length) : from;
  };
}
