// Admit local files or remote images into their originating composer, revalidating destination ownership after every asynchronous read.
import { useCallback, useRef } from 'react';
import { remoteAttachmentKind } from '../../../shared/host/attachmentKinds.mjs';
import { useAttachmentTarget } from '../../session/useAttachmentTarget';
import type { ClipboardEvent, Dispatch, MutableRefObject, RefObject, SetStateAction } from 'react';
import { native } from '../../lib/native';
import { basename } from '../../lib/paths';
import { get as getState, setDraft, toast } from '../../store/core';
import type { Attachment } from '../../store/types';
import { noteIgnored } from '../../lib/ignored';
import { pasteDisposition, pastedTextName, utf8Bytes } from '../../../shared/pastedText.mjs';
import { stripHiddenCharacters, hiddenCharactersNotice } from '../../../shared/hiddenCharacters.mjs';
import { useHandedFiles } from '../../lib/handedFiles';
import { insertComposerText } from './composerReferenceChips';
import { detectSecret } from '../../../shared/secretShape.mjs';
import { addChip } from '../../store/secretChips';

const IMAGE_FILE = /\.(png|jpe?g|gif|webp|bmp|heic)$/i;
/** A preview is cosmetic: one that can't be read leaves the attachment without it. */
const previewFailed = (error: unknown) => (noteIgnored("read an attached image's preview", error), null);

