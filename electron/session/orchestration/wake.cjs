// Continuing a parent chat with its waiting notes: once none of the sessions it hears from is working, or at once for the note that one of them may have stalled (watchdog.cjs), which can't wait for that one to end.
const crypto = require('node:crypto');
const { noteIgnored } = require('../../ignored.cjs');
const { wakeText, WAKE_CAP } = require('../../../shared/sideSessions.mjs');
const { nameOf, rosterFor } = require('./family.cjs');
const { reportersOf, wakeWord } = require('./reportRoute.cjs');

/**
 * `parentId`'s record when the app may start a turn in it: it is a live chat, idle with nothing queued, unanswered or
 * starting; it was not stopped, its last turn was not cut short, it has had fewer than WAKE_CAP wakes since the user
 * last wrote, and no wake of it is on its way already. Null otherwise.
 * @param {any} orch the Orchestrator @param {string} parentId
 */
function wakeable(orch, parentId) {
  if (orch.unavailable || orch.archiving.has(parentId)) return null;
  // a chat the user steers from claude.ai is not started on by the app: its notes wait until the link is down
  if (orch.o.remotelyDriven?.(parentId)) return null;
  const p = orch.journal.parent(parentId);
  if (!p || p.wakes >= WAKE_CAP || p.held || p.cutShort) return null;
  if (!orch.o.chats.records.has(parentId) || orch.archived(parentId)) return null;
  const s = orch.o.controller.state.get(parentId);
  if (s.turn !== 'idle' || s.queue.length || s.approvals.length) return null;
  if (orch.starting.get(parentId) || orch.waking.has(parentId) || orch.noting.get(parentId)) return null;
  return p;
}

/** Start a turn in `parentId` that carries all its waiting notes, recorded first. False when the record failed. */
function send(orch, parentId, p, { waiting, stalled }) {
  const id = crypto.randomUUID();
  const text = wakeText({
    notes: p.notes.map((n) => n.body),
    roster: rosterFor(orch.o.controller, orch.journal, parentId, orch.archived, orch.o.notesDirectory),
    waiting,
    stalled,
  });
  const committed = orch.safely('record a wake-up', () =>
    orch.journal.change((d) => {
      d.deliveries[id] = {
        kind: 'wake',
        harness: orch.o.controller.ref(parentId).kind,
        chatId: parentId,
        at: orch.o.now(),
        notes: p.notes.map((n) => ({ childId: n.childId, body: n.body })),
      };
      Object.assign(d.parents[parentId], { notes: [], wakes: p.wakes + 1 });
    }),
  );
  if (!committed) return false;
  orch.waking.set(parentId, id);
  // a wake the harness doesn't take waits first in the parent's queue, so its notes still arrive
  orch.o
    .send(parentId, { id, sideSession: { id }, text, attachments: [], opts: { human: false } })
    .catch((error) => noteIgnored('wake a parent chat', error));
  return true;
}

/** The reporters of `parentId` and what each is doing, as its wake sees it. */
function reporting(orch, parentId) {
  // its own children and those it hears from while their parent is archived; a new request to the user still counts as work
  const children = reportersOf(orch, parentId);
  const words = children.map((id) => wakeWord(orch, id));
  return {
    working: words.includes('working') || words.includes('queued'),
    waiting: children.filter((_, i) => words[i] === 'needs the user').map((id) => nameOf(orch.journal, id)),
  };
}

/**
 * Continue a parent with its waiting notes when it may be (wakeable), a note is from a turn it drove that finished and
 * none of its children is working (one waiting for the user is named instead).
 */
function maybeWake(orch, parentId) {
  const p = wakeable(orch, parentId);
  if (!p?.notes.some((n) => n.wakes)) return false;
  const { working, waiting } = reporting(orch, parentId);
  return working ? false : send(orch, parentId, p, { waiting, stalled: false });
}

/** Continue a parent that has a note of a stalled session waiting, whether or not others are still working. */
function wakeForStall(orch, parentId) {
  const p = wakeable(orch, parentId);
  if (!p?.notes.some((n) => n.stall)) return false;
  return send(orch, parentId, p, { waiting: reporting(orch, parentId).waiting, stalled: true });
}

module.exports = { maybeWake, wakeForStall, wakeable };
