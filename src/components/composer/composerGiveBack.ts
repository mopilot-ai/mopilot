// What the composer does with input that did not go out (a refused send, a failed command): it goes back where it was typed, unless something new was typed there meanwhile.
import type { Dispatch, MutableRefObject, RefObject, SetStateAction } from 'react';
import { get as getState, setDraft } from '../../store/core';
import type { Attachment } from '../../store/types';
import type { ComposerInputElement } from './ComposerInput';

interface Box {
  draftKey: string;
  currentDraftKey: MutableRefObject<string>;
  taRef: RefObject<ComposerInputElement | null>;
  currentDraftOptions: MutableRefObject<{ attachments: Attachment[]; goalMode: boolean }>;
  setText: Dispatch<SetStateAction<string>>;
  setAttachments: Dispatch<SetStateAction<Attachment[]>>;
  setGoalMode: Dispatch<SetStateAction<boolean>>;
}

/**
 * The function that puts input back in this box or in its chat's saved draft. `goal` says whether it was a goal; left
 * out, the box keeps its goal mode.
 */
export const makeGiveBack =
  ({ draftKey, currentDraftKey, taRef, currentDraftOptions, setText, setAttachments, setGoalMode }: Box) =>
  (value: string, atts: Attachment[], goal?: boolean) => {
    const saved = getState().drafts[draftKey];
    if (!saved) return;
    const active = currentDraftKey.current === draftKey && !!taRef.current;
    if (active) {
      if (taRef.current!.value || currentDraftOptions.current.attachments.length) return;
      setText(value);
      setAttachments(atts);
      if (goal !== undefined) setGoalMode(goal);
    } else if (saved.text || saved.attachments.length) return;
    setDraft(draftKey, {
      ...saved,
      text: value,
      attachments: atts,
      goal: goal ?? (active ? currentDraftOptions.current.goalMode : saved.goal),
    });
  };
