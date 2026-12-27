// The chip of a picked Chrome tab in what the user writes: once it is gone for a moment, its tab is theirs again (electron/capabilities/browser/chromeTabDrafts.cjs).
import { native } from './native';
import { ignoring } from './ignored';
import { tabMentions } from '../../shared/tabMentions.mjs';

/** How long a chip may be gone from what the user writes before its tab goes back: undo, or cut and paste, brings it back. */
export const CHIP_GONE_MS = 5000;

/** The picked tabs whose chip the user took out, each until it goes back. */
const leaving = new Map<string, ReturnType<typeof setTimeout>>();
// asked at every key press: most texts hold no such chip
const heldIn = (text: string) => new Set(text.includes('held=') ? tabMentions(text).flatMap((m) => (m.held ? [m.held] : [])) : []);

function stays(held: string) {
  clearTimeout(leaving.get(held));
  leaving.delete(held);
}

async function goesBack(held: string) {
  stays(held);
  await native.browser.giveBackChromeTab(held).catch(ignoring('give a picked Chrome tab back'));
}

/** The user edited what they write (or deleted a message that waits, `after` empty): a picked tab whose chip is gone goes back in a moment, and one whose chip is there stays. */
export function tabChipsEdited(before: string, after: string) {
  const now = heldIn(after);
  for (const held of now) stays(held);
  for (const held of heldIn(before))
    if (!now.has(held) && !leaving.has(held))
      leaving.set(
        held,
        setTimeout(() => void goesBack(held), CHIP_GONE_MS),
      );
}

/** Every tab whose chip is gone goes back now. */
export const goneChipsGoBack = () => Promise.all([...leaving.keys()].map(goesBack));
