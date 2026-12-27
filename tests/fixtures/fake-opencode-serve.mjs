// The fake opencode's own server (`serve --hostname … --port …`), for a profile with `serve: { delayMs }`: it forks a child, says it listens only after the delay, and never ends by itself.
import { spawn } from 'node:child_process';
import http from 'node:http';

export async function serveAsOpencode(profile, argv, log) {
  if (!profile.serve || argv[2] !== 'serve' || !argv.includes('--port')) return;
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  // as opencode's own: it runs on when nobody reads what it says any more
  process.stdout.on('error', () => {});
  log({ kind: 'serve', child: child.pid });
  await new Promise((resolve) => setTimeout(resolve, profile.serve.delayMs));
  const server = http.createServer((request, response) => {
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify(request.url === '/global/health' ? { version: '1.0.0' } : { all: [], connected: [], default: {} }));
  });
  server.listen(0, '127.0.0.1', () => {
    process.stdout.write(`opencode server listening on http://127.0.0.1:${server.address().port}\n`, () => log({ kind: 'listening' }));
  });
  // the agent's own protocol is never started: this process is the server
  await new Promise(() => {});
}
