// ↑/↓ through the chat's earlier prompts in the composer, with the pictures and files they carried, and the "History n/N" position shown while one is recalled.

import { useEffect, useRef, useState } from 'react';
import type { Dispatch, KeyboardEvent, MutableRefObject, SetStateAction } from 'react';
import { useStore, toast } from '../../store/core';
import { promptHistory, RECENT } from '../../lib/promptHistory';
import type { HistoryPrompt } from '../../lib/promptHistory';
import { recoverPictures } from '../../store/failedTurnRetry';
import { sentImage } from '../../lib/sentImages';
import { native } from '../../lib/native';
import { ignoring } from '../../lib/ignored';
import type { Attachment } from '../../store/types';

interface Browse {
  chatId: string | null;
  list: HistoryPrompt[];
  idx: number;
  step: number;
}

/** A recalled prompt's attachments (a history holds no previews), drawn from what this window still has; the rest come with `complete`. */
const shownAttachments = (prompt: HistoryPrompt): Attachment[] =>
  prompt.attachments.map((a) => (a.kind === 'image' && sentImage(a.path) ? { ...a, previewUrl: sentImage(a.path) } : a));

/** Attachments the current destination allows, checking each kind once so a blocked target toasts once per step. */
function admitAll(list: Attachment[], admit: (a: Attachment) => boolean): Attachment[] {
  const allowed = new Map<Attachment['kind'], boolean>();
  return list.filter((a) => {
    let ok = allowed.get(a.kind);
    if (ok === undefined) {
      ok = admit(a);
      allowed.set(a.kind, ok);
    }
    return ok;
  });
}

/**
 * A recalled prompt's attachments made whole: the previews of its picture files, read again, and the pictures the
 * transcript keeps without a file (Claude Code's data URL, a machine's reference) saved as files the composer sends;
 * `failed` says why its pictures could not be had. Nothing is saved or fetched once the step is no longer `current`.
 */
async function complete(
  chatId: string,
  shown: Attachment[],
  pictures: string[],
  admit: (a: Attachment) => boolean,
  current: () => boolean,
): Promise<{ attachments: Attachment[]; failed?: string }> {
  const files = await Promise.all(shown.map(withPreview));
  if (!pictures.length || !current()) return { attachments: files };
  const back = await recoverPictures(chatId, pictures, current);
  if (!current()) return { attachments: files };
  if ('failed' in back) return { attachments: files, failed: back.failed };
  // a data URL is its own preview; a machine's picture is read from the file it was saved to
  const saved = back.files.map((a, i) => (pictures[i].startsWith('data:') ? { ...a, previewUrl: pictures[i] } : a));
  const hydrated = await Promise.all(saved.map(withPreview));
  if (!current()) return { attachments: files };
  return { attachments: [...files, ...admitAll(hydrated, admit)] };
}

/** A picture file with its preview read, when it has none yet. */
async function withPreview(a: Attachment): Promise<Attachment> {
  if (a.kind !== 'image' || a.previewUrl) return a;
  const previewUrl = await native.fs.readImageDataUrl(a.path).catch(ignoring('read a recalled picture for its preview'));
  return previewUrl ? { ...a, previewUrl } : a;
}

/**
 * ↑ in an empty box (no text, nothing attached) recalls the last prompt, with its pictures and files as Claude Code's
 * history brings them back, and keeps stepping back while the recalled prompt is untouched; ↓ steps forward and past the
 * newest empties the box. Editing the recalled text or its attachments, sending it, or another chat ends the browse.
 */
export function useComposerHistory(
  chatId: string | null,
  setText: (value: string) => void,
  setAttachments: Dispatch<SetStateAction<Attachment[]>>,
  admit: (a: Attachment) => boolean,
  step: MutableRefObject<number>,
) {
  const [browse, setBrowse] = useState<Browse | null>(null);
  const nowChat = useRef(chatId);
  nowChat.current = chatId;

  useEffect(() => {
    nowChat.current = chatId;
    return () => {
      step.current++;
      setBrowse(null);
    };
  }, [chatId, step]);

  const active = browse && browse.chatId === chatId && browse.step === step.current ? browse : null;

  const go = (b: Omit<Browse, 'step'>, idx: number) => {
    const n = ++step.current;
    if (idx >= b.list.length) {
      setBrowse(null);
      setText('');
      setAttachments([]);
      return;
    }
    setBrowse({ ...b, idx, step: n });
    const prompt = b.list[idx];
    setText(prompt.text);
    const shown = admitAll(shownAttachments(prompt), admit);
    setAttachments(shown);
    if (!prompt.pictures.length && shown.every((a) => a.kind !== 'image' || a.previewUrl)) return;
    const current = () => step.current === n && nowChat.current === chatId;
    // only a chat's own transcript keeps pictures without a file, so the new-chat history has none to read back
    void complete(chatId ?? RECENT, shown, prompt.pictures, admit, current)
      .then(({ attachments: full, failed }) => {
        if (!current()) return;
        if (failed) toast(`Couldn't bring back this prompt's pictures: ${failed}.`, 'error');
        setAttachments(full);
      })
      .catch(ignoring("bring back a recalled prompt's pictures"));
  };

  /** Handles an arrow key for the history; false when the key is the caret's. */
  const onKey = (e: KeyboardEvent, empty: boolean): boolean => {
    if (e.shiftKey || e.altKey || e.metaKey || e.ctrlKey) return false;
    if (e.key === 'ArrowUp' && (active || empty)) {
      const b = active ?? {
        chatId,
        list: promptHistory(chatId, chatId ? useStore.getState().runtime[chatId]?.turns : undefined),
        idx: Number.POSITIVE_INFINITY,
      };
      const idx = Math.min(b.idx, b.list.length) - 1;
      if (idx < 0) return false;
      e.preventDefault();
      go(b, idx);
      return true;
    }
    if (e.key === 'ArrowDown' && active) {
      e.preventDefault();
      go(active, active.idx + 1);
      return true;
    }
    return false;
  };

  return { onKey, position: active ? { n: active.idx + 1, total: active.list.length } : null };
}
