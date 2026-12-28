// What sweep-connections-rest.spec.ts stands on: scripted answers from main, a Jira over TLS, an OAuth MCP server and a server that starts only on the second try.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import type { Page } from '@playwright/test';
import type { Harness } from './app';

export const plain = (text: string) => ({ v: 1, enc: 'plain', data: Buffer.from(text).toString('base64') });

/** Main answers `channel` with each of `answers` in turn, then with its own handler again. `null`: the call fails. What the page sent is kept for standIpc.ts `sent`. */
export const script = (h: Harness, channel: string, answers: unknown[]) =>
  h.app.evaluate(
    ({ ipcMain }, { channel, answers }) => {
      const map = (ipcMain as unknown as { _invokeHandlers: Map<string, (...a: unknown[]) => unknown> })._invokeHandlers;
      const real = map.get(channel)!;
      const left = [...answers];
      map.set(channel, async (_event, ...sent) => {
        ((globalThis as any).__sent ??= []).push([channel, ...sent]);
        const next = left.shift();
        if (!left.length) map.set(channel, real);
        if (next === null) throw new Error('scripted failure');
        return next;
      });
    },
    { channel, answers },
  );
export const clipboard = (h: Harness) => h.app.evaluate(({ clipboard }) => clipboard.readText());
export const remote = (page: Page) => page.evaluate(() => (window as any).native.remoteSettings.state());
export const alwaysOn = (page: Page) => page.evaluate(() => (window as any).native.alwaysOn.get().then((s: any) => s.prefs));

/** A Jira that knows one person, over TLS with a certificate of its own (the app under test is told to take it). */
export async function startJira(ROOT: string) {
  const key = path.join(ROOT, 'jira.key');
  const cert = path.join(ROOT, 'jira.crt');
  const made = ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=127.0.0.1'];
  execFileSync('openssl', [...made, '-keyout', key, '-out', cert], { stdio: 'ignore' });
  const asked: string[] = [];
  const server = https.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, (req, res) => {
    asked.push(`${req.url} ${req.headers.authorization}`);
    // slow enough to see that the dialog waits
    setTimeout(() => res.end(JSON.stringify({ displayName: 'Ada' })), 1500);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return { server, asked, host: `127.0.0.1:${(server.address() as { port: number }).port}` };
}

/** An MCP server that asks for OAuth, with its authorization server on the same port. */
export async function startOAuth() {
  let url = '';
  const server = http.createServer((req, res) => {
    const at = new URL(req.url!, url);
    const json = (status: number, body: unknown, headers = {}) =>
      void res.writeHead(status, { 'content-type': 'application/json', ...headers }).end(JSON.stringify(body));
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      if (at.pathname.startsWith('/.well-known/oauth-protected-resource'))
        return json(200, { resource: `${url}/mcp`, authorization_servers: [url] });
      if (at.pathname === '/.well-known/oauth-authorization-server')
        return json(200, {
          issuer: url,
          authorization_endpoint: `${url}/authorize`,
          token_endpoint: `${url}/token`,
          registration_endpoint: `${url}/register`,
          response_types_supported: ['code'],
          code_challenge_methods_supported: ['S256'],
          token_endpoint_auth_methods_supported: ['none'],
        });
      if (at.pathname === '/register') return json(201, { ...JSON.parse(raw), client_id: 'e2e' });
      if (at.pathname === '/token') return json(200, { access_token: randomUUID(), token_type: 'Bearer', expires_in: 3600 });
      if (req.headers.authorization) {
        // signed in: the little an MCP client asks first
        const msg = req.method === 'POST' ? JSON.parse(raw) : {};
        if (msg.id === undefined) return void res.writeHead(req.method === 'POST' ? 202 : 405).end();
        const result =
          msg.method === 'initialize'
            ? { protocolVersion: msg.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'e2e', version: '1' } }
            : { tools: [] };
        return json(200, { jsonrpc: '2.0', id: msg.id, result });
      }
      json(401, {}, { 'www-authenticate': `Bearer resource_metadata="${url}/.well-known/oauth-protected-resource"` });
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  return { server, url };
}

export const account = (provider: string, key: string, name: string) =>
  plain(JSON.stringify({ provider, key, user: null, token: 'not-a-token', name }));

/** The notes server every MCP check here reaches. */
export const NOTES = path.join(__dirname, 'notes-mcp.mjs');
/** The notes server, once the file `flag` is there; before that it ends at once. */
export function flakyServer(root: string) {
  const flaky = path.join(root, 'flaky.mjs');
  const flag = path.join(root, 'ready');
  const lines = [
    "import fs from 'node:fs';",
    `if (!fs.existsSync(${JSON.stringify(flag)})) process.exit(1);`,
    `await import(${JSON.stringify(`file://${NOTES}`)});`,
  ];
  fs.writeFileSync(flaky, lines.join('\n'));
  return { flaky, flag };
}

/** The command lines of this runner's processes that name `what`, one a line. */
export function running(what: string) {
  try {
    return execFileSync('pgrep', ['-af', what.replaceAll('.', '\\.')], { encoding: 'utf8' });
  } catch {
    // pgrep answers 1 while nothing matches yet
    return '';
  }
}
