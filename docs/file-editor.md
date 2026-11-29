# The Files pane editor

A text file shown in the side pane (a Files tab, or a file a reply cites) opens in a code editor: CodeMirror 6, in
`src/components/panels/files/editor/`, inside `FileCode.tsx` and `FilePreview.tsx`.

## Loading

The editor's code is not in the app's first paint. `FileCode.tsx` fetches it with `import()` (`editorLoader`) when the
first file's code shows, then keeps it, so later files draw at once. Each language's parser is a chunk of its own,
loaded when a file of that language opens (`editorLanguage.ts`, from `@codemirror/language-data`): until it arrives,
and for a file CodeMirror has no language for, the file shows plain and stays editable. A failed fetch of the editor
says so in the pane with Retry. `tests/codemirrorLazy.invariant.test.ts` holds that nothing outside `editor/` imports
CodeMirror or that folder statically.

## Behavior

- **Edits and drafts.** Typing makes a draft against the file's text as it was (`src/lib/fileDrafts.ts`); Save, ⌘S (or
  Ctrl-S) writes it, Discard drops it once the user agrees. The editor shows `\n` endings; a save keeps the file's own.
  A change the file makes (a reload, an agent's write, Discard) replaces the editor's text as the smallest change and is
  never an edit: it makes no draft. One editor serves a view for its life, so a save keeps focus, caret and undo.
- **A file changed under an edit** shows the notice with Reload and Keep my edits (`FilePreview.tsx`).
- **Tab** inserts the file's indent unit at the caret (a tab in a file indented with tabs, else two spaces) and
  indents each selected line; ⇧Tab leaves the editor.
- **Find in file** (⌘F with focus in the file, or the toolbar) and **go to line** (⌃G or the menu) are the pane's own
  bars over the editor. Find folds case and runs of space as the chat's find does (`src/lib/textFind.ts`), searches the
  whole text, not only the lines drawn, and marks matches as editor decorations.
- **Cited lines** (and a go-to-line jump, until the next citation) are line decorations that keep their numbers when the
  text changes; the editor scrolls to them once per target, a range to the top and a single line to the middle.
- **Word wrap** and **blame** take turns. Blame is a CodeMirror gutter (`editorBlame.ts`) for the file as saved; while an
  edit is unsaved its rows stay, blank, until the save.
- **Look.** The editor's chrome and syntax colors come from the app's tokens (`src/styles/tokens.css`, the `--syntax-*`
  colors and the surface and text tokens), so light and dark follow the app's theme with no new editor.

## Language servers

A file whose language has a server in `shared/languageServers.mjs` can get diagnostics, hover, completion and go to
definition (F12) from that server, through `@codemirror/lsp-client`. The servers are TypeScript and JavaScript
(`typescript-language-server`), Python (Pyright or basedpyright), Go (`gopls`), Rust (`rust-analyzer`), C, C++ and
Objective-C (`clangd`), and Ruby (`ruby-lsp`).

- **Only with the user's say-so, per folder.** A server may run the project's own code: typescript-language-server
  prefers the project's own TypeScript, Ruby LSP runs Bundler on its Gemfile, rust-analyzer runs build scripts and
  proc macros. So no server starts in a folder until the user presses Start on the line under the code ("Start the
  TypeScript language server for this folder? It can run this project’s own code."); a Start starts every editor of
  that folder waiting on it; the answer is kept on this device for that folder and server
  (`serverTrust.ts`).
- **The user's own install, never MoPilot's.** Main looks for the server's executable the way the user's terminal
  would (`resolveTool`, the login shell's `PATH`), by an absolute path only, and starts it with the user's environment
  in the file's folder (the chat's or the Files pane's), with Go kept to its installed toolchain unless `GOTOOLCHAIN` is set in
  the environment (it overrides a `go env -w` choice), and on Windows no program run from the folder before `PATH`. MoPilot never downloads or installs a
  server. One that isn't installed says so, with the command to install it (Copy install command) and Check again.
- **What it gives.** Diagnostics, hover, completion, signature help and go to definition. Rename, format and find
  references are left out: the client's rename edits only the files that are open.
- **Honest states.** The line under the code says what the server is doing: starting, ready, not installed, couldn't
  start (with why), stopped (with its exit and the last line of its stderr, and Restart), or, for a language MoPilot
  knows no server for, "No language server for Markdown". A plain text file says nothing.
- **One process per window, folder and server** (`electron/platform/lsp/manager.cjs`, `electron/app/ipc/lsp.cjs`). The
  window's editors share it (`editorLsp.ts`); it stops 30 seconds after its last editor closes, and when the window
  closes, reloads or its page crashes. A server that stops takes its features out of the editors on it. The protocol
  has one document per file, so a second view of a file the server already has says the other view has the server,
  and takes the file over when that view closes. Files are matched by the path their URI names, so a server that
  encodes `(` or a drive's `:` its own way still reaches them.
- **Go to definition into another file** opens it beside the chat, as a cited file opens, and moves the caret there once
  its editor shows (within 5 seconds).
- **Docs the server sends** (hover, completion) are drawn as plain formatting, code and web links only
  (`editorHtml.ts`): no scripts, handlers, styles, images or frames.
- **Files on a Host** are read-only text read through the machine (`RemoteFiles.tsx`); they say that language features
  aren't available for files on another machine. No server runs on the Host.
- **Loading.** The client is a chunk of its own, loaded only when a file of a language with a server opens.
