// A fake git and Gitea/Forgejo REST API for the Gitea provider's tests: answers by method and path on one host, every request recorded with its auth header, a token in an in-memory store, no real server or credentials.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { setFetch } = require('../../electron/platform/codeHost/rest.cjs');
const { setTokenStore } = require('../../electron/platform/codeHost/tokens.cjs');
const { forgetAnswers } = require('../../electron/platform/codeHost/gitea/read.cjs');

export const HOST = 'codeberg.org';
export const API = `https://${HOST}/api/v1`;
export const REPO = '/repos/acme/app';
export const URL = 'https://codeberg.org/acme/app/pulls/7';
export const HEAD = '0123456789abcdef0123456789abcdef01234567';
export const MOVED = 'fedcba9876543210fedcba9876543210fedcba98';
export const ORIGIN = 'git@codeberg.org:Acme/App.git';
export const TOKEN = 'not-a-real-gitea-token-1234';

export type Reply = { status?: number; json?: unknown; text?: string; throws?: boolean };
type Route = unknown | ((req: { method: string; path: string; body: any }) => unknown);
type Answer = { ok: boolean; stdout: string; stderr: string };

export const ok = (stdout = ''): Answer => ({ ok: true, stdout, stderr: '' });
export const fail = (stderr: string): Answer => ({ ok: false, stdout: '', stderr });
/** A route's answer that is an HTTP error, not a JSON body. */
export const status = (code: number, message = `HTTP ${code}`): Reply => ({ status: code, json: { message } });
export const unreachable: Reply = { throws: true };
const isReply = (v: unknown): v is Reply =>
  !!v && typeof v === 'object' && ('status' in (v as object) || 'throws' in (v as object) || 'text' in (v as object));

/** A pull request of acme/app as Gitea's REST API answers it. */
export const pr = (extra: Record<string, unknown> = {}) => ({
  number: 7,
  title: 'Add the thing',
  state: 'open',
  merged: false,
  draft: false,
  mergeable: true,
  html_url: 'https://codeberg.org/Acme/App/pulls/7',
  head: { ref: 'feature', sha: HEAD, repo: { full_name: 'acme/app' } },
  base: { ref: 'main', repo: { full_name: 'Acme/App' } },
  labels: [],
  ...extra,
});

/** The first page of a list endpoint, as the provider asks for it. */
export const page = (path: string, n = 1) => `${path}${path.includes('?') ? '&' : '?'}limit=50&page=${n}`;
/** The combined status of a commit, as the provider asks for it. */
export const combined = (sha: string, n = 1) => `${REPO}/commits/${sha}/status?limit=50&page=${n}`;

/** An in-memory token store holding a token for `host` (null: nothing connected). */
export function connectHost(host: string | null = HOST) {
  setTokenStore({
    get: (key: string) => (host && key === host ? { provider: 'gitea', key, user: null, token: TOKEN, name: 'Me' } : null),
  });
}

/**
 * `routes` answers by `"<METHOD> <path>"` or the path alone, the path under the host's API with its query; an unknown
 * path is a 404. `git` answers git by its joined argv; origin is `origin` (null: none). Installs the fake fetch and a
 * connected account; `restore` puts back the real fetch.
 */
export function fakeGitea(routes: Record<string, Route> = {}, o: { origin?: string | null; git?: Record<string, Answer> } = {}) {
  const requests: { method: string; path: string; auth: string; body: any }[] = [];
  const calls: [string, string[]][] = [];
  const before = setFetch(async (url: string, init: any) => {
    assert.ok(url.startsWith(`${API}/`), url);
    const path = url.slice(API.length);
    const method = init.method;
    const body = init.body === undefined ? undefined : JSON.parse(init.body);
    requests.push({ method, path, auth: init.headers.Authorization, body });
    const all: Record<string, Route> = { '/settings/api': { max_response_items: 50 }, ...routes };
    const route = all[`${method} ${path}`] ?? all[path];
    const value = typeof route === 'function' ? (route as (r: any) => unknown)({ method, path, body }) : route;
    const reply: Reply = route === undefined ? status(404, 'Not Found') : isReply(value) ? value : { json: value };
    if (reply.throws) throw new Error('getaddrinfo ENOTFOUND codeberg.org');
    const code = reply.status ?? 200;
    const text = reply.text ?? (reply.json === undefined ? '' : JSON.stringify(reply.json));
    return { ok: code >= 200 && code < 300, status: code, text: async () => text };
  });
  connectHost();
  forgetAnswers();
  const run = async (cmd: string, args: string[], opts: { cwd: string; timeout: number }) => {
    assert.ok(opts.timeout > 0);
    calls.push([cmd, args]);
    assert.equal(cmd, 'git');
    const key = args.join(' ');
    if (key === 'remote get-url origin') {
      const origin = o.origin === undefined ? ORIGIN : o.origin;
      return origin === null ? fail('No such remote') : ok(`${origin}\n`);
    }
    return o.git?.[key] ?? ok('');
  };
  const paths = () => requests.map((r) => `${r.method} ${r.path}`);
  return { run, calls, requests, paths, restore: () => setFetch(before) };
}
