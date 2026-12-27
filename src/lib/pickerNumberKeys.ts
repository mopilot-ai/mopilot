// The model picker's search list claims the window's number shortcuts while it is open, so the native route (⌘1 as "Go to chat 1") picks a row there instead.
let claimed: ((n: number) => boolean) | null = null;

/** Claims the number shortcuts for the open picker; returns what releases them. */
export function claimPickerNumbers(pick: (n: number) => boolean) {
  claimed = pick;
  return () => {
    if (claimed === pick) claimed = null;
  };
}

/** A number shortcut (1-9) picked a row of the open picker: true, and the shortcut is spent. */
export const takePickerNumber = (n: number) => !!claimed?.(n);
