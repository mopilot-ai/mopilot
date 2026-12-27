// Moving a chat to another project's folder: the chat's current native session goes on there (a copy where its agent can
// make one, else a new session that is given the conversation), all committed to the chat's record in one write.
const crypto = require('node:crypto');
const path = require('node:path');
const { parseKind } = require('../../shared/harnessKind.mjs');
const { HandoffTooLarge } = require('../../shared/handoff.mjs');
const { standingPermission } = require('../../shared/effectivePermission.mjs');
const { segmentKey } = require('../platform/segmentOwner.cjs');
const { fromRendererSegment } = require('../platform/chats.cjs');
const { switchAdapter } = require('./switchAdapters.cjs');
const { setModeId } = require('./switchPermission.cjs');
const { recordedOf } = require('../harness/acp/settings.cjs');
const { acpModeControl, acpPlanOn } = require('../../shared/acpMode.mjs');
const { fs } = require('../platform/ports/fs.cjs');
const { withTimeout } = require('../platform/timeout.cjs');
const { folderMutation, acquireFolderMutation } = require('./folderMutation.cjs');
const { ignoring, messageOf, noteIgnored } = require('../ignored.cjs');

/** A saved segment's family; its kind is always one the reader knows. */
const familyOf = (kind) => /** @type {{ family: string }} */ (parseKind(kind)).family;
const keyOf = (seg) => segmentKey(seg.kind, seg.nativeId);

/** A move whose agent has not made the chat's session by then is given up: meanwhile the chat takes no message. */
const LIMIT_MS = 120_000;

/** What still runs in a chat in this session state, so that it can't move, or null. */
function busyReason(s) {
  if (s.turn === 'running' || s.turn === 'awaitingUser') return 'Wait for the turn to finish';
  if (s.pendingSwitch || s.switching) return 'Send or undo the agent switch first';
  const background = s.tasks?.some((t) => t.status === 'running') || (s.backgroundWork?.shells ?? 0) + (s.backgroundWork?.agents ?? 0) > 0;
  if (background || s.lateWork) return 'Wait for its background work to finish';
  if (s.runningElsewhere) return 'Another app is running a turn here';
  return null;
}

/**
 * How each family copies a session into another folder, answering the copy's id. A family with none starts a new session.
 * @param {{ claude: { forkLinkedSession: (id: string, cwd: string, options: { keepIds: boolean }) => Promise<{ sessionId: string }> },
 *           codex: () => { fork: (params: object) => Promise<{ thread: { id: string } }> },
 *           register: (key: string, info: { cwd: string, resume: boolean }) => unknown }} o
 */
const copiers = ({ claude, codex, register }) => ({
  claude: async (id, cwd) => {
    const { sessionId } = await claude.forkLinkedSession(id, cwd, { keepIds: true });
    // the adapter is told the folder of a session it has not run yet
    register(segmentKey('claude', sessionId), { cwd, resume: true });
    return sessionId;
  },
  // the goal goes along and waits for the next message; a Read only chat says so, or Codex would mark the folder trusted
  codex: async (id, cwd, permission) => {
    const trust = permission === 'read-only' ? { sandbox: permission } : { trustFolder: true };
    return (await codex().fork({ threadId: id, cwd, deferGoalContinuation: true, ...trust })).thread.id;
  },
});

/** What a family's move does beyond the session itself. */
const OWN = {
  codex: {
    /** What the new thread is opened with. @param {any} r the SwitchRunner */
    openedWith: (r, config) => ({ permission: standingPermission(r.prefs(), config) }),
    // a goal is the thread's own: a new one would run it without the conversation, so it is not left behind unsaid
    async cannotStartAnew(goalOf, id) {
      const goal = await goalOf(id);
      return goal && goal.status !== 'complete' ? 'Clear the goal first' : null;
    },
    /** The new thread takes the old one's place on the account the person put it on. @param {any} r */
    async takeOver(r, chatId, from, to) {
      try {
        await r.putAccount?.({ chatId, harness: 'codex', nativeId: to, account: null, from });
      } catch (error) {
        r.toast('error', `Couldn't keep this chat's account (${messageOf(error)}); it uses the one in use`, null);
      }
    },
  },
};

