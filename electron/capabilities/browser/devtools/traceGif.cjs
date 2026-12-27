// Save as GIF on a turn trace's Replay: the frames the trace kept (never a page it may not record: the recorder left those out), through the GIF recorder's encoder.
const path = require('node:path');
const { fs } = require('../../../platform/ports/fs.cjs');
const { encodeFrames, WIDTH, MAX_FRAMES } = require('../gifRecorder.cjs');

/** A saved GIF over this is encoded again from every other frame (as browser_gif_creator's is). */
const MAX_GIF_BYTES = 15 * 1024 * 1024;
/** A frame file of a trace, as FrameFiles names it. */
const FRAME_FILE = /^frames\/\d+\.jpg$/;

/** At most `max` of the frames, spread evenly, the first and the last among them. */
function sampled(/** @type {any[]} */ frames, /** @type {number} */ max) {
  if (frames.length <= max) return frames;
  return Array.from({ length: max }, (_, i) => frames[Math.round((i * (frames.length - 1)) / (max - 1))]);
}

/**
 * Encodes the trace in `dir` into a GIF at `file`.
 * @param {{ images: { fromBuffer: (buf: Buffer) => any }, dir: string, file: string, width?: number, maxBytes?: number, maxFrames?: number }} o
 * @returns {Promise<{ file: string, frames: number, bytes: number }>}
 */
async function saveTraceGif({ images, dir, file, width = WIDTH, maxBytes = MAX_GIF_BYTES, maxFrames = MAX_FRAMES }) {
  const trace = JSON.parse(await fs.promises.readFile(path.join(dir, 'trace.json'), 'utf8'));
  const frames = (Array.isArray(trace.frames) ? trace.frames : []).filter((/** @type {any} */ f) => FRAME_FILE.test(String(f?.file)));
  if (!frames.length) throw new Error('This replay has no frames to save.');
  const out = await encodeFrames({
    images,
    frames: sampled(frames, maxFrames).map((f) => ({ at: f.at, jpeg: () => fs.readFileSync(path.join(dir, f.file)) })),
    width,
    maxBytes,
  });
  await fs.promises.writeFile(file, out.gif, { mode: 0o600 });
  return { file, frames: out.frames, bytes: out.gif.length };
}

module.exports = { saveTraceGif, sampled };
