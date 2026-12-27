// Sending a shown message again: Retry of the latest failed turn on every harness, and the pictures and files a message gives back to the composer.
import { get, toastFailure } from './core';
import { native } from '../lib/native';
import { sendMessage, giveBackToComposer } from './send';
import { sessionOf } from './session/useSession';
import { turnBusy } from './session/sessionState';
import type { SessionState } from './session/sessionState';
import type { Attachment, ThreadItem, ThreadRuntime } from './types';
import { basename } from '../lib/paths';
import { withoutHandoffImages } from '../../shared/handoffImages.mjs';
import { ignoring } from '../lib/ignored';
import { turnKey } from '../../shared/turnKey.mjs';

/**
 * A turn the app's quit cut off before the agent did anything: it holds only the message, so sending it again repeats nothing. It is the
 * one main was running then (`cutOffTurn`), or has no end on record; a turn its person stopped is neither.
 */
const cutOffUntouched = (
  t: Pick<ThreadRuntime['turns'][number], 'id' | 'status' | 'items' | 'completedAt' | 'durationMs'>,
  cutOffTurn: string | null,
) =>
  t.status === 'interrupted' &&
  (turnKey(t.id) === cutOffTurn || (t.completedAt == null && t.durationMs == null)) &&
  t.items.every((i) => i.type === 'userMessage');

/** Only a failed (or untouched, cut-off) latest turn in an idle chat may be retried; historical and active work are never restarted. */
export function failedTurnForRetry(
  runtime: (Pick<ThreadRuntime, 'activeTurnId' | 'turns'> & { held?: ThreadRuntime['held'] }) | undefined,
  turnId: string,
  cutOffTurn: string | null = null,
) {
  const turn = runtime?.turns.at(-1);
  return !runtime?.activeTurnId && !runtime?.held && turn?.id === turnId && (turn.status === 'failed' || cutOffUntouched(turn, cutOffTurn))
    ? turn
    : null;
}

/** Retained input has its own recovery action; a failed transcript copy must never create a second owner. */
export const retrySessionReady = (session: SessionState) => !turnBusy(session) && session.queue.length === 0;

/** The message a turn started with, as text and attachments the composer sends; null when it has none. `pictures`: pictures this app has no file for any more: a machine's own reference (`host-image:`), or the data URL Claude Code's transcript keeps. */
export function messageOf(items: ThreadItem[]): { text: string; attachments: Attachment[]; pictures?: string[] } | null {
  const user = items.find((i) => i.type === 'userMessage') as { content?: unknown } | undefined;
  if (!Array.isArray(user?.content)) return null;
  const text: string[] = [];
  const attachments: Attachment[] = [];
  const pictures: string[] = [];
  for (const c of withoutHandoffImages(user.content) as { type?: string; text?: string; path?: string; name?: string; url?: string }[]) {
    if (c?.type === 'text' && typeof c.text === 'string') text.push(c.text);
    else if (
      c?.type === 'image' &&
      typeof c.url === 'string' &&
      (c.url.startsWith('host-image:') || c.url.startsWith('data:image/')) &&
      !c.path
    )
      pictures.push(c.url);
    else if (typeof c?.path !== 'string' || !c.path) continue;
    else if (c.type === 'localAudio') attachments.push({ kind: 'audio', path: c.path, name: basename(c.path) });
    // a machine's picture still drawn from the file this app attached is that file (`image` beside its `path`)
    else if (c.type === 'localImage' || c.type === 'image') attachments.push({ kind: 'image', path: c.path, name: basename(c.path) });
    else if (c.type === 'skill') attachments.push({ kind: 'skill', path: c.path, name: c.name ?? basename(c.path) });
    else if (c.type === 'mention') attachments.push({ kind: 'file', path: c.path, name: c.name ?? basename(c.path) });
  }
  const joined = text.join('\n');
  return joined.trim() || attachments.length || pictures.length
    ? { text: joined, attachments, ...(pictures.length ? { pictures } : {}) }
    : null;
}

