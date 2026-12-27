// Reads a picture's pixels and puts its marked copy and the list of notes into a chat's message box.
import { native } from '../../../lib/native';
import { dispatchComposerText } from '../../../lib/composerEvents';
import { exportPng } from '../../../lib/canvasDrawing';
import { markedPicture, noteList, type Note } from '../../../lib/pictureNotes';
import { get, setDraft, toast } from '../../../store/core';
import type { Attachment } from '../../../store/types';

/** A local file's picture can be read back into a canvas only with the app's own token (platform/assetProtocol.cjs). */
export async function readableUrl(src: string) {
  if (!src.startsWith('codex-asset:')) return src;
  return `${src}${src.includes('?') ? '&' : '?'}pixels=${await native.fs.pixelsToken()}`;
}

export async function loadPixels(src: string) {
  const image = new Image();
  image.crossOrigin = 'anonymous';
  image.src = await readableUrl(src);
  await image.decode();
  return image;
}

export interface Marked {
  chatId: string | null;
  src: string;
  name: string;
  notes: Note[];
  /** the video time of a frame */
  at?: number;
  /** true once the person stopped it */
  stopped: () => boolean;
}

/** False when it was stopped or could not be done: the notes stay where they are. Nothing is sent. */
export async function addNotes({ chatId, src, name, notes, at, stopped }: Marked) {
  try {
    const url = markedPicture(await loadPixels(src), notes);
    const path = await native.fs.saveTempImage(url);
    if (!path) throw new Error('not saved');
    if (stopped()) return false;
    const attachment: Attachment = { kind: 'image', name: `Notes · ${name}`, path, previewUrl: url };
    const text = noteList(name, notes, at);
    if (!dispatchComposerText(window, chatId, text, [attachment])) {
      // the composer left the screen meanwhile (an approval took its place): the draft keeps it
      const key = chatId ?? 'home';
      const draft = get().drafts[key];
      const before = draft?.text ? `${draft.text.replace(/\n$/, '')}\n` : '';
      setDraft(key, { ...draft, text: before + text, attachments: [...(draft?.attachments ?? []), attachment] });
    }
    return true;
  } catch {
    if (!stopped()) toast("Couldn't add the notes to the message. Try again.", 'error');
    return false;
  }
}

/** The frame a video shows at `at`, as a PNG read through a second, unseen player: the one on screen is left as it is. */
export async function videoFrame(src: string, at: number) {
  const video = document.createElement('video');
  video.crossOrigin = 'anonymous';
  video.muted = true;
  video.preload = 'auto';
  const url = await readableUrl(src);
  try {
    await new Promise<void>((resolve, reject) => {
      video.onerror = () => reject(new Error('unreadable video'));
      video.onloadeddata = () => {
        video.onseeked = () => resolve();
        video.currentTime = at;
      };
      video.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d')!.drawImage(video, 0, 0);
    return exportPng(canvas);
  } finally {
    video.removeAttribute('src');
    video.load();
  }
}
