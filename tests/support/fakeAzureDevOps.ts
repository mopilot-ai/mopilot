// A fake git and Azure DevOps REST API for the Azure DevOps provider's tests: answers by method and path under dev.azure.com/<org> (the API version stripped), every request recorded with its auth header, a token in an in-memory store, no real service or credentials.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { setFetch } = require('../../electron/platform/codeHost/rest.cjs');
const { setTokenStore } = require('../../electron/platform/codeHost/tokens.cjs');
const { forgetAnswers } = require('../../electron/platform/codeHost/azureDevOps/read.cjs');

export const ORG = 'contoso';
export const BASE = `https://dev.azure.com/${ORG}/`;
export const REPO = 'my%20project/_apis/git/repositories/web';
export const URL = 'https://dev.azure.com/contoso/my%20project/_git/web/pullrequest/7';
export const HEAD = '0123456789abcdef0123456789abcdef01234567';
export const MOVED = 'fedcba9876543210fedcba9876543210fedcba98';
export const ORIGIN = 'https://contoso@dev.azure.com/contoso/My%20Project/_git/Web';
export const TOKEN = 'not-a-real-azure-pat-1234';
export const PROJECT_ID = 'p-1';
export const EVALUATIONS = `my%20project/_apis/policy/evaluations?artifactId=${encodeURIComponent(`vstfs:///CodeReview/CodeReviewId/${PROJECT_ID}/7`)}`;

export type Reply = { status?: number; json?: unknown; text?: string; throws?: boolean };
type Route = unknown | ((req: { method: string; path: string; body: any }) => unknown);
type Answer = { ok: boolean; stdout: string; stderr: string };

export const ok = (stdout = ''): Answer => ({ ok: true, stdout, stderr: '' });
export const fail = (stderr: string): Answer => ({ ok: false, stdout: '', stderr });
/** A route's answer that is an HTTP error, not a JSON body. */
export const status = (code: number, message = `HTTP ${code}`): Reply => ({ status: code, json: { message } });
export const unreachable: Reply = { throws: true };
/** A reply, not a body: a numeric status, a thrown call or a raw text (a pull request's own `status` is a word). */
const isReply = (v: unknown): v is Reply =>
  !!v && typeof v === 'object' && (typeof (v as Reply).status === 'number' || 'throws' in (v as object) || 'text' in (v as object));

/** A pull request of contoso/My Project/web as Azure DevOps's REST API answers it. */
export const pr = (extra: Record<string, unknown> = {}) => ({
  pullRequestId: 7,
  title: 'Add the thing',
  status: 'active',
  isDraft: false,
  sourceRefName: 'refs/heads/feature',
  targetRefName: 'refs/heads/main',
  lastMergeSourceCommit: { commitId: HEAD },
  mergeStatus: 'succeeded',
  repository: { id: 'r-1', name: 'Web', project: { id: PROJECT_ID, name: 'My Project' } },
  labels: [],
  ...extra,
});
/** A policy evaluation. */
export const evaluation = (type: string, status: string, extra: Record<string, unknown> = {}) => ({
  evaluationId: `${type}-${status}`,
  status,
  configuration: { isEnabled: true, isBlocking: true, type: { displayName: type }, settings: {}, ...extra },
});
export const list = (value: unknown[]) => ({ value, count: value.length });

/** An in-memory token store holding a token for organization `org` (null: nothing connected). */
export function connectOrg(org: string | null = ORG) {
  setTokenStore({
    get: (key: string) =>
      org && key === `dev.azure.com/${org}` ? { provider: 'azureDevOps', key, user: null, token: TOKEN, name: 'Me' } : null,
  });
}

/**
 * `routes` answers by `"<METHOD> <path>"` or the path alone, the path under dev.azure.com/<org>/ with its query and
 * without the API version; an unknown path is a 404. `git` answers git by its joined argv; origin is `origin` (null:
 * none). Installs the fake fetch and a connected organization; `restore` puts back the real fetch.
 */
export function fakeAzure(routes: Record<string, Route> = {}, o: { origin?: string | null; git?: Record<string, Answer> } = {}) {
  const requests: { method: string; path: string; auth: string; body: any; version: string }[] = [];
  const calls: [string, string[]][] = [];
  const before = setFetch(async (url: string, init: any) => {
    assert.ok(url.startsWith(BASE), url);
    const version = /[?&](api-version=[\w.-]+)$/.exec(url)?.[1] ?? '';
    assert.ok(version, `no api-version: ${url}`);
    const path = url.slice(BASE.length).replace(/[?&]api-version=[\w.-]+$/, '');
    const method = init.method;
    const body = init.body === undefined ? undefined : JSON.parse(init.body);
    requests.push({ method, path, auth: init.headers.Authorization, body, version });
    // a pull request has one iteration, and no policies, unless a test says otherwise
    const fallback = /\/pullRequests\/\d+\/iterations$/.test(path)
      ? list([{ id: 1 }])
      : path.includes('/_apis/policy/evaluations?')
        ? list([])
        : undefined;
    const route = `${method} ${path}` in routes ? routes[`${method} ${path}`] : path in routes ? routes[path] : fallback;
    const value = typeof route === 'function' ? (route as (r: any) => unknown)({ method, path, body }) : route;
    const reply: Reply = route === undefined ? status(404, 'TF401019: not found') : isReply(value) ? value : { json: value };
    if (reply.throws) throw new Error('getaddrinfo ENOTFOUND dev.azure.com');
    const code = reply.status ?? 200;
    const text = reply.text ?? (reply.json === undefined ? '' : JSON.stringify(reply.json));
    return { ok: code >= 200 && code < 300, status: code, text: async () => text };
  });
  connectOrg();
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
