// The earlier pictures a harness switch sends again belong to the handoff, not to the user's message: they reach the new agent
// beside the handoff text (opts.handoffImages), the text says how many in its tag (images="2"), and every place that shows or
// brings back a user's message leaves the last that many pictures out. Pure.
const IMAGES_ATTR = /^(\s*<sage-handoff\b[^>]*?)\simages="(\d{1,2})"/;
const isPicture = (c) => c?.type === 'image' || c?.type === 'localImage';

/** A handoff block without the mark of its pictures: the message it goes with carries none. */
export function withoutImagesMark(text) {
  return typeof text === 'string' ? text.replace(IMAGES_ATTR, '$1') : text;
}

/** How many earlier pictures a user message's handoff block says went with it (0 when it holds no handoff). */
export function handoffImageCount(content) {
  if (!Array.isArray(content)) return 0;
  const first = content.find((c) => c?.type === 'text' && typeof c.text === 'string');
  return first ? Number(IMAGES_ATTR.exec(first.text)?.[2] ?? 0) : 0;
}

/** A user message's content without the earlier pictures the switch sent again: they are the last pictures in it. */
export function withoutHandoffImages(content) {
  const n = handoffImageCount(content);
  if (!n) return content;
  const at = content.map(isPicture);
  const total = at.filter(Boolean).length;
  let seen = 0;
  return content.filter((c, i) => !(at[i] && seen++ >= total - n));
}

/** The attachments a message's own options carry for the model alone: the earlier pictures the handoff sends again. */
export function handoffImageAttachments(opts) {
  const paths = Array.isArray(opts?.handoffImages) ? opts.handoffImages : [];
  return paths.filter((p) => typeof p === 'string' && p).map((path) => ({ kind: 'image', path, name: path.split(/[\\/]/).pop() }));
}
