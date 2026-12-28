// What sweep-connections-last.spec.ts stands on: the services a Connect dialog signs in to, answering on this machine, and an MCP server over HTTP that keeps the headers it was sent.
import http from 'node:http';
import type { Harness } from './app';

/** `server` listening on this machine, on a port of its own. */
async function up(server: http.Server) {
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return (server.address() as { port: number }).port;
}
const body = (req: http.IncomingMessage) =>
  new Promise<string>((done) => {
    let text = '';
    req.on('data', (chunk) => (text += chunk));
    req.on('end', () => done(text));
  });

/** Who each service says a token is, by the address main asks. */
const PEOPLE: Record<string, unknown> = {
  '/api.linear.app/graphql': { data: { viewer: { name: 'Lin' } } },
  '/api.bitbucket.org/2.0/user': { display_name: 'Bea' },
  '/dev.azure.com/contoso/_apis/connectionData': { authenticatedUser: { id: 'a1b2c3d4-0000', providerDisplayName: 'Azu' } },
  '/codeberg.org/api/v1/user': { full_name: 'Cody' },
};

/**
 * Linear, Bitbucket, Azure DevOps and Codeberg on this machine: a token with `good` in it is someone's, any other is refused.
 * `asked` holds each call's address and what it signed in with.
 */
export async function startServices() {
  const asked: string[] = [];
  const server = http.createServer((req, res) => {
    const at = req.url!.split('?')[0];
    const auth = req.headers.authorization ?? '';
    const said = auth.startsWith('Basic ') ? Buffer.from(auth.slice(6), 'base64').toString() : auth;
    asked.push(`${at} ${said}`);
    const known = Object.hasOwn(PEOPLE, at) && said.includes('good');
    res.writeHead(known ? 200 : 401, { 'content-type': 'application/json' }).end(JSON.stringify(known ? PEOPLE[at] : { message: 'no' }));
  });
  const port = await up(server);
  const hosts = Object.keys(PEOPLE).map((at) => at.split('/')[1]);
  return { asked, server, reroute: (h: Harness) => reroute(h, hosts, port) };
}

/** Main's calls to `hosts` arrive at `port` of this machine, the host first in the path: what main asks, checks and keeps stays its own code's. */
const reroute = (h: Harness, hosts: string[], port: number) =>
  h.app.evaluate(
    async (_electron, { hosts, port }) => {
      // the first fetch sets up the dispatcher that every later one goes through
      await fetch('data:,');
      const at = Symbol.for('undici.globalDispatcher.1');
      const g = globalThis as any;
      const real = g[at];
      g[at] = {
        dispatch: (o: { origin: string; path: string }, handler: unknown) => {
          const { host } = new URL(o.origin);
          const here = { ...o, origin: `http://127.0.0.1:${port}`, path: `/${host}${o.path}` };
          return real.dispatch(hosts.includes(host) ? here : o, handler);
        },
      };
    },
    { hosts, port },
  );

/** An MCP server over HTTP with one tool; `sent` holds the headers of every request it had. */
export async function startHeadersMcp() {
  const sent: http.IncomingHttpHeaders[] = [];
  const server = http.createServer(async (req, res) => {
    sent.push(req.headers);
    const msg = req.method === 'POST' ? JSON.parse(await body(req)) : {};
    // a notification, and the stream a client may ask for, get no answer
    if (msg.id === undefined) return void res.writeHead(req.method === 'POST' ? 202 : 405).end();
    const result =
      msg.method === 'initialize'
        ? { protocolVersion: msg.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'headed', version: '1' } }
        : { tools: [{ name: 'ping', inputSchema: { type: 'object', properties: {} } }] };
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }));
  });
  return { sent, server, url: `http://127.0.0.1:${await up(server)}/mcp` };
}
