// The Files pane editor's language: CodeMirror's parser for a file, found by its name (else the highlighter's language id) and loaded only when a file of that language opens.
import { LanguageDescription } from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import type { Extension } from '@codemirror/state';

/** The language for a file named `name` (`lang`: the highlighter's id for it, src/lib/highlight.ts), if CodeMirror has one. */
export function languageFor(name: string, lang: string, known: readonly LanguageDescription[] = languages): LanguageDescription | null {
  return LanguageDescription.matchFilename(known, name) ?? LanguageDescription.matchLanguageName(known, lang, false);
}

/** Its parser and highlighting, loaded on first use; null for a file CodeMirror has no language for (drawn plain). */
export async function loadLanguage(
  name: string,
  lang: string,
  known: readonly LanguageDescription[] = languages,
): Promise<Extension | null> {
  const found = languageFor(name, lang, known);
  return found ? await found.load() : null;
}
