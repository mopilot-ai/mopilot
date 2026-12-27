// The frames of one turn trace as JPEG files in `<dir>/frames/`, kept under a count and a byte cap by thinning: past a cap every other frame already saved goes (deleted in small asynchronous batches), so a long turn keeps its whole length at a lower frame rate instead of stopping.
const path = require('node:path');
const { fs } = require('../../../platform/ports/fs.cjs');
const { mkdirPrivate } = require('../../../platform/privateFiles.cjs');
const { noteIgnored } = require('../../../ignored.cjs');
const { jpegSize } = require('./movWriter.cjs');

/** How many files one asynchronous delete batch removes before it lets the event loop run. */
const BATCH = 25;

class FrameFiles {
  /**
   * @param {string} dir the trace's folder
   * @param {number} max most frames kept at once
   * @param {number} [maxBytes] most frame bytes kept at once
   * @param {((kept: (count: number) => number) => void) | null} [onThin] told after a thinning how a frame count before it maps to the count after (the trace's actions point at frame counts)
   */
  constructor(dir, max, maxBytes = Infinity, onThin = null) {
    this.dir = path.join(dir, 'frames');
    mkdirPrivate(this.dir);
    this.max = max;
    this.maxBytes = maxBytes;
    this.onThin = onThin;
    /** @type {{ file: string, at: number }[]} */
    this.frames = [];
    /** @type {Map<string, number>} file -> its size */
    this.sizes = new Map();
    /** file names are never reused, so a thinned trace's new frame can't take a deleted one's name */
    this.seq = 0;
    this.width = 0;
    this.height = 0;
    this.bytes = 0;
    /** @type {string[]} files waiting to be deleted */
    this.doomed = [];
    /** @type {Promise<void>} resolves when every file thinned so far is gone */
    this.settled = Promise.resolve();
    this.draining = false;
  }

  /** Whether another frame of `size` bytes fits without thinning. */
  #fits(/** @type {number} */ size) {
    return this.frames.length < this.max && this.bytes + size <= this.maxBytes;
  }

  add(/** @type {Buffer} */ jpeg, /** @type {number} */ at) {
    const size = jpegSize(jpeg);
    if (!size) return false;
    // thin until it fits; two frames are the least a trace keeps, so a single frame over the cap is not saved
    while (!this.#fits(jpeg.length) && this.frames.length > 2) this.#thin();
    if (!this.#fits(jpeg.length)) return false;
    if (!this.frames.length) Object.assign(this, size);
    const file = `${String(++this.seq).padStart(5, '0')}.jpg`;
    fs.writeFileSync(path.join(this.dir, file), jpeg, { mode: 0o600 });
    this.frames.push({ file: `frames/${file}`, at });
    this.sizes.set(file, jpeg.length);
    this.bytes += jpeg.length;
    return true;
  }

  /** Drops every other frame (the first and the newest stay); their files are deleted in the background. */
  #thin() {
    const old = this.frames;
    const last = old.length - 1;
    // frames kept among the first `count` of the old list
    const before = [0];
    this.frames = [];
    for (const [i, frame] of old.entries()) {
      const keep = i % 2 === 0 || i === last;
      before.push(before[i] + (keep ? 1 : 0));
      if (keep) this.frames.push(frame);
      else {
        const file = path.basename(frame.file);
        this.bytes -= /** @type {number} */ (this.sizes.get(file));
        this.sizes.delete(file);
        this.doomed.push(file);
      }
    }
    this.onThin?.((count) => before[Math.min(count, last + 1)]);
    this.#drain();
  }

  /** Deletes the doomed files BATCH at a time, never inside the call that wrote a frame. */
  #drain() {
    if (this.draining) return;
    this.draining = true;
    this.settled = new Promise((resolve) => {
      const step = () => {
        const batch = this.doomed.splice(0, BATCH);
        void Promise.all(
          batch.map((file) =>
            fs.promises.unlink(path.join(this.dir, file)).catch((/** @type {unknown} */ error) => {
              // gone already (the chat's folder was removed under the trace)
              noteIgnored('delete a thinned trace frame', error, ['ENOENT']);
            }),
          ),
        ).then(() => {
          if (this.doomed.length) return void setImmediate(step);
          this.draining = false;
          resolve();
        });
      };
      setImmediate(step);
    });
  }

  finish() {
    return this.frames.length ? { frames: this.frames.length, width: this.width, height: this.height, bytes: this.bytes } : null;
  }
}

module.exports = { FrameFiles };
