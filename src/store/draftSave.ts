// Saves each composer draft in main, so unsent text and attachments survive a window reload or an app restart.
import { native } from '../lib/native';
import { errorText, noteIgnored } from '../lib/ignored';
import type { Attachment } from './types';

export type Draft = { text: string; attachments: Attachment[]; goal?: boolean };

/** Typing waits this long before it is written; an audio change and a clear are written at once. */
export const DRAFT_SAVE_MS = 400;

const hasAudio = (d: Draft | undefined) => !!d?.attachments.some((a) => a.kind === 'audio');
/** A draft with nothing in it: sending clears the composer, and a restart must not bring the sent message back. */
export const cleared = (d: Draft) => !d.text.trim() && !d.attachments.length && !d.goal;
const NONE: Draft = { text: '', attachments: [] };

/** Quick Chat keeps its drafts for its own run: its new-chat draft must not turn up in a main window after a restart. */
let keepText = true;
export function keepTextDrafts(on: boolean) {
  keepText = on;
}

/** What main keeps: an inline image preview is rebuilt from the image's file on restore, not stored with the draft. */
export function savedForm(d: Draft): Draft {
  return {
    ...d,
    attachments: d.attachments.map((a) => {
      if (!a.previewUrl?.startsWith('data:')) return a;
      const { previewUrl: _inline, ...rest } = a;
      return rest;
    }),
  };
}

type Fail = (error: unknown) => void;
type Waiting = { draft: Draft; timer: ReturnType<typeof setTimeout>; fail: Fail };
const waiting = new Map<string, Waiting>();
/** The failure already shown; a save that succeeds clears it, so a later failure is shown again. */
let shown: string | null = null;

function report(write: Promise<void>, fail: Fail) {
  return write.then(
    () => {
      shown = null;
    },
    (error: unknown) => {
      const text = errorText(error);
      if (text === shown) return;
      shown = text;
      fail(error);
    },
  );
}
const sendText = (key: string, d: Draft, fail: Fail) => (keepText ? report(native.speech.textDraft(key, savedForm(d)), fail) : undefined);

/**
 * Saves `d` as `key`'s draft. A draft holding audio is the audio store's (audio-drafts.json), written at once as
 * before; any other goes to the composer store, after a pause in typing unless it was cleared.
 */
export function saveDraft(key: string, d: Draft, previous: Draft | undefined, fail: Fail) {
  const pending = waiting.get(key);
  if (pending) clearTimeout(pending.timer);
  waiting.delete(key);
  if (hasAudio(d) || hasAudio(previous)) {
    void report(native.speech.draft(key, d), fail);
    // one store holds a key's draft at a time: with audio in it, the composer store's copy is dropped
    void sendText(key, hasAudio(d) ? NONE : d, fail);
    return;
  }
  if (!keepText) return;
  if (cleared(d)) {
    void sendText(key, d, fail);
    return;
  }
  const timer = setTimeout(() => {
    waiting.delete(key);
    void sendText(key, d, fail);
  }, DRAFT_SAVE_MS);
  waiting.set(key, { draft: d, timer, fail });
}

/** Writes every draft still waiting for its pause: the page is going away. */
export function flushDrafts() {
  // a composer still within its own pause in typing, which comes before the one here, hands its draft over first
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('drafts-flushing'));
  const all = [...waiting];
  waiting.clear();
  for (const [key, w] of all) {
    clearTimeout(w.timer);
    void sendText(key, w.draft, w.fail);
  }
}

// beforeunload comes first: on a reload main takes this page's draft access away as the navigation starts, before
// pagehide (electron/platform/speechWindows.cjs); pagehide stays for a page that goes without asking
if (typeof window !== 'undefined') for (const going of ['beforeunload', 'pagehide']) window.addEventListener(going, flushDrafts);

/** `d` with the image at `path` given its rebuilt preview, or without that image when its file can't be read. */
export function withPreview(d: Draft, path: string, previewUrl: string | null): Draft {
  const restored = (a: Attachment) => a.kind === 'image' && a.path === path && !a.previewUrl;
  return {
    ...d,
    attachments: previewUrl
      ? d.attachments.map((a) => (restored(a) ? { ...a, previewUrl } : a))
      : d.attachments.filter((a) => !restored(a)),
  };
}

/**
 * Rebuilds the previews of the images in drafts restored from main. An image whose file can't be read (a pasted
 * image's temp copy is pruned after a day) leaves the draft, and `gone` says so once.
 */
export async function restorePreviews(
  drafts: Record<string, Draft>,
  apply: (key: string, path: string, previewUrl: string | null) => void,
  gone: (count: number) => void,
) {
  let missing = 0;
  const jobs = Object.entries(drafts).flatMap(([key, d]) =>
    d.attachments
      .filter((a) => a.kind === 'image' && !a.previewUrl)
      .map(async (a) => {
        // main answers null for a file it can't read; a failed call is logged and counts the same
        const url = await native.fs.readImageDataUrl(a.path).catch((error: unknown) => {
          noteIgnored("rebuild the preview of a restored draft's image", error);
          return null;
        });
        if (!url) missing++;
        apply(key, a.path, url ?? null);
      }),
  );
  await Promise.all(jobs);
  if (missing) gone(missing);
}

/** The drafts this window takes back at boot: its typed ones (none in Quick Chat) and its audio ones; a failed read is shown. */
export async function readSavedDrafts(quickChat: boolean, show: (text: string) => void): Promise<Record<string, Draft>> {
  const audioRead = native.speech.drafts().catch((error: unknown) => {
    show(`Could not restore audio drafts: ${errorText(error)}`);
    return {};
  });
  // Quick Chat takes back no typed drafts: a main window's would vanish into it (boot stops it keeping any)
  const typedRead = quickChat
    ? {}
    : native.speech.textDrafts().catch((error: unknown) => {
        show(`Could not restore unsent drafts: ${errorText(error)}`);
        return {};
      });
  const [audio, typed] = await Promise.all([audioRead, typedRead]);
  // a key holds one store's draft at a time; audio's wins if both somehow have one
  return { ...typed, ...audio };
}

/** Rebuilds the restored drafts' image previews into the live drafts (`read`/`write`), saying once which images are gone. */
export function restoreImages(
  saved: Record<string, Draft>,
  read: (key: string) => Draft | undefined,
  write: (key: string, d: Draft) => void,
  show: (text: string) => void,
) {
  return restorePreviews(
    saved,
    (key, path, previewUrl) => {
      const d = read(key);
      if (d) write(key, withPreview(d, path, previewUrl));
    },
    (count) =>
      show(
        count === 1
          ? 'An image attached to an unsent draft is gone, so it was removed from the draft'
          : `${count} images attached to unsent drafts are gone, so they were removed from the drafts`,
      ),
  );
}
