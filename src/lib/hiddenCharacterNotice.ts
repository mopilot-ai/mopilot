// Strips hidden characters from text entering a prompt and tells the person how many went.
import { hiddenCharactersNotice, stripHiddenCharacters } from '../../shared/hiddenCharacters.mjs';
import { toast } from '../store/core';

/** The text without invisible characters; one notice names what was removed. */
export function cleanIncomingText(raw: string): string {
  const { text, removed } = stripHiddenCharacters(raw);
  if (removed) toast(hiddenCharactersNotice(removed));
  return text;
}