/**
 * A new ACP session takes the settings of the one it follows, set as a reopen sets them (harness/acp/settings.cjs). Its
 * mode is what the person let the agent do: a session that can't be put on it is no place for the chat.
 * @param {any} r the SwitchRunner @param {string} kind @param {string} oldKey @param {any} prepared
 */
async function carrySettings(r, kind, oldKey, prepared) {
  const host = r.acpHost;
  const chat = prepared.chat;
  const rec = recordedOf(await host.items.readAsync(oldKey));
  if (rec.mode) host.items.append(chat.key, { t: 'mode', modeId: rec.mode, at: host.now() });
  for (const [configId, value] of Object.entries(rec.config)) host.items.append(chat.key, { t: 'config', configId, value, at: host.now() });
  const failed = await host.reapplySettings(chat);
  const control = acpModeControl(chat.state);
  // the open session knows best; a closed one is on what its transcript says
  const recorded = control?.via === 'config' ? (rec.config[control.configId] ?? rec.mode) : rec.mode;
  const mode = acpModeControl(host.chats.get(oldKey)?.state)?.current ?? recorded;
  const refused = mode ? await setModeId(r, prepared, mode, r.label(kind)) : null;
  if (refused) throw new Error(refused);
  if (failed.length) r.toast('error', `${r.label(kind)} didn't take ${failed.join(', ')}; it keeps its own`, null);
  // the first message keeps the plan, as in a chat opened in it (harness/acp/planMode.cjs)
  if (acpPlanOn(chat.state, host.quirksOf?.(chat.harness)?.plan)) chat.openedInPlan = true;
}

/**
 * @param {{ runner: () => any, chats: () => any, controller: () => any, copy: Partial<Record<string, (id: string, cwd: string, permission?: string) => Promise<string>>>,
 *           discard?: Partial<Record<string, (id: string) => unknown>>, commandRunning?: (chatId: string) => boolean,
 *           carryDiffs?: (from: string, to: string) => unknown, goalOf?: (threadId: string) => Promise<{ status: string } | null | undefined>,
 *           scheduled?: (key: string) => boolean, moved?: (e: { chatId: string, from: string, to: string }) => unknown,
 *           isFolder?: (p: string) => boolean, now?: () => number, limitMs?: number }} o
 *   runner: the SwitchRunner, whose history, new-session and handoff steps a move shares with a switch of agent
 *   controller: the ChatController, which holds the chat's messages while it moves
 *   moved: the chat goes on in session `to`; what still runs for it in the old folder ends
 */
