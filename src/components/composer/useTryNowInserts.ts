// "Try now" from the Skills and Plugins pages: the skill or plugin mention goes into the new-chat composer, unless this agent takes no attachments.
import { useEffect, type RefObject, type SetStateAction } from 'react';
import { codexAttachBlocked } from '../../harness/entries';
import type { HarnessId } from '../../harness/types';
import { toast } from '../../store/core';
import type { Attachment } from '../../store/types';
import type { ComposerInputElement } from './ComposerInput';

interface Target {
  threadId: string | null;
  harness: HarnessId | null;
  attachmentOff: string | null | undefined;
  setIncoming: (value: SetStateAction<Attachment[]>) => boolean;
  insertSkill: (skill: { name: string; path: string; displayName?: string }) => void;
  input: RefObject<ComposerInputElement | null>;
}

export function useTryNowInserts({ threadId, harness, attachmentOff, setIncoming, insertSkill, input }: Target) {
  useEffect(() => {
    if (threadId) return;
    const h = (e: Event) => {
      const d = (e as CustomEvent).detail;
      if (attachmentOff) return toast(attachmentOff);
      const no = codexAttachBlocked(harness);
      if (no) return toast(no);
      insertSkill({ name: d.name, path: d.path, displayName: d.displayName });
    };
    // "Try now" on a plugin page attaches the plugin mention.
    const m = (e: Event) => {
      const d = (e as CustomEvent).detail;
      if (attachmentOff) return toast(attachmentOff);
      const no = codexAttachBlocked(harness);
      if (no) return toast(no);
      setIncoming((a) => (a.some((x) => x.path === d.path) ? a : [...a, { kind: 'file', name: d.name, path: d.path }]));
      input.current?.focus();
    };
    window.addEventListener('insert-skill', h);
    window.addEventListener('insert-mention', m);
    return () => {
      window.removeEventListener('insert-skill', h);
      window.removeEventListener('insert-mention', m);
    };
  }, [threadId, harness, setIncoming, attachmentOff, insertSkill, input]);
}
