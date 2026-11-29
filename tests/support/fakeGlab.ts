// A fake git and GitLab CLI for the GitLab provider's tests: `glab api` answers by method and endpoint, every call recorded, no real GitLab or credentials.
import assert from 'node:assert/strict';

export type Answer = { ok: boolean; stdout: string; stderr: string };
type Route = Answer | unknown | ((args: string[]) => Answer | unknown);

export const PROJECT = 'projects/grp%2Fsub%2Fapp';
export const URL = 'https://gitlab.com/grp/sub/app/-/merge_requests/7';
export const HEAD = '0123456789abcdef0123456789abcdef01234567';
export const MOVED = 'fedcba9876543210fedcba9876543210fedcba98';
export const ORIGIN = 'git@gitlab.com:Grp/Sub/App.git';

export const ok = (value: unknown): Answer => ({ ok: true, stdout: typeof value === 'string' ? value : JSON.stringify(value), stderr: '' });
export const fail = (stderr: string, stdout = ''): Answer => ({ ok: false, stdout, stderr });
const isAnswer = (v: unknown): v is Answer =>
  !!v && typeof v === 'object' && typeof (v as Answer).ok === 'boolean' && typeof (v as Answer).stdout === 'string';

/** A merge request of grp/sub/app as GitLab's REST API answers it. */
export const mr = (extra: Record<string, unknown> = {}) => ({
  iid: 7,
  web_url: URL,
  title: 'Add the thing',
  state: 'opened',
  source_branch: 'feature',
  target_branch: 'main',
  source_project_id: 1,
  target_project_id: 1,
  sha: HEAD,
  has_conflicts: false,
  detailed_merge_status: 'mergeable',
  draft: false,
  head_pipeline: { id: 50, status: 'success' },
  labels: [],
  merge_when_pipeline_succeeds: false,
  ...extra,
});

/** A pipeline job. */
export const job = (extra: Record<string, unknown> = {}) => ({
  id: 1,
  name: 'unit',
  status: 'success',
  allow_failure: false,
  finished_at: '2026-11-27T00:00:00Z',
  ...extra,
});

/** The first page of a list endpoint, as the provider asks for it. */
export const page = (endpoint: string, n = 1) => `${endpoint}${endpoint.includes('?') ? '&' : '?'}per_page=100&page=${n}`;

/**
 * `routes` answers `glab api` by `"<METHOD> <endpoint>"` or by the endpoint alone (any method); an unknown endpoint is
 * GitLab's 404. `git` answers git by its joined argv; origin is `origin` (null: none).
 */
export function fakeGlab(routes: Record<string, Route> = {}, o: { origin?: string | null; git?: Record<string, Answer> } = {}) {
  const calls: [string, string[]][] = [];
  const run = async (cmd: string, args: string[], opts: { cwd: string; timeout: number }) => {
    assert.ok(opts.timeout > 0);
    assert.equal(opts.cwd, '/w');
    calls.push([cmd, args]);
    if (cmd === 'git') {
      const key = args.join(' ');
      if (key === 'remote get-url origin') {
        const origin = o.origin === undefined ? ORIGIN : o.origin;
        return origin === null ? fail('No such remote') : ok(`${origin}\n`);
      }
      return o.git?.[key] ?? ok('');
    }
    assert.equal(cmd, 'glab');
    assert.equal(args[0], 'api');
    assert.deepEqual(args.slice(2, 4), ['--hostname', 'gitlab.com']);
    const endpoint = args[1];
    const at = args.indexOf('--method');
    const method = at === -1 ? 'GET' : args[at + 1];
    const route = routes[`${method} ${endpoint}`] ?? routes[endpoint];
    if (route === undefined) return fail('glab: 404 Not Found (HTTP 404)', '{"message":"404 Not found"}');
    const value = typeof route === 'function' ? (route as (a: string[]) => unknown)(args) : route;
    return isAnswer(value) ? value : ok(value);
  };
  const glab = () => calls.filter(([c]) => c === 'glab').map(([, a]) => a);
  const endpoints = () => glab().map((a) => a[1]);
  return { run, calls, glab, endpoints };
}
