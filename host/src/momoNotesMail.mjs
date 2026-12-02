// MoMo's notes from the mail a notice pass read (#5474 Function 2): the same tool-less reading model (counted against the day's budget) is shown a few mails and the notes at a time and answers note ops only; the notes service checks every op against the cited message (shared/momoCore/noteOps.ts) and writes the good ones as a background `change`, journaled and undoable. Mail is never owner words, so nothing it says becomes Confirmed or touches a Confirmed line.
import { randomMarkerId } from '../../shared/momoNotice/envelope.ts';
import {
  eventSource,
  eventsForNotes,
  MAILS_PER_CALL,
  mailSource,
  mailsForNotes,
  notesPrompt,
  parseNoteOps,
  readSummary,
} from '../../shared/momoCore/noteMail.ts';

/**
 * @param {object} o
 * @param {import('../../shared/momoNotice/types.d.ts').MailMessage[]} o.mails the mails the pass read
 * @param {import('../../shared/momoNotice/types.d.ts').CalendarEvent[]} [o.events] the calendar events the pass read
 * @param {{ ops: (raw: unknown[], ctx: any) => Promise<any>, tree: () => any } | null | undefined} o.notes the home's notes service
 * @param {{ complete: (prompt: string, signal?: AbortSignal) => Promise<string> }} o.model the pass's reading model (budget counted)
 * @param {{ name: string, email: string }} o.person
 * @param {() => number} o.now
 * @param {() => string} o.randomId
 * @param {(m: string) => void} [o.report]
 * @returns {Promise<{ read: number, events: number, updated: number, rejected: number, failed: number, summary: string } | null>} null when there was nothing to read
 */
export async function notesFromMail({ mails, events = [], notes, model, person, now, randomId, report = () => undefined }) {
  /** @type {({ kind: 'mail', mail: any } | { kind: 'event', event: any })[]} */
  const todo = [
    ...mailsForNotes(mails).map((mail) => ({ kind: /** @type {const} */ ('mail'), mail })),
    ...eventsForNotes(events).map((event) => ({ kind: /** @type {const} */ ('event'), event })),
  ];
  if (!notes || !todo.length) return null;
  let read = 0;
  let readEvents = 0;
  let failed = 0;
  let rejected = 0;
  /** @type {Set<string>} the notes a change landed in */
  const touched = new Set();
  for (let i = 0; i < todo.length; i += MAILS_PER_CALL) {
    const batch = todo.slice(i, i + MAILS_PER_CALL);
    const batchMails = batch.flatMap((b) => (b.kind === 'mail' ? [b.mail] : []));
    const batchEvents = batch.flatMap((b) => (b.kind === 'event' ? [b.event] : []));
    /** @type {unknown[]} */
    let raw;
    try {
      raw = parseNoteOps(await model.complete(notesPrompt(batchMails, notes.tree(), person, new Date(now()), randomId, batchEvents)));
    } catch (error) {
      // a spent budget or a bad answer: these are not noted this time; the next batch still is
      failed += batch.length;
      report(`MoMo could not take notes from ${batch.length} mail(s) or event(s): ${/** @type {Error} */ (error).message}`);
      continue;
    }
    read += batchMails.length;
    readEvents += batchEvents.length;
    if (!raw.length) continue;
    const sources = [...batchMails.map(mailSource), ...batchEvents.map(eventSource)];
    const r = await notes.ops(raw, { sources, trigger: 'change', background: true });
    if (!r) continue;
    rejected += r.rejected.length;
    for (const a of r.applied) touched.add(a.noteId);
  }
  return { read, events: readEvents, updated: touched.size, rejected, failed, summary: readSummary(read, touched.size, readEvents) };
}

/**
 * The notes pass after a notice pass, over what it read (mails, which have a thread, and events, which do not): the home's notes service and the
 * pass's reading model; a failure is reported and gives null.
 * @param {{ home: { service: (id: string) => any }, read: any[], model: any, email: string, now: () => number, report: (m: string) => void }} o
 */
export const notesAfterPass = ({ home, read, model, email, now, report }) =>
  notesFromMail({
    mails: read.filter((x) => 'threadId' in x),
    events: read.filter((x) => !('threadId' in x)),
    notes: home.service('notes'),
    model,
    person: { name: email.split('@')[0], email },
    now,
    randomId: randomMarkerId,
    report,
  }).catch((/** @type {Error} */ error) => (report(`MoMo's notes from mail failed: ${error.message}`), null));