/**
 * The pictures of a message with no file for them here (Claude Code's data URL, a machine's reference fetched back from
 * it), saved as files this app can send again, in their order; why not when one cannot be had, so the message is
 * never sent without it. Retry and the composer's ↑ history (src/components/composer/useComposerHistory.ts) use it.
 */
export async function recoverPictures(
  chatId: string,
  urls: string[],
  keepGoing: () => boolean = () => true,
): Promise<{ files: Attachment[] } | { failed: string }> {
  const files: Attachment[] = [];
  for (const url of urls) {
    if (!keepGoing()) break;
    // a data URL is the picture itself; a machine's reference is read back from the machine
    let reply: unknown = { picture: url };
    if (!url.startsWith('data:')) {
      try {
        reply = await native.host.picture(chatId, url);
      } catch (error) {
        ignoring('read a picture back from its machine for Retry')(error);
        reply = null;
      }
    }
    if (!keepGoing()) break;
    const picture =
      reply && typeof reply === 'object' && typeof (reply as { picture?: unknown }).picture === 'string'
        ? (reply as { picture: string }).picture
        : '';
    if (!picture) return { failed: 'a picture is not available from its machine right now' };
    let path: string | null = null;
    try {
      path = await native.fs.saveTempImage(picture);
    } catch (error) {
      ignoring('save a picture for Retry')(error);
    }
    if (!path) return { failed: 'a picture could not be saved' };
    files.push({ kind: 'image', path, name: basename(path) });
  }
  return { files };
}

/** A picture file with its preview read, when it has none yet. */
export async function withPreview(a: Attachment): Promise<Attachment> {
  if (a.kind !== 'image' || a.previewUrl) return a;
  const previewUrl = await native.fs.readImageDataUrl(a.path).catch(ignoring("read a message's picture for its preview"));
  return previewUrl ? { ...a, previewUrl } : a;
}

/**
 * The pictures and files a message carried, for the composer that takes the message back to be edited: its own content, and the
 * files it only names in text (`named`); `failed` says why a picture could not be had.
 */
export async function editableFiles(
  chatId: string,
  item: ThreadItem,
  named: { name: string; path: string }[],
): Promise<{ files: Attachment[] } | { failed: string }> {
  const message = messageOf([item]);
  const files = new Map<string, Attachment>(named.map((f) => [f.path, { kind: 'file', path: f.path, name: f.name }]));
  for (const a of message?.attachments ?? []) files.set(a.path, a);
  const back = await recoverPictures(chatId, message?.pictures ?? []);
  if ('failed' in back) return back;
  return { files: await Promise.all([...files.values(), ...back.files].map(withPreview)) };
}

/** Duplicate clicks coalesce per chat while its shared send path takes the original message. */
const retrying = new Set<string>();

/** No interruption or waiting: Retry is only an explicit new send after terminal failure. */
export async function retryFailedTurn(chatId: string, turnId: string): Promise<boolean> {
  const session = sessionOf(chatId);
  const turn = failedTurnForRetry(get().runtime[chatId], turnId, session.cutOffTurn);
  if (!turn || !retrySessionReady(session) || retrying.has(chatId)) return false;
  const message = messageOf(turn.items);
  if (!message) return false;
  retrying.add(chatId);
  let accepted = false;
  let attachments = message.attachments;
  try {
    // pictures the machine holds come back from it: a turn read from the saved history has the machine's references, not the composer's files
    if (message.pictures) {
      const back = await recoverPictures(chatId, message.pictures);
      if ('failed' in back) {
        toastFailure("Couldn't retry")(`${back.failed}. Your message is back in the composer.`);
        return false;
      }
      attachments = [...attachments, ...back.files];
    }
    accepted = (await sendMessage(chatId, message.text, attachments, { human: true, retryAtRevision: session.rev })) !== false;
    return accepted;
  } finally {
    retrying.delete(chatId);
    // This is accepted user input, so a new turn or a different visible chat must not discard it.
    if (!accepted) giveBackToComposer(chatId, message.text, attachments);
  }
}
