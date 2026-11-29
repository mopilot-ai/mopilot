// A fake git and Bitbucket Cloud REST API for the Bitbucket provider's tests: answers by method and path, every request recorded with its auth header, a token in an in-memory store, no real Bitbucket or credentials.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { setFetch } = require('../../electron/platform/codeHost/rest.cjs');
const { setTokenStore } = require('../../electron/platform/codeHost/tokens.cjs');
const { forgetAnswers } = require('../../electron/platform/codeHost/bitbucket/read.cjs');

export const API = 'https://api.bitbucket.org/2.0';
export const REPO = '/repositories/acme/app';
export const URL = 'https://bitbucket.org/acme/app/pull-requests/7';
export const SHORT = '0123456789ab';
export const HEAD = '0123456789abcdef0123456789abcdef01234567';
export const MOVED = 'fedcba9876543210fedcba9876543210fedcba98';
export const ORIGIN = 'git@bitbucket.org:Acme/App.git';
export const TOKEN = 'ATATT-not-a-real-token-1234';
export const ME = '{11111111-1111-1111-1111-111111111111}';
export const REVIEWER = '{22222222-2222-2222-2222-222222222222}';
export const STRANGER = '{33333333-3333-3333-3333-333333333333}';

export type Reply = { status?: number; json?: unknown; text?: string; throws?: boolean };
type Route = unknown | ((req: { method: string; path: string; body: any }) => unknown);
type Answer = { ok: boolean; stdout: string; stderr: string };

export const ok = (stdout = ''): Answer => ({ ok: true, stdout, stderr: '' });
export const fail = (stderr: string): Answer => ({ ok: false, stdout: '', stderr });
/** A route's answer that is an HTTP error (or no answer), not a JSON body. */
export const status = (code: number, message = `HTTP ${code}`): Reply => ({ status: code, json: { type: 'error', error: { message } } });
export const unreachable: Reply = { throws: true };
const isReply = (v: unknown): v is Reply =>
  !!v && typeof v === 'object' && ('status' in (v as object) || 'throws' in (v as object) || 'text' in (v as object));

/** A pull request of acme/app as Bitbucket's REST API answers it. */
export const pr = (extra: Record<string, unknown> = {}) => ({
  type: 'pullrequest',
  id: 7,
  title: 'Add the thing',
  state: 'OPEN',
  draft: false,
  close_source_branch: true,
  links: { html: { href: 'https://bitbucket.org/Acme/App/pull-requests/7' } },
  source: { branch: { name: 'feature' }, commit: { hash: SHORT }, repository: { full_name: 'acme/app' } },
  destination: {
    branch: { name: 'main', default_merge_strategy: 'squash', merge_strategies: ['merge_commit', 'squash'] },
    commit: { hash: 'aaaaaaaaaaaa' },
    repository: { full_name: 'Acme/App' },
  },
  ...extra,
});

/** A page of a list endpoint. */
export const values = (list: unknown[], next?: string) => ({ values: list, pagelen: 50, ...(next ? { next } : {}) });
/** A list endpoint's first page, as the provider asks for it. */
export const first = (path: string) => `${path}${path.includes('?') ? '&' : '?'}pagelen=50`;

/** An in-memory token store holding `account` (null: nothing connected). */
export function connectAccount(account: { user?: string | null; token?: string } | null = {}) {
  const store = {
    get: (key: string) =>
      account && key === 'bitbucket.org'
        ? {
            provider: 'bitbucket',
            key,
            user: account.user === undefined ? 'me@example.com' : account.user,
            token: account.token ?? TOKEN,
            name: 'Me',
          }
        : null,
  };
  setTokenStore(store);
}

/**
 * `routes` answers by `"<METHOD> <path>"` or the path alone (any method), the path under the API with its query; an
 * unknown path is Bitbucket's 404. `git` answers git by its joined argv; origin is `origin` (null: none). Installs the
 * fake fetch and a connected account; `restore` puts back the real fetch.
 */
export function fakeBitbucket(routes: Record<string, Route> = {}, o: { origin?: string | null; git?: Record<string, Answer> } = {}) {
  const requests: { method: string; path: string; auth: string; body: any }[] = [];
  const calls: [string, string[]][] = [];
  const before = setFetch(async (url: string, init: any) => {
    assert.ok(url.startsWith(`${API}/`), url);
    assert.ok(init.signal instanceof AbortSignal);
    const path = url.slice(API.length);
    const method = init.method;
    const body = init.body === undefined ? undefined : JSON.parse(init.body);
    requests.push({ method, path, auth: init.headers.Authorization, body });
    const route = routes[`${method} ${path}`] ?? routes[path];
    const value = typeof route === 'function' ? (route as (r: any) => unknown)({ method, path, body }) : route;
    const reply: Reply = route === undefined ? status(404, 'Resource not found') : isReply(value) ? value : { json: value };
    if (reply.throws) throw new Error('getaddrinfo ENOTFOUND api.bitbucket.org');
    const code = reply.status ?? 200;
    const text = reply.text ?? (reply.json === undefined ? '' : JSON.stringify(reply.json));
    return { ok: code >= 200 && code < 300, status: code, text: async () => text };
  });
  connectAccount();
  // every fake starts with nothing kept from another test's answers
  forgetAnswers();
  const run = async (cmd: string, args: string[], opts: { cwd: string; timeout: number }) => {
    assert.ok(opts.timeout > 0);
    assert.equal(opts.cwd, '/w');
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
