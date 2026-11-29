// The language servers the Files pane editor can use, found on the user's PATH and never installed by MoPilot: which server serves a file's language, how it starts, and the command the user can run to install it.

/**
 * @typedef {{ id: string, name: string, languages: Record<string, string>, commands: string[], args: string[], install: string }} LanguageServer
 *   `languages`: the highlighter's language id (src/lib/highlight.ts langFromPath) → the protocol's languageId;
 *   `commands`: the executables to look for, in order; `install`: what the user may run themselves
 */

/** @type {readonly LanguageServer[]} */
export const LANGUAGE_SERVERS = Object.freeze([
  {
    id: 'typescript',
    name: 'TypeScript language server',
    languages: { typescript: 'typescript', tsx: 'typescriptreact', javascript: 'javascript', jsx: 'javascriptreact' },
    commands: ['typescript-language-server'],
    args: ['--stdio'],
    install: 'npm install -g typescript-language-server typescript',
  },
  {
    id: 'pyright',
    name: 'Pyright',
    languages: { python: 'python' },
    commands: ['pyright-langserver', 'basedpyright-langserver'],
    args: ['--stdio'],
    install: 'npm install -g pyright',
  },
  {
    id: 'gopls',
    name: 'gopls',
    languages: { go: 'go' },
    commands: ['gopls'],
    args: [],
    install: 'go install golang.org/x/tools/gopls@latest',
  },
  {
    id: 'rust-analyzer',
    name: 'rust-analyzer',
    languages: { rust: 'rust' },
    commands: ['rust-analyzer'],
    args: [],
    install: 'rustup component add rust-analyzer',
  },
  {
    id: 'clangd',
    name: 'clangd',
    languages: { c: 'c', cpp: 'cpp', 'objective-c': 'objective-c' },
    commands: ['clangd'],
    args: [],
    install: 'Install clangd with LLVM (brew install llvm, or your system’s package manager)',
  },
  {
    id: 'ruby-lsp',
    name: 'Ruby LSP',
    languages: { ruby: 'ruby' },
    commands: ['ruby-lsp'],
    args: [],
    install: 'gem install ruby-lsp',
  },
]);

/** The server for a file of highlighter language `lang`, and the protocol's id for that language; null for none. */
export function serverForLanguage(lang) {
  for (const server of LANGUAGE_SERVERS) if (Object.hasOwn(server.languages, lang)) return { server, languageId: server.languages[lang] };
  return null;
}

/** A server by its id, or null. */
export const serverById = (id) => LANGUAGE_SERVERS.find((s) => s.id === id) ?? null;
