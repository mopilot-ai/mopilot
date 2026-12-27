// The Files pane editor's language-server client (loaded only for a language that has a server): one connection per folder and server for the window, shared by its editors, with diagnostics, hover, completion and the places of a definition or references, and what each editor says about it.
import {
  LSPClient,
  LSPPlugin,
  Workspace,
  hoverTooltips,
  serverCompletion,
  serverDiagnostics,
  signatureHelp,
  type Transport,
  type WorkspaceFile,
} from '@codemirror/lsp-client';
import type { ChangeSet, Text } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { native } from '../../../../lib/native';
import type { LspServerInfo } from '../../../../lib/native/lsp';
import type { Location, LookupKind } from '../../../../lib/codeNav';
import { noteIgnored } from '../../../../lib/ignored';
import { serverForLanguage } from '../../../../../shared/languageServers.mjs';
import { sanitizeDocHtml } from './editorHtml';
import { isServerTrusted } from '../serverTrust';

/** What an editor shows about its language server. */
export type LspStatus =
  /** the user hasn't let this server start in this folder: it may run the project's own code */
  | { kind: 'ask'; server: string; serverId: string; root: string }
  | { kind: 'starting'; server: string }
  | { kind: 'ready'; server: string }
  /** another view of this file in the window has the server */
  | { kind: 'shared'; server: string }
  | { kind: 'missing'; server: LspServerInfo }
  | { kind: 'failed'; server: string; message: string }
  | { kind: 'stopped'; server: string; message: string };

/** How long a connection no editor uses stays, so switching tabs does not start the server again. */
export const LSP_IDLE_MS = 30_000;
/** How long go to definition or find references waits for the server before the search takes over. */
export const LSP_ASK_MS = 3_000;
/** How long a request to the server may take. */
export const LSP_TIMEOUT_MS = 10_000;

/**
 * What the editor takes from the server: diagnostics, hover, completion and signature help; definitions and references
 * are asked for below (askServer) and opened by the pane. Rename and format are left out: the client's rename edits only
 * the files that are open, leaving the rest of a project broken with no word said.
 */
const FEATURES = [serverCompletion(), hoverTooltips(), signatureHelp(), serverDiagnostics()];

/** This page load's id: main stops the servers a page that reloaded had started. */
const LOAD = globalThis.crypto.randomUUID();

/** A path's file URI, as a server names files. */
export function fileUri(path: string): string {
  const posix = path.replace(/\\/g, '/');
  const drive = /^[A-Za-z]:\//.test(posix);
  const parts = posix.split('/').map((part, i) => (drive && i === 0 ? part : encodeURIComponent(part)));
  // each part encoded on its own (`#`, `%`, spaces), then given to URL whole: no pathToFileURL in a window
  const url = new URL('file:///');
  url.pathname = `${drive ? '/' : ''}${parts.join('/')}`;
  return url.href;
}

