// A Copy button's word: "Copied" for a moment once the text is on the clipboard, then its own word again, so the next copy shows too.
import { useEffect, useRef, useState } from 'react';

/** How long the button shows that it copied. */
export const COPIED_MS = 1200;

/** `press` copies (`copy` answers whether it did); `copied` is true for a moment after it. */
export function useCopied(copy: () => Promise<boolean>) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const run = async () => {
    if (!(await copy())) return;
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), COPIED_MS);
  };
  return { copied, press: () => void run() };
}
