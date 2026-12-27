// Editing an earlier message on a harness of the basic tier, in the same MoPilot chat. Where the session can fork at that
// message itself (opencode on its own server) the chat goes on in the fork, files put back; else a new session of the same
// harness starts from the earlier turns, the way a harness switch seeds its target (switch.cjs). The turns after the cut
// leave the chat either way.
const { estimateTokens, HandoffTooLarge } = require('../../shared/handoff.mjs');
const { tooLargeSaid } = require('./switchHandoff.cjs');
const { messageOf } = require('../ignored.cjs');
const { segmentKey } = require('../platform/segmentOwner.cjs');
const { noteIgnored } = require('../ignored.cjs');
const { userError } = require('../../shared/userError.mjs');
const { owed } = require('./chatMove.cjs');
const { switchAdapter } = require('./switchAdapters.cjs');

/** The divider where a chat was rewound by its session itself, and what a restart that couldn't says about the files. */
const REWOUND = 'Rewound to here';
const KEPT = "Files can't be restored for this message. Send again to restart from here and keep them as they are, or Undo.";

/** The divider the chat shows where it restarted. */
const DIVIDER = 'Restarted from here';
const EARLIER = 'That message ran on an earlier harness. Branch the chat instead.';

/**
 * @param {any} r the SwitchRunner
 * @param {string} chatId
 * @param {{ restart: { keep: number, restore?: boolean }, config?: object }} ps keep: how many of the chat's turns the chat
 *   goes on from; restore: where the session forks there itself, put the files back too
 * @param {unknown} origin
 * @param {string[]} claimed native sessions claimed for the chat while it settles; the caller drops the claims
 * @param {() => void} check assert the triggering input still owns this restart after each wait
 * @returns {Promise<{ ready: boolean, error?: string, prefix?: string, note?: object }>}
 */
async function performRestart(r, chatId, ps, origin, claimed, check) {
  const before = r.ref(chatId);
  const { segs, cwd, turns } = await r.chatTurns(chatId, before);
  check();
  const keep = Math.max(0, Math.min(ps.restart.keep, turns.length));
  const cur = segs[segs.length - 1];
  // the cut must fall in the segment now running: an earlier one belongs to a harness this session cannot reopen at a turn
  if (keep < cur.start) {
    r.toast('error', EARLIER, origin);
    return { ready: false, error: EARLIER };
  }
  const restore = ps.restart.restore === true;
  // a segment that came back to a session starts partway into it: its earlier segments there hold the turns before
  const from = segs.slice(0, -1).reduce((n, s) => (s.kind === cur.kind && s.nativeId === cur.nativeId ? n + s.count : n), 0);
  let forked;
  try {
    // a fork of a session still waiting for the conversation would not have it either
    forked = owed(r.chats.record(chatId), cur)
      ? null
      : await switchAdapter(before.kind)?.fork?.(r, before, { from, keep: from + keep - cur.start, restore });
  } catch (e) {
    check();
    const why = `Couldn't rewind ${r.label(before.kind)}: ${userError(e)}`;
    r.toast('error', why, origin);
    return { ready: false, error: why };
  }
  if (forked) return commitFork(r, chatId, { before, cwd, turns, segs, cur, keep, forked, claimed, origin, check });
  check();
  // it was promised the files back, and this restart can't do that: the person decides, with the promise gone
  if (restore) {
    delete ps.restart.restore;
    r.toast('error', KEPT, origin);
    return { ready: false, error: KEPT };
  }
  cur.count = keep - cur.start;
  let prepared;
  try {
    prepared = await r.startNative(chatId, before.kind, cwd, cur.model, claimed, ps.config);
  } catch (e) {
    check();
    const why = `Couldn't restart ${r.label(before.kind)}: ${messageOf(e)}`;
    r.toast('error', why, origin);
    return { ready: false, error: why };
  }
  check();
  let text;
  try {
    text = await handoffFor(r, chatId, { before, cwd, turns, cur, keep });
  } catch (e) {
    check();
    // the earlier turns do not fit the model's window: the same words the sheet's switch gives
    if (!(e instanceof HandoffTooLarge)) throw e;
    const why = tooLargeSaid(r.label(before.kind));
    r.toast('error', why, origin);
    return { ready: false, error: why };
  }
  check();
  segs.push({
    kind: before.kind,
    nativeId: prepared.nativeId,
    instance: null,
    provider: null,
    model: cur.model,
    start: keep,
    count: null,
    handoff: { mode: 'auto', tokens: estimateTokens(text), text },
  });
  const failed = commit(r, chatId, segs, before);
  if (failed) return failed;
  r.emit({
    kind: 'switched',
    chatId,
    harness: before.kind,
    key: segmentKey(before.kind, prepared.nativeId),
    model: cur.model,
    fresh: !!prepared.fresh,
    start: keep,
    restart: keep,
  });
  return { ready: true, prefix: text, note: { kind: 'switch', text: DIVIDER, handoff: text } };
}

