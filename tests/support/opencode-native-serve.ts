// A fake `opencode serve` (2.x) for MoPilot's native adapter: an HTTP server with the routes the adapter calls and an SSE
// stream, behind a fake process that prints its address and exits when its input closes. A test sets what each route
// answers and sends the events a turn would.
import http from 'node:http';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { OPERATIONS } = require('../../electron/harness/opencode/native/operations.gen.cjs');
const { opencodeNative } = require('../../electron/harness/opencode/native/index.cjs');

export type Call = { name: string; params: Record<string, string>; query: URLSearchParams; body: any };
type Answer = (call: Call) => unknown;

export const MODEL = {
  id: 'm1',
  providerID: 'fake',
  name: 'M1',
  enabled: true,
  variants: [{ id: 'default' }, { id: 'high' }],
  limit: { context: 100_000, output: 4000 },
};
export const OTHER = { id: 'big', providerID: 'other', name: 'Big', enabled: true, variants: [], limit: { context: 0, output: 1 } };

/** Thrown by a route to answer with a status and the server's error shape. */
export class Refuse {
  status: number;
  body: unknown;
  constructor(status: number, body: unknown = { message: 'refused' }) {
    this.status = status;
    this.body = body;
  }
}

const data = (value: unknown) => ({ location: { directory: '/p' }, data: value });

export function fakeServe(version = '2.4.3') {
  const calls: Call[] = [];
  const streams = new Set<http.ServerResponse>();
  let sent = 0;
  const routes: Record<string, Answer> = {
    'info.get': () => ({ version }),
    'plugin.list': () => data([{ id: 'p' }]),
    'model.list': () => data([MODEL, OTHER, { ...MODEL, id: 'off', enabled: false }]),
    'model.default': () => data(MODEL),
    'agent.list': () =>
      data([
        { id: 'mopilot-ask', name: 'mopilot-ask', mode: 'primary', description: 'Asks' },
        { id: 'plan', mode: 'primary' },
        { id: 'sub', mode: 'subagent' },
        { id: 'title', mode: 'primary', hidden: true },
      ]),
    'command.list': () => data([{ name: 'init', description: 'setup' }, { name: 'compact' }, { name: 'bare' }]),
    'skill.list': () => data([{ id: 'docs', description: 'Docs' }, { id: 'init' }, { id: 'quiet' }]),
    'provider.list': () => data([{ id: 'fake', name: 'Fake' }]),
    'mcp.add': () => null,
    'mcp.list': () => data([]),
    'session.create': () => data({ id: 'ses_1', cost: 0, location: { directory: '/p' } }),
    'session.get': (c) =>
      data({ id: c.params.sessionID, cost: 1, agent: 'plan', model: { providerID: 'fake', id: 'm1' }, location: { directory: '/p' } }),
    'session.active': () => data({}),
    'session.agent': () => null,
    'session.model': () => null,
    'session.prompt': () => data({ id: `msg_${++sent}` }),
    'session.command': () => null,
    'session.compact': () => data({ id: `msg_${++sent}` }),
    'session.synthetic': () => data({ id: 'msg_hidden' }),
    'session.interrupt': () => ({ interrupted: true }),
    'session.messages': () => data([]),
    'session.diff': () => data([]),
    'session.fork': () => data({ id: 'ses_fork' }),
    'shell.list': () => data([]),
    'shell.remove': () => null,
    'revert.stage': () => data({ messageID: 'm', files: [{ file: 'a' }] }),
    'revert.commit': () => null,
    'revert.clear': () => null,
    'permission.list': () => data([]),
    'permission.pending': () => data([]),
    'form.pending': () => data([]),
    'inbox.cancel': () => null,
    'permission.reply': () => null,
    'form.list': () => data([]),
    'form.reply': () => null,
    'form.cancel': () => null,
  };
  const match = (method: string, path: string) => {
    // a fixed path (`/api/session/active`) before one with a parameter in its place
    const ops = (Object.entries(OPERATIONS) as [string, { method: string; path: string }][]).sort(
      (a, b) => a[1].path.split('{').length - b[1].path.split('{').length,
    );
    for (const [name, op] of ops) {
      const keys: string[] = [];
      const re = new RegExp(`^${op.path.replace(/\{(\w+)\}/g, (_, k) => (keys.push(k), '([^/]+)'))}$`);
      const found = op.method === method && re.exec(path);
      if (found) return { name, params: Object.fromEntries(keys.map((k, i) => [k, decodeURIComponent(found[i + 1])])) };
    }
    return null;
  };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url!, 'http://x');
    if (url.pathname === '/openapi.json') {
      const paths: Record<string, Record<string, object>> = {};
      for (const op of Object.values(OPERATIONS) as { method: string; path: string }[])
        (paths[op.path] ??= {})[op.method.toLowerCase()] = {};
      return void res.writeHead(200).end(JSON.stringify(fake.spec ?? { paths }));
    }
    if (url.pathname === '/api/event') {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write('data: {"type":"server.connected","data":{}}\n\n');
      if (fake.flapping) return void res.end();
      streams.add(res);
      res.on('close', () => streams.delete(res));
      return;
    }
    let raw = '';
    req.on('data', (d) => (raw += d));
    req.on('end', async () => {
      const found = match(req.method!, url.pathname);
      if (!found) return void res.writeHead(404).end('{}');
      const call = { ...found, query: url.searchParams, body: raw ? JSON.parse(raw) : undefined };
      calls.push(call);
      try {
        const answer = await fake.routes[found.name](call);
        if (answer === null) res.writeHead(204).end();
        else res.writeHead(200).end(JSON.stringify(answer));
      } catch (error) {
        if (!(error instanceof Refuse)) throw error;
        res.writeHead(error.status).end(JSON.stringify(error.body));
      }
    });
  });
  const listening = new Promise<number>((r) => server.listen(0, '127.0.0.1', () => r((server.address() as { port: number }).port)));
  const children: any[] = [];
  const fake = {
    calls,
    routes,
    streams,
    children,
    spec: null as unknown,
    /** every new event stream ends as soon as it says hello */
    flapping: false,
    called: (name: string) => calls.filter((c) => c.name === name),
    spawnFn: (_command: string, _args: string[], options: any) => {
      const child: any = new EventEmitter();
      child.pid = 77;
      child.env = options.env;
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.stdin = Object.assign(new EventEmitter(), {
        end: () => {
          queueMicrotask(() => {
            child.emit('exit', 0, null);
            child.emit('close');
          });
        },
      });
      child.kill = () => true;
      children.push(child);
      void listening.then((port) => child.stdout.emit('data', Buffer.from(`{"url":"http://127.0.0.1:${port}"}\n`)));
      return child;
    },
    /** Sends events to whoever follows the stream. */
    emit(...events: { type: string; data: any; id?: string }[]) {
      for (const stream of streams) for (const e of events) stream.write(`data: ${JSON.stringify({ id: 'evt_1', ...e })}\n\n`);
    },
    /** The events of an execution that takes `inputID` in and ends. */
    turn(sessionID: string, inputID: string, middle: { type: string; data: any }[] = [], end = 'succeeded', error?: unknown) {
      fake.emit(
        { type: 'session.execution.started', data: { sessionID } },
        { type: 'session.inbox.delivered', data: { sessionID, inboxID: inputID } },
        { type: 'session.step.started', data: { sessionID } },
        ...middle,
        { type: `session.execution.${end}`, data: { sessionID, ...(error ? { error } : {}) } },
      );
    },
    close() {
      for (const s of streams) s.end();
      server.closeAllConnections();
      server.close();
    },
  };
  return fake;
}

