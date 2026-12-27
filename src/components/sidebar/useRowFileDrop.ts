// Files and folders dragged from the Finder onto a chat's row: the row shows whether it takes them, and hands them to the chat's message box.
import { useState, type DragEvent } from 'react';
import { handFiles } from '../../lib/handedFiles';
import { native } from '../../lib/native';
import { useSessionField } from '../../store/session/useSession';
import { boxState, takesFiles } from '../../session/takesFiles';

/** `chatId` null: a row that never takes files. `open` shows the chat, whose box then holds them. */
export function useRowFileDrop(chatId: string | null, open?: () => void) {
  const [over, setOver] = useState<'' | 'drag-files' | 'drag-refused'>('');
  const box = useSessionField(chatId, boxState);
  const takes = () => chatId !== null && takesFiles(chatId, box);
  const dragged = (e: DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return false;
    e.preventDefault();
    e.stopPropagation();
    return true;
  };
  return {
    over,
    onDragOver: (e: DragEvent) => {
      if (!dragged(e)) return;
      const yes = takes();
      // 'none' shows the system's refusal and no drop follows
      e.dataTransfer.dropEffect = yes ? 'copy' : 'none';
      setOver(yes ? 'drag-files' : 'drag-refused');
    },
    onDragLeave: (e: DragEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver('');
    },
    onDrop: (e: DragEvent) => {
      if (!dragged(e)) return;
      setOver('');
      if (!takes()) return;
      // as the box's own drop reads them (composer/Composer.tsx)
      handFiles(chatId!, [...e.dataTransfer.files].map((f) => native.fs.pathForFile(f)).filter(Boolean));
      open!();
    },
  };
}