/** The context a segment that starts partway into the chat was given: its handoff note again, or a new one. */
const handoffFor = (r, chatId, { before, cwd, turns, cur, keep }) =>
  r.handoff({
    chatId,
    mode: 'auto',
    since: 0,
    from: before.kind,
    ref: before,
    target: { harness: before.kind, model: cur.model ?? '', modelLabel: '', mode: 'auto' },
    cwd,
    turns: turns.slice(0, keep),
    fromModel: cur.model,
  });

/**
 * The chat goes on in a fork of its session: the fork's transcript holds the running segment's earlier turns, so it takes
 * that segment's place from where it starts, and a later rewind can cut anywhere in it again. A cut at the segment's start
 * drops the message that carried the earlier turns in, so they are given again. A chat that can't move to the fork gets
 * its files back as they were.
 */
async function commitFork(r, chatId, o) {
  const { before, segs, cur, keep, forked, claimed, check } = o;
  let prefix;
  let handoff = cur.handoff;
  try {
    check();
    if (keep === cur.start && keep > 0) {
      prefix = await handoffFor(r, chatId, o);
      handoff = { mode: 'auto', tokens: estimateTokens(prefix), text: prefix };
      check();
    }
  } catch (e) {
    await forked.undo();
    throw e;
  }
  const key = segmentKey(before.kind, forked.nativeId);
  claimed.push(key);
  r.claim(key, chatId);
  cur.count = 0;
  segs.push({
    kind: before.kind,
    nativeId: forked.nativeId,
    instance: null,
    provider: null,
    model: cur.model,
    start: cur.start,
    count: null,
    ...(handoff ? { handoff } : {}),
  });
  const failed = commit(r, chatId, segs, before);
  if (failed) {
    await forked.undo();
    r.toast('error', failed.error, o.origin);
    return failed;
  }
  r.emit({ kind: 'switched', chatId, harness: before.kind, key, model: cur.model, fresh: false, start: keep, restart: keep });
  return { ready: true, ...(prefix ? { prefix } : {}), note: { kind: 'switch', text: REWOUND } };
}

/** Saves the chat's new segments and lets go of the session it left; the failure to report, or null. */
function commit(r, chatId, segs, before) {
  const now = r.chats.record(chatId);
  let saved;
  try {
    saved = r.chats.commit({ ...now, segments: segs });
  } catch (e) {
    return { ready: false, error: `The chat could not save its new session (${messageOf(e)})` };
  }
  if (!saved) return { ready: false, error: 'The chat could not save its new session' };
  r.invalidate();
  try {
    r.segmentEnded?.({ chatId, from: before, to: r.ref(chatId) });
  } catch (error) {
    noteIgnored("retire a chat's session after a restart", error);
  }
  r.changed(chatId);
  return null;
}

/**
 * A branch from one of a chat's messages where its session can fork there: the new chat's session, holding the chat's
 * first `keep` turns (all with null). Null where that isn't possible (a handoff note starts the branch instead): no
 * fork there, or a chat whose earlier turns ran in another session.
 * @param {any} r the SwitchRunner @param {string} chatId @param {number | null} keep
 * @returns {Promise<string | null>} the new chat's key
 */
async function branchNative(r, chatId, keep) {
  const ref = r.ref(chatId);
  const { segs } = await r.chatTurns(chatId, ref);
  const cur = segs[segs.length - 1];
  if (cur.start !== 0) return null;
  const forked = await switchAdapter(ref.kind)?.fork?.(r, ref, { keep });
  return forked?.key ?? null;
}

module.exports = { performRestart, branchNative, DIVIDER, EARLIER, REWOUND, KEPT };