export type FakeServe = ReturnType<typeof fakeServe>;

/** A native agent on a fake server: what it told the host (`updates`, `notes`) and what it asked (`asked`). */
export async function nativeAgent(
  t: { after: (fn: () => void) => void },
  o: {
    forms?: boolean;
    answer?: (method: string, params: any, context?: any) => unknown;
    version?: string;
    sleep?: (ms: number) => Promise<void>;
  } = {},
) {
  const serve = fakeServe(o.version);
  const updates: any[] = [];
  const notes: { method: string; params: any }[] = [];
  const asked: { method: string; params: any; context?: any }[] = [];
  const agent = opencodeNative.create({
    harness: 'opencode',
    command: '/bin/opencode',
    env: { OPENCODE_CONFIG_CONTENT: JSON.stringify({ share: 'disabled' }) },
    cwd: '/p',
    forms: o.forms ?? true,
    spawnFn: serve.spawnFn,
    ...(o.sleep ? { sleep: o.sleep } : {}),
    onRequest: async (method: string, params: any, context?: any) => {
      asked.push({ method, params, context });
      return o.answer ? o.answer(method, params, context) : { outcome: { outcome: 'selected', optionId: 'once' } };
    },
    onNotification: (method: string, params: any) => {
      if (method === 'session/update') updates.push(params.update);
      else notes.push({ method, params });
    },
  });
  t.after(() => {
    agent.kill();
    serve.close();
  });
  return { serve, agent, updates, notes, asked };
}

/** An initialized agent with one new session. */
export async function openedAgent(
  t: { after: (fn: () => void) => void },
  o: Parameters<typeof nativeAgent>[1] = {},
  mcpServers: unknown[] = [],
) {
  const made = await nativeAgent(t, o);
  made.agent.start();
  await made.agent.initialize();
  const opened = await made.agent.request('session/new', { cwd: '/p', mcpServers });
  return { ...made, opened, id: opened.sessionId as string, session: made.agent.sessions.get(opened.sessionId) };
}
