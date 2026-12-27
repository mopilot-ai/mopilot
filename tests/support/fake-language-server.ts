// A language server for tests of the Files pane editor's client (src/components/panels/files/editor/editorLsp.ts): it answers the protocol over a fake window.native.lsp, publishes a diagnostic for each file opened, and records what it was sent.
type Message = { id?: number; method?: string; params?: any; result?: unknown };

export function fakeLanguageServer() {
  const received: Message[] = [];
  const toWindow = new Set<(id: string, json: string) => void>();
  const endings = new Set<(id: string, message: string) => void>();
  const server = {
    received,
    /** what `lsp.open` answers next */
    answer: { ok: true, id: 'srv-1', server: 'typescript', languageId: 'typescript' } as unknown,
    /** fails `initialize` with this message, when set */
    initError: null as string | null,
    /** what find references answers; unset: the server has no such capability */
    references: undefined as unknown,
    /** where go to definition leads */
    definition: { uri: 'file:///r/b.ts', range: { start: { line: 1, character: 6 }, end: { line: 1, character: 7 } } },
    opens: [] as unknown[][],
    closes: [] as string[],
    methods: () => received.map((m) => m.method ?? `reply:${m.id}`),
    send(id: string, payload: Message) {
      for (const cb of toWindow) cb(id, JSON.stringify({ jsonrpc: '2.0', ...payload }));
    },
    end(id: string, message: string) {
      for (const cb of endings) cb(id, message);
    },
    native: {
      lsp: {
        open: async (...args: unknown[]) => {
          server.opens.push(args);
          if (server.answer instanceof Error) throw server.answer;
          return server.answer;
        },
        close: async (id: string) => (server.closes.push(id), true),
        onMessage: (cb: (id: string, json: string) => void) => (toWindow.add(cb), () => toWindow.delete(cb)),
        onEnded: (cb: (id: string, message: string) => void) => (endings.add(cb), () => endings.delete(cb)),
        send(id: string, json: string) {
          const m: Message = JSON.parse(json);
          received.push(m);
          const reply = (payload: Partial<Message> & { error?: unknown }) =>
            queueMicrotask(() => server.send(id, { id: m.id, ...payload }));
          if (m.method === 'initialize') {
            if (server.initError) return reply({ error: { code: -32603, message: server.initError } });
            return reply({
              result: {
                capabilities: {
                  textDocumentSync: 2,
                  hoverProvider: true,
                  definitionProvider: true,
                  referencesProvider: server.references !== undefined,
                  completionProvider: {},
                },
              },
            });
          }
          if (m.method === 'textDocument/references') return reply({ result: server.references });
          if (m.method === 'textDocument/didOpen')
            queueMicrotask(() =>
              server.send(id, {
                method: 'textDocument/publishDiagnostics',
                params: {
                  uri: m.params.textDocument.uri,
                  diagnostics: [
                    { range: { start: { line: 0, character: 6 }, end: { line: 0, character: 7 } }, severity: 1, message: 'Bad name' },
                  ],
                },
              }),
            );
          if (m.method === 'textDocument/definition') return reply({ result: server.definition });
          if (m.id !== undefined && m.method) reply({ result: null });
        },
      },
    },
  };
  return server;
}