/** The path a file URI names (a Windows drive's with backslashes, a share's host as `//host`), or null for another scheme or a malformed one. */
export function pathOfUri(uri: string): string | null {
  const m = /^file:\/\/([^/]*)(\/.*)?$/i.exec(uri);
  if (!m) return null;
  let path: string;
  try {
    path = decodeURIComponent(m[2] ?? '/');
  } catch {
    return null;
  }
  if (/^\/[A-Za-z]:\//.test(path)) return path.slice(1).replace(/\//g, '\\');
  return m[1] && m[1].toLowerCase() !== 'localhost' ? `//${m[1]}${path}` : path;
}

/**
 * One file however a server writes its URI: servers encode `(`, `)` or a drive's `:` (`file:///c%3A/…`) where this
 * client doesn't, so files are matched by the path they name, a drive letter in either case.
 */
export function uriKey(uri: string): string {
  const path = pathOfUri(uri);
  return path === null ? uri : path.replace(/\\/g, '/').replace(/^([A-Za-z]):/, (_, d: string) => `${d.toLowerCase()}:`);
}

type FileView = { uri: string; languageId: string; version: number; doc: Text; view: EditorView; getView(): EditorView };

/** The window's open files on one server: one editor per file speaks for it (the first), as the protocol has one document per file. */
class PaneWorkspace extends Workspace {
  files: FileView[] = [];
  private versions = new Map<string, number>();
  private readonly closed: (key: string) => void;
  constructor(client: LSPClient, closed: (key: string) => void) {
    super(client);
    this.closed = closed;
  }
  override getFile(uri: string): FileView | null {
    const key = uriKey(uri);
    return this.files.find((f) => uriKey(f.uri) === key) ?? null;
  }
  private nextVersion(uri: string) {
    const v = (this.versions.get(uri) ?? -1) + 1;
    this.versions.set(uri, v);
    return v;
  }
  syncFiles() {
    const out: { file: WorkspaceFile; prevDoc: Text; changes: ChangeSet }[] = [];
    for (const file of this.files) {
      const plugin = LSPPlugin.get(file.view);
      if (!plugin || plugin.unsyncedChanges.empty) continue;
      out.push({ file, prevDoc: file.doc, changes: plugin.unsyncedChanges });
      file.doc = file.view.state.doc;
      file.version = this.nextVersion(file.uri);
      plugin.clear();
    }
    return out;
  }
  openFile(uri: string, languageId: string, view: EditorView) {
    const file: FileView = { uri, languageId, version: this.nextVersion(uri), doc: view.state.doc, view, getView: () => view };
    this.files.push(file);
    this.client.didOpen(file);
  }
  // only the editor that opened the file carries the plugin that closes it; another view of it may take over
  closeFile(uri: string, view: EditorView) {
    this.files = this.files.filter((f) => f.view !== view);
    this.client.didClose(uri);
    this.closed(uriKey(uri));
  }
}

/** An editor on a connection: what it is told, how its extensions come out, and how it takes over its file. */
type User = { key: string; report: (status: LspStatus) => void; uninstall: () => void; takeOver: () => void };

type Connection = {
  key: string;
  server: string;
  ready: Promise<{ client: LSPClient; workspace: PaneWorkspace } | { status: LspStatus }>;
  users: Set<User>;
  idle: ReturnType<typeof setTimeout> | null;
  id: string | null;
  ended: boolean;
};

const connections = new Map<string, Connection>();
const transports = new Map<string, Set<(json: string) => void>>();
let routed = false;

/** One subscription to main's messages and endings for every connection of the window. */
function route() {
  if (routed) return;
  routed = true;
  native.lsp.onMessage((id, json) => {
    for (const handler of transports.get(id) ?? []) handler(json);
  });
  native.lsp.onEnded((id, message) => {
    for (const conn of connections.values()) if (conn.id === id) end(conn, { kind: 'stopped', server: conn.server, message });
  });
}

/**
 * The connection stops: its editors lose its extensions (a stopped client's requests would never answer, its
 * diagnostics would go stale) and say why, and the next file of its language starts it again.
 */
function end(conn: Connection, status: LspStatus) {
  conn.ended = true;
  if (connections.get(conn.key) === conn) connections.delete(conn.key);
  if (conn.idle) clearTimeout(conn.idle);
  if (conn.id) transports.delete(conn.id);
  void conn.ready.then((r) => 'client' in r && r.client.disconnect());
  for (const user of [...conn.users]) {
    user.uninstall();
    user.report(status);
  }
}

/** What a failure says: a protocol error's message (a record, not an Error), else its text. */
const errorMessage = (error: unknown) =>
  typeof (error as { message?: unknown } | null)?.message === 'string' ? (error as { message: string }).message : String(error);

/** A connection that never came up: gone from the window's, with nothing left to stop later. */
function forget(conn: Connection) {
  conn.ended = true;
  if (connections.get(conn.key) === conn) connections.delete(conn.key);
}

function connect(root: string, lang: string, server: string): Connection {
  const key = JSON.stringify([root, server]);
  const existing = connections.get(key);
  if (existing) return existing;
  const conn: Connection = { key, server, users: new Set(), idle: null, id: null, ended: false, ready: null! };
  conn.ready = Promise.resolve()
    .then(() => {
      route();
      return native.lsp.open(LOAD, root, lang);
    })
    .then(async (answer): Promise<{ client: LSPClient; workspace: PaneWorkspace } | { status: LspStatus }> => {
      // an answer of another shape (an older main) is no server, said so
      const opened = (answer ?? {}) as Partial<{ ok: boolean; id: string; reason: string; server: LspServerInfo; message: string }>;
      if (!opened.ok || typeof opened.id !== 'string') {
        forget(conn);
        if (opened.reason === 'missing' && opened.server) return { status: { kind: 'missing', server: opened.server } };
        const message =
          opened.reason === 'failed' && opened.message
            ? opened.message
            : opened.reason === 'unsupported'
              ? 'This file’s folder can’t run a language server'
              : 'MoPilot couldn’t start it';
        return { status: { kind: 'failed', server, message } };
      }
      const id = opened.id;
      conn.id = id;
      // every editor left before main answered, and the idle stop ran: nothing is to run
      if (conn.ended) {
        void native.lsp.close(id);
        return { status: { kind: 'stopped', server, message: 'Not in use' } };
      }
      const handlers = new Set<(json: string) => void>();
      transports.set(id, handlers);
      const transport: Transport = {
        send: (json) => native.lsp.send(id, json),
        subscribe: (handler) => void handlers.add(handler),
        unsubscribe: (handler) => void handlers.delete(handler),
      };
      let workspace!: PaneWorkspace;
      const client = new LSPClient({
        rootUri: fileUri(root),
        timeout: LSP_TIMEOUT_MS,
        sanitizeHTML: sanitizeDocHtml,
        extensions: FEATURES,
        workspace: (c) =>
          (workspace = new PaneWorkspace(c, (key) => {
            for (const user of [...conn.users]) if (user.key === key) user.takeOver();
          })),
      }).connect(transport);
      try {
        await client.initializing;
      } catch (error) {
        // a server that would not start the protocol is stopped; the next file of its language tries again
        client.disconnect();
        transports.delete(id);
        forget(conn);
        void native.lsp.close(id);
        return { status: { kind: 'failed', server, message: errorMessage(error) } };
      }
      return { client, workspace };
    })
    // the bridge's own failures (nothing after main started a server throws: the client turns its failures into a
    // rejected `initializing`, stopped above)
    .catch((error: unknown) => {
      forget(conn);
      return { status: { kind: 'failed', server, message: errorMessage(error) } };
    });
  connections.set(key, conn);
  return conn;
}

export type LspTarget = {
  view: EditorView;
  /** the folder the server works in (the chat's or the Files pane's) */
  root: string;
  path: string;
  /** the highlighter's language id (src/lib/highlight.ts) */
  lang: string;
  /** puts the protocol's extensions in the editor (or takes them out with []) */
  install: (extension: unknown) => void;
};

/**
 * Connects `target`'s editor to the server for its language under its folder, and says how that goes. Returns what
 * detaches it: the editor's extensions go, and the connection stops a while after its last editor left. Null when the
 * language has no server at all.
 */
export function attachLanguageServer(target: LspTarget, onStatus: (status: LspStatus) => void): (() => void) | null {
  const found = serverForLanguage(target.lang);
  if (!found) return null;
  const { server, languageId } = found;
  // a server may run the project's own code: none starts in a folder until the user says so
  if (!isServerTrusted(target.root, server.id)) {
    onStatus({ kind: 'ask', server: server.name, serverId: server.id, root: target.root });
    return () => undefined;
  }
  const conn = connect(target.root, target.lang, server.name);
  if (conn.idle) clearTimeout(conn.idle);
  conn.idle = null;
  let attached = true;
  let installed = false;
  const uri = fileUri(target.path);
  const user: User = {
    key: uriKey(uri),
    report: (status) => attached && onStatus(status),
    uninstall: () => {
      if (installed) target.install([]);
      installed = false;
    },
    takeOver: () => void (attached && !installed && conn.ready.then(install)),
  };
  const install = (r: Awaited<Connection['ready']>) => {
    if (!attached || installed) return;
    if ('status' in r) return user.report(r.status);
    if (conn.ended) return;
    if (r.workspace.getFile(uri)) return user.report({ kind: 'shared', server: server.name });
    installed = true;
    target.install(r.client.plugin(uri, languageId));
    user.report({ kind: 'ready', server: server.name });
  };
  conn.users.add(user);
  user.report({ kind: 'starting', server: server.name });
  void conn.ready.then(install);
  return () => {
    // no longer attached first: taking its extensions out closes its file, which would offer it back to it
    attached = false;
    user.uninstall();
    conn.users.delete(user);
    if (conn.users.size || conn.ended) return;
    // an editor coming back meanwhile clears this timer; a connection still opening is closed once main answers
    conn.idle = setTimeout(() => {
      end(conn, { kind: 'stopped', server: server.name, message: 'Not in use' });
      if (conn.id) void native.lsp.close(conn.id);
    }, LSP_IDLE_MS);
  };
}

type Range = { start: { line: number; character: number } };
type Answer = { uri?: string; range?: Range; targetUri?: string; targetSelectionRange?: Range };

/** The places a `Location` or `LocationLink` answer names, those in files only. */
function placesOf(answer: Answer | Answer[] | null): Location[] {
  return [answer ?? []].flat().flatMap((a) => {
    const path = pathOfUri(a.targetUri ?? a.uri ?? '');
    const start = (a.targetSelectionRange ?? a.range)?.start;
    return path && start ? [{ path, line: start.line + 1, column: start.character }] : [];
  });
}

/**
 * The server's definition of, or references to, what is at `offset`. Null when the editor has no server that can say,
 * it answers with nothing or an error, or takes longer than LSP_ASK_MS: the search then takes over.
 */
export async function askServer(view: EditorView, kind: LookupKind, offset: number): Promise<Location[] | null> {
  const plugin = LSPPlugin.get(view);
  const capabilities = plugin?.client.serverCapabilities;
  if (!plugin || !(kind === 'definition' ? capabilities?.definitionProvider : capabilities?.referencesProvider)) return null;
  const at = { textDocument: { uri: plugin.uri }, position: plugin.toPosition(offset) };
  let timer: ReturnType<typeof setTimeout> | undefined;
  let places: Location[] = [];
  try {
    plugin.client.sync();
    const answer = await Promise.race([
      plugin.client.request<object, Answer | Answer[] | null>(
        `textDocument/${kind}`,
        kind === 'definition' ? at : { ...at, context: { includeDeclaration: true } },
      ),
      new Promise<null>((resolve) => {
        timer = setTimeout(resolve, LSP_ASK_MS, null);
      }),
    ]);
    places = placesOf(answer);
  } catch (error) {
    noteIgnored('ask the language server for a place', error);
  }
  clearTimeout(timer);
  return places.length ? places : null;
}

/** Forgets every connection (tests). */
export function resetLanguageServers() {
  for (const conn of [...connections.values()]) end(conn, { kind: 'stopped', server: conn.server, message: 'Reset' });
  connections.clear();
  transports.clear();
  routed = false;
}
