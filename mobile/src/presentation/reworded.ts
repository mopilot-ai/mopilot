// Changing the words of a message that carries more than your words: what the app put around them for the agent (quotes, a note after them) stays as it is.
import { parseUserText } from '../../../shared/userText.mjs';

/** The words a person wrote in a message as its agent gets it. */
export const wordsIn = (raw: string) => parseUserText(raw).text;

/** The same message with other words; null when they cannot be told from what is around them, so there is nothing to change. */
export function reworded(raw: string, words: string): string | null {
  const was = wordsIn(raw);
  const at = was ? raw.lastIndexOf(was) : raw.length;
  return at < 0 ? null : raw.slice(0, at) + words + raw.slice(at + was.length);
}
