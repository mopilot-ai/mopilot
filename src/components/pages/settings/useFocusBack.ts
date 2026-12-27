// A question or dialog that takes the keyboard with autoFocus gives it back to what opened it when it goes.
import { useEffect, useState } from 'react';

export function useFocusBack() {
  // read while rendering: by the first effect, autoFocus has already moved the keyboard inside
  const [opener] = useState(() => document.activeElement as HTMLElement);
  useEffect(
    () => () => {
      // only when it was lost with the dialog: what was chosen may have put it somewhere else
      if (document.activeElement === document.body) opener.focus({ preventScroll: true });
    },
    [opener],
  );
}
