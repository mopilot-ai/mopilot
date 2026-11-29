// Types for the Files pane editor's language-server catalog (shared/languageServers.mjs).
export type LanguageServer = {
  id: string;
  name: string;
  /** the highlighter's language id → the protocol's languageId */
  languages: Record<string, string>;
  commands: string[];
  args: string[];
  install: string;
};
export const LANGUAGE_SERVERS: readonly LanguageServer[];
export function serverForLanguage(lang: string): { server: LanguageServer; languageId: string } | null;
export function serverById(id: string): LanguageServer | null;
