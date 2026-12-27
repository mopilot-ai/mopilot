// The composer's side of the prompt stash (src/lib/promptStash.ts): the stash key parks the draft and clears the box, and a stashed prompt is restored into it, never over what is typed and never into another chat.
import { useEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import { deleteStashed, stashPrompt, sweepStashFiles, type StashedPrompt } from '../../lib/promptStash';
import { useComposerLocation } from '../../session/useComposerLocation';
import { native } from '../../lib/native';
import { noteIgnored } from '../../lib/ignored';
import { basename } from '../../lib/paths';
import { setDraft, toast } from '../../store/core';
import type { Attachment } from '../../store/types';
import { useComposerCommand } from './useComposerCommand';
import type { ComposerInputElement } from './ComposerInput';

interface Box {
  threadId: string | null;
  text: string;
  attachments: Attachment[];
  goalMode: boolean;
  /** why this chat can't run a goal, or null; a stashed goal then comes back as a plain prompt */
  goalOffWhy: string | null;
  draftKey: string;
  anchor: RefObject<HTMLElement | null>;
  input: RefObject<ComposerInputElement | null>;
  setText: Dispatch<SetStateAction<string>>;
  setAttachments: Dispatch<SetStateAction<Attachment[]>>;
  setGoalMode: Dispatch<SetStateAction<boolean>>;
}

/** The chips that stand for a file on one computer: a picture, a file, a skill. */
const isFile = (a: Attachment) => a.kind === 'image' || a.kind === 'file' || a.kind === 'skill';
/** The attachments as a list of where they are, to tell whether the box still holds what was parked. */
const sig = (xs: Attachment[]) => xs.map((a) => a.path).join('\0');
const nameOf = (a: Attachment) => a.displayName || a.name || basename(a.path);

/** The stashed attachments with their image previews rebuilt; an image whose file is gone is left out, and counted. */
async function withPreviews(attachments: Attachment[]): Promise<{ attachments: Attachment[]; gone: number }> {
  let gone = 0;
  const out = await Promise.all(
    attachments.map(async (a) => {
      if (a.kind !== 'image' || a.previewUrl) return a;
      const url = await native.fs.readImageDataUrl(a.path).catch((error: unknown) => {
        noteIgnored("rebuild a stashed image's preview", error);
        return null;
      });
      if (!url) gone++;
      return url ? { ...a, previewUrl: url } : null;
    }),
  );
  return { attachments: out.filter((a): a is Attachment => !!a), gone };
}

/**
 * `stash` parks what is in the box (and leaves the box untouched when the stash can't keep it); `restore` puts a parked
 * prompt in, after what is typed there (the text on a new line, its attachments after the box's, a skill's place in the
 * text moved with it), then takes it off the stash. A restore goes into the chat it was asked for or not at all: when
 * the chat changed or the composer closed meanwhile the prompt stays parked. `open` is true while the list shows.
 */
export function useComposerStash(box: Box) {
  const [open, setOpen] = useState(false);
  const live = useRef(box);
  live.current = box;
  const mounted = useRef(false);
  const busy = useRef(false);
  useEffect(() => {
    mounted.current = true;
    sweepStashFiles();
    return () => {
      mounted.current = false;
    };
  }, []);
  /** The computer this composer's files are on: a machine's id, '' this Mac, null while that is not known yet. */
  const place = useComposerLocation(box.threadId);
  const location = useRef(place);
  location.current = place;
  const where = () => (location.current.pending ? null : (location.current.machineId ?? ''));

  const stash = async () => {
    if (busy.current) return;
    const { text, attachments, draftKey, goalMode } = box;
    if (!text.trim() && !attachments.length) return setOpen(true);
    const machine = where();
    if (machine === null && attachments.some(isFile)) return toast('Checking where this chat runs.', 'error');
    busy.current = true;
    try {
      const result = await stashPrompt({ text, attachments, machine: machine ?? '', goal: goalMode });
      if (!result.ok) return toast(result.why, 'error');
      const now = live.current;
      // typed into, or another chat, while its files were kept: the box stays as it is, and what was parked is let go
      if (!mounted.current || now.draftKey !== draftKey || now.text !== text || sig(now.attachments) !== sig(attachments)) {
        deleteStashed(result.id);
        return toast('The prompt changed. Try again.', 'error');
      }
      box.setText('');
      box.setAttachments([]);
      box.setGoalMode(false);
      setDraft(draftKey, { text: '', attachments: [] });
      toast('Prompt stashed');
    } finally {
      busy.current = false;
    }
  };
  useComposerCommand('stash-prompt', box.anchor, () => void stash());
  useComposerCommand('open-stash', box.anchor, () => setOpen(true));

  const restore = async (entry: StashedPrompt) => {
    const draftKey = live.current.draftKey;
    const files = entry.attachments.filter(isFile);
    const machine = where();
    if (machine === null && files.length) return toast('Checking where this chat runs.', 'error');
    // files of another computer mean something else here: their chips are left out, by name
    const foreign = files.length > 0 && machine !== entry.machine;
    const left = foreign ? files : [];
    if (left.length) toast(`Left out, they are on another computer: ${left.map(nameOf).join(', ')}`);
    const { attachments, gone } = await withPreviews(entry.attachments.filter((a) => !left.includes(a)));
    if (gone)
      toast(
        gone === 1
          ? 'An image in this prompt is gone, so it was left out.'
          : `${gone} images in this prompt are gone, so they were left out.`,
      );
    let kept: Attachment[];
    try {
      kept = attachments.length ? await native.fs.stashRelease(entry.id, attachments) : attachments;
    } catch (error) {
      noteIgnored("copy a stashed prompt's files back", error);
      return toast("Couldn't restore this prompt's files. It stays in the stash.", 'error');
    }
    // the box now: the preview and the copy took time, and the composer may be another chat's, or gone
    const now = live.current;
    if (!mounted.current || !now.input.current) return;
    if (now.draftKey !== draftKey) return toast('The chat changed. The prompt stays in the stash.');
    const before = now.input.current.value;
    const shift = before ? before.length + (before.endsWith('\n') ? 0 : 1) : 0;
    if (entry.goal && !before && !now.attachments.length) {
      if (now.goalOffWhy) toast(now.goalOffWhy, 'error');
      else now.setGoalMode(true);
    }
    now.setText((current) => (current ? `${current}${current.endsWith('\n') ? '' : '\n'}` : '') + entry.text);
    now.setAttachments((current) => [
      ...current,
      ...kept.map((a) => (a.kind === 'skill' && a.textOffset !== undefined ? { ...a, textOffset: a.textOffset + shift } : a)),
    ]);
    deleteStashed(entry.id);
    now.input.current.focus();
  };
  return { open, setOpen, stash, restore };
}