function createChatMove({
  runner,
  chats,
  controller,
  copy,
  discard = {},
  commandRunning = () => false,
  carryDiffs = () => undefined,
  goalOf = async () => null,
  scheduled = () => false,
  moved = () => undefined,
  isFolder = folderThere,
  now = Date.now,
  limitMs = LIMIT_MS,
}) {
  /** @type {Map<string, string>} chat id -> the session whose running turn was given the conversation */
  const sent = new Map();

  const sessionOf = (chatId) => controller().state.get(chatId);

  /** Why this chat has to stay in its folder, or null: asked before the move and again before it is saved. */
  function staying(chatId) {
    if (controller().remote.owns?.(chatId)) return 'A chat on another computer stays in its folder';
    const meta = chats().records.get(chatId)?.meta;
    if (meta?.momo || runner().workspaceOf(chatId)) return 'This chat always works in its own folder';
    if (parseKind(runner().ref(chatId).kind)?.family === 'terminal') return 'A terminal chat stays in its folder';
    // its next message starts a session in the folder it was continued in (switchContinue.cjs)
    if (runner().pendingContinue(chatId)) return 'Send a message first: the chat has just come back to this computer';
    const busy = busyReason(sessionOf(chatId));
    if (busy) return busy;
    if (commandRunning(chatId)) return 'Wait for the command to finish';
    // a wake-up or cron job keeps a session's process, which would later go on in the old folder with no turn in the chat
    const later = chats()
      .record(chatId)
      .segments.find((s) => scheduled(keyOf(s)));
    return later ? `Ask ${runner().label(later.kind)} to stop its scheduled wake-up first` : null;
  }

  /** Why this chat can't move, or null. */
  function blocked(chatId) {
    // another move, or a linked chat's merge into its folder
    if (folderMutation(controller(), chatId)) return 'Its folder is being changed. Try again in a moment';
    return staying(chatId) ?? (sessionOf(chatId).queue.length ? 'Send or remove the queued message first' : null);
  }

  /** Whether the agent gets the conversation again because its session can't be copied there. */
  const handsOver = (record) => {
    const cur = record.segments.at(-1);
    const came = record.segments.slice(0, -1).some((s) => s.kind === cur.kind && s.nativeId === cur.nativeId);
    // a session still waiting for the conversation has nothing to copy
    return came || owed(record, cur) || !copy[familyOf(cur.kind)];
  };

  function preview(chatId) {
    const why = blocked(chatId);
    return { blocked: why, handoff: !why && handsOver(chats().record(chatId)) };
  }

  /** The new session for the chat in `cwd`, and the segments that keep every turn in order with it. */
  async function prepare(chatId, cwd) {
    const r = runner();
    const before = r.ref(chatId);
    const { segs, failed, turns, cwd: was } = await r.chatTurns(chatId, before);
    if (failed.length) throw new Error("Part of this chat's history can't be read right now");
    const cur = segs.at(-1);
    const own = turns.length - cur.start;
    const family = familyOf(cur.kind);
    const claimed = [];
    const claim = (key) => (claimed.push(key), r.claim(key, chatId));
    const next = { kind: cur.kind, instance: null, provider: null, model: cur.model, count: null };
    /** @type {string | null} the native session this move made */
    let made = null;
    // a move that doesn't happen leaves no session of its own behind, to sit open or to show up as another chat
    const undo = async () => {
      for (const key of claimed) {
        r.unclaim(key, chatId);
        // the host takes its own keys only: a session and its transcript go, any other key is left to `discard`
        r.acpHost.remove(key);
      }
      if (made)
        await Promise.resolve(discard[family]?.(made)).catch((error) => noteIgnored("remove an unused copy of a chat's session", error));
    };
    const special = OWN[family];
    const opened = special?.openedWith(r, chats().record(chatId).meta.config);
    try {
      if (own > 0 && !handsOver({ segments: segs, meta: chats().record(chatId).meta })) {
        made = await /** @type {NonNullable<typeof copy[string]>} */ (copy[family])(cur.nativeId, cwd, opened?.permission);
        const key = segmentKey(cur.kind, made);
        claim(key);
        await carryDiffs(segmentKey(cur.kind, cur.nativeId), key);
        // the copy holds the running part's turns, so it takes that part's place
        cur.count = 0;
        segs.push({ ...next, nativeId: made, start: cur.start, ...(cur.handoff ? { handoff: cur.handoff } : {}) });
        return { before, segs, turns, was, made, context: null, prepared: null, undo };
      }
      const why = await special?.cannotStartAnew(goalOf, cur.nativeId);
      if (why) throw new Error(why);
      const prepared = await r.startNative(chatId, cur.kind, cwd, cur.model, claimed, opened);
      made = prepared.nativeId;
      // a session its host holds open has settings of its own, kept there
      if (prepared.chat) await carrySettings(r, cur.kind, before.key, prepared);
      const key = segmentKey(cur.kind, prepared.nativeId);
      const context = turns.length ? { key, text: await handoff(r, chatId, before, cwd, turns, cur) } : null;
      cur.count = own;
      segs.push({ ...next, nativeId: prepared.nativeId, start: turns.length });
      return { before, segs, turns, was, made, context, prepared, undo };
    } catch (error) {
      await undo();
      throw error;
    }
  }

  const handoff = (r, chatId, before, cwd, turns, cur) =>
    r.handoff({
      chatId,
      mode: 'auto',
      since: 0,
      from: before.kind,
      ref: before,
      target: { harness: before.kind, model: cur.model ?? '', modelLabel: '', mode: 'auto' },
      cwd,
      turns,
      fromModel: cur.model,
    });

  /**
   * @param {string} chatId
   * @param {{ projectId: string, cwd: string, from: string, to: string }} target from and to: the projects' names, for the line in the chat
   */
  async function move(chatId, { projectId, cwd, from, to }) {
    const why = blocked(chatId);
    if (why) return { ok: false, error: why };
    if (!path.isAbsolute(cwd) || !isFolder(cwd)) return { ok: false, error: "That project's folder isn't there" };
    // a message that comes meanwhile, a linked chat's answer too, waits in the queue and goes out where the chat is then
    const release = /** @type {() => void} */ (
      acquireFolderMutation(controller(), chatId, () => controller().drain(chatId)?.catch(ignoring('send what came while a chat moved')))
    );
    return carry(chatId, { projectId, cwd, from, to })
      .catch((error) => ({ ok: false, error: error instanceof HandoffTooLarge ? 'This chat is too long to hand over' : messageOf(error) }))
      .finally(release);
  }

  /** What the record keeps of a chat that goes on in `cwd`: its sessions so far stay where they ran, and so do its turns. */
  function goneTo(record, cwd, was) {
    const before = record.meta.movedTo;
    return {
      cwd,
      left: [...new Set([...(before?.left ?? []), ...record.segments.map(keyOf)])],
      // the turns so far ran in the folder the chat is leaving: their undo, links and files stay there
      ran: [...(before?.ran ?? []), { cwd: before?.cwd ?? was, until: now() }],
    };
  }

  async function carry(chatId, { projectId, cwd, from, to }) {
    const was = JSON.stringify(chats().record(chatId).segments);
    const preparing = prepare(chatId, cwd);
    const silent = `${runner().label(runner().ref(chatId).kind)} didn't answer. The chat stays where it was`;
    const done = await withTimeout(preparing, limitMs, silent).catch((error) => {
      // what the agent makes after the wait is over is no chat's
      preparing.then(
        (late) => late.undo(),
        () => undefined,
      );
      throw error;
    });
    const record = chats().record(chatId);
    // anything that changed the chat while its session was made keeps the chat where it is
    const changed = JSON.stringify(record.segments) !== was ? 'The chat changed while it was moving' : staying(chatId);
    const note = {
      id: `move-${crypto.randomUUID()}`,
      kind: 'move',
      text: `Moved from ${from} to ${to}`,
      turnId: done.turns.at(-1)?.id ?? null,
      turn: done.turns.length - 1,
      at: now(),
    };
    const meta = {
      ...record.meta,
      projectId,
      worktreeOf: null,
      movedTo: { ...goneTo(record, cwd, done.was), context: done.context },
      notes: done.turns.length ? [...record.meta.notes, note] : record.meta.notes,
    };
    if (changed || !save({ ...record, segments: done.segs, meta })) {
      await done.undo();
      return { ok: false, error: changed ?? "Couldn't save the chat" };
    }
    // a window hears of it from the record alone: a change of agent's 'switched' event would reset the chat's model there
    const r = runner();
    // before a message can go out
    await OWN[familyOf(done.before.kind)]?.takeOver(r, chatId, done.before.id, done.made);
    moved({ chatId, from: done.before.id, to: r.ref(chatId).id });
    r.invalidate();
    r.segmentEnded?.({ chatId, from: done.before, to: r.ref(chatId) });
    r.changed(chatId);
    if (done.prepared) switchAdapter(done.before.kind).activate?.(r, done.prepared);
    return { ok: true };
  }

  /** Write a chat's record; false when it isn't on the disk. */
  function save(record) {
    try {
      return chats().commit(record);
    } catch (error) {
      noteIgnored('save a moved chat', error);
      return false;
    }
  }

  /**
   * A fork of a moved chat is a moved chat too, saved before the window shows it: where it works, where its earlier turns
   * ran, and which of its sessions stayed in an old folder. Its segment i is the fork of the source's segment i, and the
   * window forked the last one's session into `cwd` (src/session/harness/forkSwitched.ts).
   * @param {string} sourceId @param {string} forkId @param {any[]} segments as the window holds them @param {string} cwd
   */
  function forked(sourceId, forkId, segments, cwd) {
    const source = chats().record(sourceId);
    const moved = source.meta.movedTo;
    const segs = segments.map((s, i) => fromRendererSegment(s, source.segments[i]?.handoff));
    const running = keyOf(segs.at(-1));
    const left = segs.map(keyOf).filter((key, i) => key !== running && leftBehind(source, source.segments[i]));
    const unsent = segs.length === source.segments.length && owed(source, source.segments.at(-1));
    const context = unsent ? { key: running, text: moved.context.text } : null;
    const record = chats().record(forkId);
    const movedTo = { cwd, left: [...new Set(left)], context, ran: moved.ran };
    if (!save({ ...record, segments: segs, meta: { ...record.meta, movedTo } })) return { ok: false, error: "Couldn't save the chat" };
    runner().changed(forkId);
    return { ok: true };
  }

  /**
   * Run on put the chat in another folder, on a machine or back on this Mac (electron/host/ownership.cjs): a moved chat's
   * record follows it there. A chat that never moved has no folder on its record.
   * @param {string} chatId @param {string | null} folder null when it isn't known
   */
  function continued(chatId, folder) {
    const record = chats().records.get(chatId);
    if (!folder || !record?.meta?.movedTo) return;
    chats().patchMeta(chatId, { movedTo: { ...record.meta.movedTo, ...goneTo(record, folder, null) } });
    runner().changed(chatId);
  }

  /** The controller's beforeDispatch step: gives a new session the conversation. */
  function beforeDispatch({ chatId, item, ref, kind }) {
    const context = chats().records.get(chatId)?.meta?.movedTo?.context;
    if (!context || context.key !== ref.key) return;
    // a compaction carries nothing, so its end says nothing about what the session has
    if (item.opts.compact) return void sent.delete(chatId);
    // a steer joins the turn that was given it
    if (kind === 'steer' && sent.get(chatId) === ref.key) return;
    const own = item.opts.prefix;
    if (!own?.includes(context.text)) item.opts = { ...item.opts, prefix: own ? `${context.text}\n\n${own}` : context.text };
    sent.set(chatId, ref.key);
  }

  /**
   * The controller's onFinished step: a turn that was given the conversation and ended well, so the session has it. One
   * that failed or was stopped may never have kept it: the next message carries it again.
   */
  function finished({ chatId, completed }) {
    const key = sent.get(chatId);
    sent.delete(chatId);
    const movedTo = chats().records.get(chatId)?.meta?.movedTo;
    if (completed && key && movedTo?.context?.key === key) chats().patchMeta(chatId, { movedTo: { ...movedTo, context: null } });
  }

  return { preview, move, forked, continued, beforeDispatch, finished };
}

function folderThere(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

/** Whether a move left this segment's session in the folder the chat moved from, where a switch back must not resume it. */
const leftBehind = (record, seg) => !!record?.meta?.movedTo?.left.includes(segmentKey(seg.kind, seg.nativeId));

/** Whether this segment's session was made by a move and no turn has given it the conversation yet: it holds nothing to resume. */
const owed = (record, seg) => record?.meta?.movedTo?.context?.key === segmentKey(seg.kind, seg.nativeId);

module.exports = { createChatMove, copiers, busyReason, leftBehind, owed };
