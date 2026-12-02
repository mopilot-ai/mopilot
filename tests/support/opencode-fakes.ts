// Fakes for the opencode server's tests (tests/opencodeServer.test.ts, tests/opencodeProviderList.test.ts): a fake opencode HTTP server that
// answers only the request carrying its password, a fake process, and a service on them.
import http from 'node:http';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { useFakeClock } from './ports/clock.ts';

const require = createRequire(import.meta.url);
const { OpencodeServe, OpencodeService } = require('../../electron/harness/opencode/index.cjs');

export type Route = (req: { method: string; url: string; body: any }) => [number, unknown] | [number, unknown, string];

/** A fake opencode server: it answers only the request that carries its password; `calls` is what it saw. */
export async function fakeServer(route: Route, password = () => passwordOf.value) {
  const calls: { method: string; url: string; body: any }[] = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const expected = `Basic ${Buffer.from(`opencode:${password()}`).toString('base64')}`;
      if (req.headers.authorization !== expected) {
        res.writeHead(401).end();
        return;
      }
      const raw = Buffer.concat(chunks).toString();
      const call = { method: req.method!, url: req.url!, body: raw ? JSON.parse(raw) : undefined };
      calls.push(call);
      const [status, body, text] = route(call);
      res.writeHead(status, { 'content-type': 'application/json' }).end(text ?? (body === undefined ? '' : JSON.stringify(body)));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as { port: number }).port;
  return { calls, port, close: () => new Promise<void>((r) => server.close(() => r())) };
}
export const passwordOf = { value: '' };

export function fakeChild() {
  const c: any = new EventEmitter();
  c.stdout = new EventEmitter();
  c.stderr = Object.assign(new EventEmitter(), { resume() {} });
  c.killed = 0;
  c.kill = () => {
    c.killed++;
    c.emit('exit', null);
    return true;
  };
  return c;
}

/** A serve whose process is fake: `launch(child, env)` is what the process would print and do once started. */
export function serveWith(port: () => number, o: { resolve?: () => unknown; say?: (c: any) => void } = {}) {
  const children: any[] = [];
  const spawned: { command: string; args: string[]; options: any }[] = [];
  const serve = new OpencodeServe({
    resolve: o.resolve ?? (() => ({ bin: '/bin/opencode', env: { PATH: '/bin' }, cwd: '/tmp' })),
    spawn: (command: string, args: string[], options: any) => {
      const child = fakeChild();
      children.push(child);
      spawned.push({ command, args, options });
      passwordOf.value = options.env.OPENCODE_SERVER_PASSWORD;
      queueMicrotask(() =>
        (o.say ?? ((c) => c.stdout.emit('data', Buffer.from(`opencode server listening on http://127.0.0.1:${port()}\n`))))(child),
      );
      return child;
    },
  });
  return { serve, children, spawned };
}

export const serviceOn = async (
  t: any,
  route: Route,
  o: { open?: (u: string) => unknown; popular?: string[]; sleep?: (ms: number) => Promise<void> } = {},
) => {
  useFakeClock(t);
  const fake = await fakeServer(route);
  t.after(fake.close);
  const { serve } = serveWith(() => fake.port);
  const service = new OpencodeService({
    serve,
    ...(o.open ? { open: o.open } : {}),
    ...(o.popular ? { popular: o.popular } : {}),
    sleep: o.sleep ?? (async () => {}),
  });
  return { service, fake };
};
