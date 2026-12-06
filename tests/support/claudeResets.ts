// Shared fixtures for the Claude reset-card contract tests: a fake login, Anthropic answers and a service harness.
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
export const {
  createClaudeResets,
  keychainService,
  keychainUser,
  parseCredential,
  normalizeStatus,
  clearsText,
} = require('../../electron/harness/claude/resets.cjs');

export const NOW = 1_800_000_000_000;
export const iso = (ms: number) => new Date(ms).toISOString();
export const credential = (patch: any = {}) => ({
  accessToken: 'token',
  expiresAt: NOW + 3_600_000,
  organizationUuid: 'org',
  ...patch,
});
export const accounts = (patch: any = {}) => ({
  get: (id: string) => (id === 'a' ? { id: 'a', loggedIn: true, authMethod: 'oauth' } : id === 'default' ? { id: 'default' } : null),
  dir: () => '/tmp/claude-a',
  configFile: () => '/tmp/claude-a/.claude.json',
  cachedPlan: () => null,
  ...patch,
});
export const response = (status: number, body?: unknown) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => {
    if (body === undefined) throw new SyntaxError('not json');
    return body;
  },
});
export const offersBody = (patch: any = {}) => ({
  cedar_ember: {
    eligible: true,
    at_limit: true,
    grants: [
      {
        id: 'g1',
        label: 'Full reset',
        type: 'full',
        resets_left: 2,
        ends_at: iso(NOW + 86_400_000),
        usable_now: true,
        use_requires_limit: false,
        clears: ['five_hour', 'seven_day'],
      },
    ],
    weekly_resets_at: iso(NOW + 172_800_000),
    ...patch,
  },
});

export function harness(patch: any = {}) {
  const calls: any[] = [];
  let current = NOW;
  const resets = createClaudeResets({
    accounts: patch.accounts ?? accounts(),
    now: () => current,
    home: '/home/test',
    env: patch.env ?? {},
    platform: patch.platform ?? 'linux',
    ...(patch.credential === null
      ? {}
      : {
          credential: patch.credential ?? (async () => ({ credential: credential(patch.credentialPatch) })),
        }),
    readFile:
      patch.readFile ??
      (async () => {
        throw Object.assign(new Error('missing'), { code: 'ENOENT' });
      }),
    execFile: patch.execFile,
    fetch: async (url: string, init: any) => {
      calls.push({ url, init, body: init?.body ? JSON.parse(init.body) : null });
      return patch.fetch ? patch.fetch(url, init, calls.length) : response(200, offersBody());
    },
  });
  return {
    resets,
    calls,
    get now() {
      return current;
    },
    set now(v: number) {
      current = v;
    },
  };
}