export function useComposerAttachments(o: {
  draftKey: string;
  currentDraftKey: MutableRefObject<string>;
  taRef: RefObject<unknown>;
  setAttachments: Dispatch<SetStateAction<Attachment[]>>;
  attachments: Attachment[];
  threadId: string | null;
}) {
  const { draftKey, currentDraftKey, taRef, setAttachments, threadId } = o;
  const currentAttachments = useRef(o.attachments);
  currentAttachments.current = o.attachments;
  const { why, read } = useAttachmentTarget(threadId);
  /** Whether the chat takes this kind now, without a word about it. */
  const takes = useCallback(
    (kind: string) => {
      const now = read();
      return kind === 'selection' || !((now.pending && kind !== 'image') || (now.blocked && !remoteAttachmentKind(kind)));
    },
    [read],
  );
  const allowed = useCallback(
    (key?: string, kind: string = 'file') => {
      const now = read();
      if (key !== undefined && now.key !== key) {
        toast('The chat destination changed. Add the attachment again.');
        return false;
      }
      // Selected text needs no file lookup, even while the machine that owns this draft is being read.
      if (kind === 'selection') return true;
      if ((now.pending && kind !== 'image') || (now.blocked && !remoteAttachmentKind(kind))) {
        toast(why ?? 'Only images, files, folders and selected text can be attached to a machine chat.');
        return false;
      }
      return true;
    },
    [read, why],
  );
  const setIncoming = useCallback(
    (value: SetStateAction<Attachment[]>) => {
      const before = currentAttachments.current;
      const next = typeof value === 'function' ? value(before) : value;
      if (!next.filter((a) => !before.includes(a)).every((a) => allowed(undefined, a.kind))) return false;
      currentAttachments.current = next;
      setAttachments(next);
      return true;
    },
    [allowed, setAttachments],
  );
  const appendAttachments = (next: Attachment[], key: string) => {
    if (!next.every((a) => allowed(key, a.kind))) return;
    placeAttachments(next);
  };
  /** Put attachments in this hook's draft: the box showing it, else its saved draft. */
  const placeAttachments = (next: Attachment[]) => {
    if (currentDraftKey.current === draftKey && taRef.current) {
      const combined = [...currentAttachments.current, ...next];
      currentAttachments.current = combined;
      setAttachments(combined);
      return;
    }
    const saved = getState().drafts[draftKey] ?? { text: '', attachments: [] };
    setDraft(draftKey, { ...saved, attachments: [...saved.attachments, ...next] });
  };

  const addFiles = async (paths: string[]) => {
    if (!paths.every((p) => allowed(undefined, IMAGE_FILE.test(p) ? 'image' : 'file'))) return;
    const key = read().key;
    const next: Attachment[] = [];
    for (const p of paths) {
      if (!allowed(key, IMAGE_FILE.test(p) ? 'image' : 'file')) return;
      const isImage = IMAGE_FILE.test(p);
      next.push({
        kind: isImage ? 'image' : 'file',
        path: p,
        name: basename(p),
        // the preview is cosmetic: an image it can't read is attached all the same
        previewUrl: isImage ? ((await native.fs.readImageDataUrl(p).catch(previewFailed)) ?? undefined) : undefined,
      });
    }
    appendAttachments(next, key);
  };

  // files dropped on this chat's sidebar row come in as a drop on the box does
  useHandedFiles(threadId, !read().pending, addFiles);

  const pickFiles = async () => {
    const key = read().key;
    const paths = await native.dialog.openFiles();
    if (allowed(key, 'image')) await addFiles(paths);
  };

  const addSketch = async (dataUrl: string) => {
    const key = read().key;
    const path = await native.fs.saveTempImage(dataUrl);
    if (!allowed(key, 'image')) return false;
    if (path) appendAttachments([{ kind: 'image', name: basename(path), path, previewUrl: dataUrl }], key);
    return true;
  };

  /** Whether the composer this hook serves is still the one showing the draft a paste was made in. */
  const stillHere = () => currentDraftKey.current === draftKey && !!taRef.current;
  /** Words go into the draft they were pasted in: its box when it is showing, else its saved draft (after what is there). */
  const insertInDraft = (text: string) => {
    if (stillHere()) {
      const box = taRef.current as HTMLElement;
      box.focus();
      return insertComposerText(box, text);
    }
    const saved = getState().drafts[draftKey] ?? { text: '', attachments: [] };
    setDraft(draftKey, { ...saved, text: saved.text + text });
  };

  /** A large paste becomes a file chip; the decision is synchronous so the caller sees a prevented event. */
  const pasteLargeText = (e: ClipboardEvent) => {
    const raw = e.clipboardData.getData('text/plain');
    // a small paste, or one a chat that takes no files gets, is inline: the box's own paste handles it
    if (pasteDisposition(raw) === 'inline' || !takes('file')) return;
    const { text, removed } = stripHiddenCharacters(raw);
    e.preventDefault();
    if (removed) toast(hiddenCharactersNotice(removed));
    const disposition = pasteDisposition(text);
    if (disposition === 'inline') return insertInDraft(text); // removing hidden characters brought it under the limit
    if (disposition === 'too-big') {
      toast('Too big to attach. Save it as a file and attach that.', 'error');
      return;
    }
    void native.fs
      .savePastedText(text)
      .catch((error: unknown) => (noteIgnored('save a pasted text file', error), null))
      .then((path) => {
        // nothing is lost: the file could not be written, or the chat no longer takes files, so the text goes in the box
        if (!path || !takes('file')) return insertInDraft(text);
        // the draft it was pasted in, even when the person has gone to another chat since
        const names = (stillHere() ? currentAttachments.current : (getState().drafts[draftKey]?.attachments ?? [])).map((a) => a.name);
        placeAttachments([{ kind: 'file', path, name: pastedTextName(names), bytes: utf8Bytes(text) }]);
      });
  };
  /** `readsFiles`: the chat's agent can read a file, so a key may be kept in one (a MoMo chat's cannot). */
  const onPaste = async (e: ClipboardEvent, readsFiles: boolean) => {
    const files = [...e.clipboardData.files];
    if (!files.length) {
      // a pasted key stays out of the draft, as a chip; on another machine there is no file to give it, so it stays text
      const target = read();
      const found = readsFiles && !target.blocked && !target.pending && detectSecret(e.clipboardData.getData('text/plain'));
      if (!found) return pasteLargeText(e);
      e.preventDefault();
      return addChip(draftKey, found.name, found.value);
    }
    e.preventDefault();
    if (!files.every((f) => allowed(undefined, f.type.startsWith('image/') ? 'image' : 'file'))) return;
    const key = read().key;
    for (const f of files) {
      if (!allowed(key, f.type.startsWith('image/') ? 'image' : 'file')) return;
      const p = native.fs.pathForFile(f);
      if (p) {
        await addFiles([p]);
        if (!allowed(key, f.type.startsWith('image/') ? 'image' : 'file')) return;
      } else if (f.type.startsWith('image/')) {
        const dataUrl = await new Promise<string | null>((res) => {
          const r = new FileReader();
          r.onload = () => res(r.result as string);
          r.onerror = () => res(null);
          r.readAsDataURL(f);
        });
        if (!allowed(key, 'image')) return;
        if (!dataUrl) {
          toast("Couldn't read the pasted image", 'error');
          return;
        }
        const saved = await native.fs.saveTempImage(dataUrl);
        if (!allowed(key, 'image')) return;
        if (!saved) toast("Couldn't attach the pasted image", 'error');
        // a type the models can't look at (SVG, ICO) goes as a file
        else if (!IMAGE_FILE.test(saved)) await addFiles([saved]);
        else appendAttachments([{ kind: 'image', path: saved, name: 'Pasted image', previewUrl: dataUrl }], key);
      }
    }
  };
  return {
    addFiles,
    pickFiles,
    addSketch,
    onPaste,
    setIncoming,
    admit: (a: Attachment) => allowed(undefined, a.kind),
    attachmentOff: why,
    /** Whether a file can be attached to this chat now (a too long plain paste may say so). */
    canAttachText: () => takes('file'),
  };
}
