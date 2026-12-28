// The person clicks beside every field: whatever was typed before is no typing any more, so the next Enter or number answers a card (src/components/thread/typingTail.ts).
import { window } from './dom.ts';

/** Between two cases of one file, which run within milliseconds, or after a key that counted as typing. */
export function lookAtScreen() {
  document.body.dispatchEvent(new window.MouseEvent('pointerdown', { bubbles: true }) as any);
}
