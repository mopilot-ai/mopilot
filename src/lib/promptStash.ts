// The stash of parked prompts: a draft with its images, files and chips set aside, shared by every chat, kept on this
// device so a quit or reload brings it back, and never dropped to make room (a full stash refuses the next one).

import { useSyncExternalStore } from 'react';
import { noteIgnored } from './ignored';
import { native } from './native';
import { savedForm } from '../store/draftSave';
import type { Attachment } from '../store/types';

/**
 * One parked prompt: the text, the attachments it carried (an inline image preview is rebuilt on restore), when it was
 * parked, the computer its files are on (`machine`: a machine's id, '' this Mac) and whether it was a goal. A pasted
 * picture is a copy main keeps for the entry (platform/stashFiles.cjs), so it outlives the temp folder's prune.
 */
export interface StashedPrompt {
  id: string;
  text: string;
  attachments: Attachment[];
  createdAt: number;
  machine: string;
  goal?: boolean;
}

const KEY = 'mopilot.promptStash.v1';
/** The most prompts kept; one more is refused, so nothing already parked is ever dropped. */
export const STASH_MAX = 100;
/** The most characters one stash holds in all (local storage's room is a few megabytes). */
export const STASH_MAX_CHARS = 2_000_000;

export type StashResult = { ok: true; id: string } | { ok: false; why: string };

let entries: StashedPrompt[] | null = null;
const listeners = new Set<() => void>();

const notify = () => {
  for (const listener of [...listeners]) listener();
};

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch (error) {
    noteIgnored('reach local storage for the prompt stash', error);
    return null;
  }
}

/** The saved stash, newest first; unreadable or malformed entries read as none. */
function readSaved(): StashedPrompt[] {
  try {
    const parsed: unknown = JSON.parse(storage()?.getItem(KEY) ?? '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((e: Partial<StashedPrompt> | null) =>
      typeof e?.id === 'string' && typeof e.text === 'string' && Array.isArray(e.attachments) && typeof e.createdAt === 'number'
        ? [
            {
              id: e.id,
              text: e.text,
              attachments: e.attachments,
              createdAt: e.createdAt,
              machine: typeof e.machine === 'string' ? e.machine : '',
              ...(e.goal ? { goal: true } : {}),
            },
          ]
        : [],
    );
  } catch (error) {
    noteIgnored('read the saved prompt stash', error);
    return [];
  }
}

const all = () => (entries ??= readSaved());

/** Writes `next` to this device; false when it can't be kept (storage refuses it), leaving the stash as it was. */
function save(next: StashedPrompt[]): boolean {
  const store = storage();
  if (!store) return false;
  try {
    store.setItem(KEY, JSON.stringify(next));
  } catch (error) {
    noteIgnored('save the prompt stash', error);
    return false;
  }
  entries = next;
  notify();
  return true;
}

/** The stash as another window changed it. */
if (typeof window !== 'undefined')
  window.addEventListener('storage', (event) => {
    if (event.key !== KEY) return;
    entries = null;
    notify();
  });

/** The stash, newest first, live. */
export function useStash(): StashedPrompt[] {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    all,
    all,
  );
}

/** What parking a prompt would take: its attachments' size is theirs on disk, so only text and references count. */
const sizeOf = (e: StashedPrompt) => JSON.stringify(e).length;

/** What a draft needs to be parked: its text and attachments, whether it is a goal, and the computer its files are on. */
export interface StashDraft {
  text: string;
  attachments: Attachment[];
  machine: string;
  goal?: boolean;
}

/**
 * Parks the prompt, newest first. Refused (with why) when there is nothing in it, it holds an audio message (that
 * belongs to the audio store), the stash is full, its files can't be kept or this device can't keep it; the caller
 * clears its composer only on `ok`. The stash owns the files it holds: pictures in the temp folder are copied first.
 */
export async function stashPrompt(draft: StashDraft, now = Date.now()): Promise<StashResult> {
  if (!draft.text.trim() && !draft.attachments.length) return { ok: false, why: 'Nothing to stash.' };
  if (draft.attachments.some((a) => a.kind === 'audio')) return { ok: false, why: "An audio message can't be stashed." };
  if (all().length >= STASH_MAX) return { ok: false, why: `The stash is full (${STASH_MAX}). Delete one first.` };
  const id = `${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  let held = draft.attachments;
  if (held.length)
    try {
      held = await native.fs.stashKeep(id, held);
    } catch (error) {
      noteIgnored("keep a stashed prompt's files", error);
      return { ok: false, why: "Couldn't keep this prompt's files." };
    }
  // the stash may have changed while the files were copied (another window): look again
  const current = all();
  const { goal, machine } = draft;
  const entry: StashedPrompt = {
    id,
    createdAt: now,
    machine,
    ...(goal ? { goal } : {}),
    ...savedForm({ text: draft.text, attachments: held }),
  };
  const why =
    current.length >= STASH_MAX
      ? `The stash is full (${STASH_MAX}). Delete one first.`
      : current.reduce((n, e) => n + sizeOf(e), sizeOf(entry)) > STASH_MAX_CHARS
        ? 'This is too large to stash.'
        : !save([entry, ...current])
          ? "Couldn't save the stash on this device."
          : null;
  if (!why) return { ok: true, id };
  if (held.length) dropFiles(id);
  return { ok: false, why };
}

/** The entry's files go; failing to remove them never fails the stash. */
function dropFiles(id: string) {
  native.fs.stashDrop(id).catch((error: unknown) => noteIgnored("remove a stashed prompt's files", error));
}

/** Removes a parked prompt and its files; false when it was already gone (another window restored or deleted it). */
export function deleteStashed(id: string): boolean {
  const current = all();
  const entry = current.find((e) => e.id === id);
  if (!entry || !save(current.filter((e) => e.id !== id))) return false;
  if (entry.attachments.length) dropFiles(id);
  return true;
}

let swept = false;
/**
 * Once per window start: files of entries that are gone (a delete that did not finish, an entry that failed to save) are
 * removed. Main leaves a folder made in the last minutes alone, so another window's stash in progress is safe.
 */
export function sweepStashFiles() {
  if (swept) return;
  swept = true;
  native.fs.stashSweep(all().map((e) => e.id)).catch((error: unknown) => noteIgnored('sweep the stashed prompts’ files', error));
}

/** Forgets what was read, so the next read starts from the device (tests). */
export function resetStash() {
  entries = null;
  swept = false;
}
