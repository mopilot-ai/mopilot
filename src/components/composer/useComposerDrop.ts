// What the message box takes by drag and drop: files from the Finder become attachments, a file tree's row becomes the @ mention typing makes.
import { useState, type DragEvent, type RefObject } from 'react';
import { native } from '../../lib/native';
import { useStore } from '../../store/core';
import { currentCwdForNewChat } from '../../store/projects';
import { useChatMachine } from '../../lib/chatMachine';
import { mentionToken } from '../../lib/composerSkills';
import { relPath } from '../../lib/paths';
import { readTreeDrag, type TreeDrag } from '../../lib/treeDrag';
import type { ComposerInputElement } from './ComposerInput';

/** Writes the mention at the caret, else at the end, apart from the words around it. */
function insertMention(input: ComposerInputElement, path: string, isDir: boolean) {
  const at = input.caret ?? input.value.length;
  const before = input.value.slice(0, at);
  input.focus();
  input.replaceRange(at, at, `${before && !/\s$/.test(before) ? ' ' : ''}${mentionToken(path, isDir)} `);
}

export function useComposerDrop({
  threadId,
  busy,
  input,
  addFiles,
}: {
  threadId: string | null;
  busy: boolean;
  input: RefObject<ComposerInputElement | null>;
  addFiles: (paths: string[]) => unknown;
}) {
  const [dragOver, setDragOver] = useState(false);
  // the folder the @ list searches, so a dropped path reads as a typed one does
  const cwd = useStore((s) => (threadId ? s.threads[threadId]?.cwd : null) || currentCwdForNewChat());
  const { machine, pending } = useChatMachine(threadId);
  /** A path of another machine than the chat's would name nothing there: nothing happens. */
  const mention = (drag: TreeDrag) => {
    if (busy || pending || drag.machine !== (machine?.id ?? null)) return;
    insertMention(input.current!, relPath(drag.path, cwd), drag.isDir);
  };
  return {
    dragOver,
    drop: {
      onDragOver: (e: DragEvent) => {
        e.preventDefault();
        setDragOver(true);
      },
      onDragLeave: () => setDragOver(false),
      onDrop: (e: DragEvent) => {
        e.preventDefault();
        setDragOver(false);
        const drag = readTreeDrag(e.dataTransfer);
        if (drag) return mention(drag);
        const paths = [...e.dataTransfer.files].map((f) => native.fs.pathForFile(f)).filter(Boolean);
        // cannot reject: a preview that can't be read is left out, not the file
        void addFiles(paths);
      },
    },
  };
}
