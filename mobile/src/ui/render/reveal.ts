// Paces a streaming reply the way Claude does, with no React in it: the desktop's pacer and Markdown-safe cuts, driven by whatever clock the caller has.
import { PACE, TextPacer, revealedPrefix } from '../../../../src/lib/textPacer';
import { revealCeiling, stepEnd } from '../../../../src/lib/streamCut';

/**
 * The part of a reply to show now. Text already there when the reveal is made shows whole; what arrives after is shown in
 * even steps, each ending where its Markdown is complete, so bursts of deltas read as a steady flow and nothing shown
 * changes form when the rest arrives. A reply that stopped streaming drains what is left within PACE.finishMs, and one
 * that pauses for PACE.quietMs shows what was held back.
 */
export class Reveal {
  private readonly id: string;
  private readonly clock: () => number;
  private readonly pacer: TextPacer;
  private text: string;
  private streaming = true;
  /** When text last grew: a reply quiet for PACE.quietMs shows what it held back (its last word, an open link). */
  private arrivedAt = 0;

  constructor(id: string, text: string, clock: () => number) {
    this.id = id;
    this.clock = clock;
    this.text = text;
    this.pacer = new TextPacer(text.length);
  }

  /** How many characters of the reply show now. */
  get length(): number {
    return this.pacer.shown;
  }

  /** The text to show for `text` (the latest reply, which may be longer than what the last `push` saw). */
  view(text: string): string {
    return this.pacer.shown >= text.length ? text : revealedPrefix(text, this.pacer.shown, this.id);
  }

  /** The part of the reply that shows now. */
  get shown(): string {
    return this.view(this.text);
  }

  /** A new version of the reply arrived; call `tick` to show it. A shorter one is a correction: what is shown is cut back to it. */
  push(text: string, streaming: boolean) {
    if (text.length > this.pacer.target) this.arrivedAt = this.clock();
    this.text = text;
    this.pacer.push(text.length);
    this.streaming = streaming;
    if (!streaming) this.finish();
  }

  /** The reply finished: the rest drains within about PACE.finishMs. */
  finish() {
    this.streaming = false;
    this.pacer.finish();
  }

  /** Back in front after being away, or Reduce Motion: everything that arrived shows now. Returns how much that is. */
  flush(): number {
    return this.pacer.flush();
  }

  /** Runs a step at `now`; returns the ms until the next should run, or null when there is nothing to show until more text arrives. */
  tick(now: number): number | null {
    const cut = (from: number, want: number) => {
      const quiet = now - this.arrivedAt >= PACE.quietMs;
      return revealedPrefix(this.text, stepEnd(this.text, from, want, revealCeiling(this.text, !this.streaming || quiet)), this.id).length;
    };
    const wait = this.pacer.step(now, cut);
    if (wait !== null) return wait;
    // held back while the reply pauses: shown once the pause has lasted quietMs
    return this.pacer.done ? null : Math.max(1, Math.ceil(this.arrivedAt + PACE.quietMs - now));
  }
}
