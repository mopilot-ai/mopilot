// The record a mid-chat switch hands the new agent, written in main (shared/handoff.mjs): sized to the target's own context
// window, with the turns it cut named by id and readable back (a MoPilot tool, else a file in the chat's private folder), the
// pictures it sends again, and the receipt the switch divider shows. SwitchRunner calls it; it holds no state.
const path = require('node:path');
const { composeHandoff, composeHandoffWithReceipt, HandoffTooLarge, heldText, imagesThatFit } = require('../../shared/handoff.mjs');
const { fullHistoryText, historyImages } = require('../../shared/handoffTurns.mjs');
const { prefixUnits } = require('../../shared/textPrefix.mjs');
const { parseKind } = require('../../shared/harnessKind.mjs');
const { noteIgnored } = require('../ignored.cjs');
const { fs } = require('../platform/ports/fs.cjs');
const { readChatTurns } = require('../harness/items/acpTranslator.cjs');

/** The most earlier pictures sent again with the message, and the biggest one (bytes). */
const IMAGES_MAX = 3;
const IMAGE_BYTES = 8 * 1024 * 1024;

/** The words a switch that cannot fit says, one line (72 characters at most): why, and the choice the sheet has. */
const tooLargeSaid = (label) =>
  `This chat is too long for ${label.length > 14 ? `${prefixUnits(label, 13)}…` : label}. Switch with a summary instead.`;

/** `p` with its folders resolved as far as they exist (the file itself may not be written yet), so a link out of a folder is seen. */
function realPath(p) {
  const abs = path.resolve(p);
  try {
    return fs.realpathSync(abs);
  } catch {
    const up = path.dirname(abs);
    return up === abs ? abs : path.join(realPath(up), path.basename(abs));
  }
}

/** Whether `file` is under the folder `dir`, by real paths. */
function inside(dir, file) {
  if (!dir) return false;
  const rel = path.relative(realPath(dir), realPath(file));
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
}

/** Whether the target takes pictures: a first-tier harness does, any other as its handshake said (null: not known yet). */
function takesImages(r, harness, prepared) {
  const basic = parseKind(harness)?.basic;
  if (!basic) return true;
  const key = prepared?.chat?.key;
  return !!key && r.acpHost?.takesImages?.(key) === true;
}

/** The newest earlier pictures (at most `max`) that still exist on this Mac, to go again beside the user's message: `{ send, total }`. */
function picturesToSend(r, turns, first, takes, max) {
  const all = historyImages(turns, first);
  const usable = (/** @type {{ path: string | null }} */ i) => {
    try {
      return !!i.path && fs.statSync(i.path).isFile() && fs.statSync(i.path).size <= IMAGE_BYTES;
    } catch {
      return false;
    }
  };
  /** @type {string[]} */
  const send = takes && max > 0 ? [.../** @type {Set<string>} */ (new Set(all.filter(usable).map((i) => i.path)))].slice(-max) : [];
  return { send, total: all.length };
}

/**
 * The handoff for a switch: its text, its receipt and the pictures to send again. Throws HandoffTooLarge when the conversation
 * cannot fit the target's window in any form (a summary or the workspace always can).
 * @param {any} r the SwitchRunner
 * @param {{ chatId: string, mode: any, since: number, from: string, ref: any, target: any, cwd: string, turns: any[], fromModel?: string, holds?: boolean, prev?: any, prepared?: any, pictures?: boolean }} o pictures: whether the caller sends the earlier pictures along
 * @returns {Promise<{ text: string, receipt: any, images: string[] }>}
 */
async function composeFor(
  r,
  { chatId, mode, since, from, ref, target, cwd, turns, fromModel, holds = true, prev = null, prepared = null, pictures = true },
) {
  const note = mode === 'summary' ? await r.summarize(chatId, from, ref, cwd) : null;
  const handed = turns.slice(since);
  const window = Number.isFinite(target.contextWindow)
    ? target.contextWindow
    : await Promise.resolve(r.windowOf(chatId, target.harness, target.model, prev)).catch((error) => {
        noteIgnored("read the target model's context window", error);
        return null;
      });
  // the pictures first: each takes a fixed share of the budget (shared/handoff.mjs IMAGE_TOKENS), and the record says they come
  const pics =
    !pictures || mode === 'workspace' || mode === 'summary'
      ? { send: [], total: 0 }
      : picturesToSend(
          r,
          handed,
          since + 1,
          takesImages(r, target.harness, prepared),
          Math.min(IMAGES_MAX, imagesThatFit(target.model, window, target.harness)),
        );
  const parts = {
    from,
    fromLabel: r.label(from),
    fromModel,
    mode,
    turns: handed,
    since,
    targetModel: target.model,
    targetHarness: target.harness,
    window,
    images: pics.send.length,
    note,
    workspace: await r.workspace(cwd),
    // the tabs and locks are the chat's, not the segment's: the new harness is told which it holds (a new chat holds none)
    held: holds ? heldText(r.held(chatId), target.harness) : '',
  };
  // the tools reach the target now, as its caps say (a bridge that is down means no): else it is given the history as a file
  // A MoMo chat is kept apart from the coding side: it is never given MoPilot's coding tools (NOT_MOMO), and a brain reads only its workspace,
  // so it gets the file only when that file is in there; else its record says to ask the user.
  const apart = !!r.isolated?.(chatId);
  const tools = apart
    ? false
    : await Promise.resolve(r.hasTools(target.harness)).catch((error) => {
        noteIgnored('ask whether the target reads cut turns with a tool', error);
        return false;
      });
  const kept = tools ? null : (r.historyFile?.pathOf(chatId) ?? null);
  const file = kept && apart && !inside(r.workspaceOf?.(chatId), kept) ? null : kept;
  let out = composeHandoffWithReceipt({ ...parts, readback: tools ? { kind: 'tool' } : file ? { kind: 'file', path: file } : null });
  if (out.tooLarge) throw new HandoffTooLarge(out.receipt.window);
  if (out.receipt.readBack === 'file') {
    // the file the text names is written before the text goes out; one that cannot be written leaves the agent to ask the user
    const written = await Promise.resolve(r.historyFile.write(chatId, fullHistoryText(handed, since + 1))).catch((error) => {
      noteIgnored("write a chat's history for a handoff", error);
      return false;
    });
    if (!written) out = composeHandoffWithReceipt({ ...parts, readback: null });
  }
  return {
    text: out.text,
    receipt: { ...out.receipt, ...(pics.total ? { images: { sent: pics.send.length, total: pics.total } } : {}) },
    images: pics.send,
  };
}

/** A basic-harness chat's handoff record: its conversation from its transcript (its first `keep` turns, when given), in the folder its session ran in. */
async function basicRecord(r, ref, keep) {
  const key = ref.key ?? `${ref.kind}:${ref.id}`;
  // a turn still running there is handed over as far as it got, not as cut off
  const { turns, cwd } = r.acpHost
    ? await readChatTurns(r.acpHost, key, key, { cwd: r.home, find: true, live: true })
    : { turns: [], cwd: r.home };
  return composeHandoff({
    from: ref.kind,
    fromLabel: r.acpQuirks.describe(parseKind(ref.kind)?.basic)?.label ?? ref.kind,
    fromModel: null,
    mode: 'auto',
    turns: keep === undefined ? turns : turns.slice(0, Math.max(0, keep)),
    since: 0,
    targetModel: '',
    note: null,
    // the tabs and locks stay with the chat they were taken for: the new chat holds none
    workspace: await r.workspace(cwd),
  });
}

module.exports = { composeFor, basicRecord, tooLargeSaid, takesImages };
