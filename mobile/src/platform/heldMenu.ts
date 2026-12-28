// The system's own menu beside something held (a message, a code block, a link). The native part puts itself here at launch (heldMenuNative.ts); a build without it has none.
import { Keyboard, type ViewInstance } from 'react-native';

/** `icon` is an SF Symbol. */
export type HeldItem = { title: string; icon: string };
/** Points of the page, or of the sheet over it. */
export type Finger = [x: number, y: number];
/**
 * Opens the menu beside `view`, or beside the line of text under `finger` where there is no view or it is tall. `floor` is the top of the keyboard, 0 without one.
 * Answers with the place of the choice: -1 when none was made, `CANNOT` where this iOS has no such menu (nothing was shown then).
 */
export type OpenMenu = (view: ViewInstance | null, finger: Finger, floor: number, title: string, items: HeldItem[]) => Promise<number>;
export const CANNOT = -2;

let native: OpenMenu | null = null;
export const setHeldMenu = (open: OpenMenu | null) => void (native = open);

/** Opens the menu, over the keyboard when it is up; null when this build cannot. */
export const openHeldMenu = (view: ViewInstance | null, finger: Finger, title: string, items: HeldItem[]): Promise<number> | null =>
  native && native(view, finger, Keyboard.metrics()?.screenY ?? 0, title, items);
