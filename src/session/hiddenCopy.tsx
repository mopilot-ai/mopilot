// While private details are hidden, a copy button asks for a second click before it copies text that holds one.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { findPrivate } from '../../shared/privateDetails.mjs';
import { shownNames } from './privateNames';
import { isEnter } from '../lib/focus';
import { useStore } from '../store/core';

export const HIDDEN_COPY_LABEL = 'Copy with hidden details';
/** The live region that says the label aloud (PrivacyMask): a button's own name changing is not announced. */
export const HIDDEN_COPY_STATUS = 'hidden-copy-status';
/** A second activation sooner than this is the same gesture, a double-click or a held key, not an answer. */
export const HIDDEN_COPY_GAP_MS = 600;
function announce(words: string): void {
  const status = document.getElementById(HIDDEN_COPY_STATUS);
  if (status) status.textContent = words;
}
/** A copy button's face: what it shows, or the words asking for the second click. */
export function CopyFace({ asking, children }: { asking: boolean; children: ReactNode }) {
  return asking ? <span className="copy-hidden">{HIDDEN_COPY_LABEL}</span> : children;
}
/** How long the button keeps asking. */
export const HIDDEN_COPY_MS = 4000;

/** `pass(text, key)` says whether to copy now; `armed` is the key of the button that waits for its second click. */
export function useHiddenCopy(): { armed: string | null; pass: (text: string, key?: string) => boolean } {
  const [armed, setArmed] = useState<string | null>(null);
  const waiting = useRef<{ key: string; at: number; timer: ReturnType<typeof setTimeout> } | null>(null);
  useEffect(() => () => clearTimeout(waiting.current?.timer), []);
  // the system's count of the click on its way: 2 or more is the rest of a double-click, however slow that is set
  const clicks = useRef(0);
  // a held Enter repeats its click for as long as it is held: its repeats never answer
  useEffect(() => {
    if (armed === null) return;
    const held = (e: KeyboardEvent) => {
      if (e.repeat && isEnter(e)) e.preventDefault();
    };
    const counted = (e: MouseEvent) => {
      clicks.current = e.detail;
    };
    window.addEventListener('keydown', held, true);
    window.addEventListener('click', counted, true);
    return () => {
      window.removeEventListener('keydown', held, true);
      window.removeEventListener('click', counted, true);
    };
  }, [armed]);
  const pass = (text: string, key = text) => {
    const at = Date.now();
    const last = waiting.current;
    const second = last?.key === key && at - last.at >= HIDDEN_COPY_GAP_MS && clicks.current < 2;
    clicks.current = 0;
    clearTimeout(waiting.current?.timer);
    waiting.current = null;
    const state = useStore.getState();
    const ask = !second && state.prefs.hidePrivateDetails && findPrivate(text, shownNames()).length > 0;
    setArmed(ask ? key : null);
    announce(ask ? HIDDEN_COPY_LABEL : '');
    if (ask)
      waiting.current = {
        key,
        at,
        timer: setTimeout(() => {
          waiting.current = null;
          setArmed(null);
          announce('');
        }, HIDDEN_COPY_MS),
      };
    return !ask;
  };
  return { armed, pass };
}
