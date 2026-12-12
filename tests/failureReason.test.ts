// shared/failureReason.mjs: every reason, from each harness's own signal (Codex's codexErrorInfo, Claude Code's assistant error) and from the words an ACP agent answers with.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { CLAUDE_USAGE_LIMIT_PREFIXES, FAILURE_REASONS, failurePhrase, failureReason, usageLimitFailure } from '../shared/failureReason.mjs';

const require = createRequire(import.meta.url);

test('malformed usage envelopes cannot promote opaque or non-text input into a quota error', () => {
  assert.equal(usageLimitFailure(undefined, undefined), false);
  assert.equal(usageLimitFailure(undefined, { error: { code: 'usage_limit_reached' } }), false);
  assert.equal(usageLimitFailure(undefined, 'HTTP 400 {not JSON}'), false);
});

type Case = [string, { signal?: unknown; message?: unknown; phase?: 'turn' | 'start' }, string];

const CODEX: Case[] = [
  ['usage limit', { signal: 'usageLimitExceeded', message: 'x' }, 'usage-limit'],
  ['overloaded', { signal: 'serverOverloaded' }, 'overload'],
  ['flex tier unavailable', { signal: 'flexUnavailable' }, 'overload'],
  ['server error', { signal: 'internalServerError' }, 'overload'],
  ['retries used up', { signal: { responseTooManyFailedAttempts: {} } }, 'overload'],
  ['a short rate limit', { signal: 'rateLimitExceeded' }, 'overload'],
  ['connection 429', { signal: { responseStreamConnectionFailed: { httpStatusCode: 429 } } }, 'overload'],
  ['connection 503', { signal: { httpConnectionFailed: { httpStatusCode: 503 } } }, 'overload'],
  ['connection 401', { signal: { httpConnectionFailed: { httpStatusCode: 401 } } }, 'signed-out'],
  [
    'a 403 names no sign-in: policy and region blocks answer it too',
    { signal: { httpConnectionFailed: { httpStatusCode: 403 } }, message: 'Authentication required' },
    'other',
  ],
  ['the signal word before the status: a used-up quota', { signal: { usageLimitExceeded: { httpStatusCode: 429 } } }, 'usage-limit'],
  ['the signal word before the status: a lapsed login', { signal: { unauthorized: { httpStatusCode: 403 } } }, 'signed-out'],
  ['the signal word before the status: a refusal', { signal: { cyberPolicy: { httpStatusCode: 500 } } }, 'other'],
  ['offline names no status', { signal: { httpConnectionFailed: { httpStatusCode: null } }, message: 'error sending request' }, 'other'],
  ['another status', { signal: { httpConnectionFailed: { httpStatusCode: 400 } }, message: 'bad' }, 'other'],
  ['unauthorized', { signal: 'unauthorized' }, 'signed-out'],
  ['a gone model, said in words', { signal: 'other', message: 'The model `gpt-5` does not exist' }, 'model-gone'],
  ['the user’s session budget', { signal: 'sessionBudgetExceeded', message: 'usage limit reached' }, 'other'],
  ['a full context', { signal: 'contextWindowExceeded' }, 'other'],
  ['a policy refusal', { signal: 'cyberPolicy' }, 'other'],
  ['a bad request', { signal: 'badRequest' }, 'other'],
  ['a start with no app-server', { message: 'spawn codex ENOENT', phase: 'start' }, 'will-not-start'],
  ['a handshake that took too long', { message: 'Codex took too long to start', phase: 'start' }, 'will-not-start'],
  ['a quit that may have followed the message', { message: 'codex app-server exited with code 1', phase: 'start' }, 'other'],
  ['a request that timed out', { message: 'turn/start timed out', phase: 'start' }, 'other'],
];

const CLAUDE: Case[] = [
  ['usage limit', { signal: 'rate_limit', message: "You've hit your limit · resets 3pm" }, 'usage-limit'],
  ['usage limit behind a wrapper', { signal: 'rate_limit', message: "API Error: You're out of extra usage" }, 'usage-limit'],
  ['a hard limit in other words', { signal: 'rate_limit', message: 'usage limit reached' }, 'usage-limit'],
  ['a short rate limit', { signal: 'rate_limit', message: 'API Error: 429 rate_limit_error' }, 'overload'],
  ['no credits', { signal: 'billing_error', message: 'Credit balance is too low' }, 'usage-limit'],
  ['overloaded', { signal: 'overloaded' }, 'overload'],
  ['server error', { signal: 'server_error' }, 'overload'],
  ['lapsed login', { signal: 'authentication_failed' }, 'signed-out'],
  ['organization refusal', { signal: 'oauth_org_not_allowed' }, 'signed-out'],
  ['account on hold', { signal: 'account_on_hold' }, 'signed-out'],
  ['verification', { signal: 'verification_required' }, 'signed-out'],
  ['cloud credential', { signal: 'cloud_credential_error' }, 'signed-out'],
  ['gone model', { signal: 'model_not_found' }, 'model-gone'],
  ['an unknown error that reads as overload', { signal: 'unknown', message: 'API Error: 529 {"type":"overloaded_error"}' }, 'overload'],
  [
    'an invalid request naming the model',
    { signal: 'invalid_request', message: "There's an issue with the selected model (x)." },
    'model-gone',
  ],
  ['a cut-off reply', { signal: 'max_output_tokens', message: 'overloaded' }, 'other'],
  ['an error nobody words', { signal: 'unknown', message: 'Something went wrong' }, 'other'],
  ['a start with no CLI', { message: 'Claude Code native binary not found at /x/claude', phase: 'start' }, 'will-not-start'],
  [
    'a CLI that would not spawn',
    { message: 'Failed to spawn Claude Code process: spawn /Applications/My Apps/claude EACCES', phase: 'start' },
    'will-not-start',
  ],
  ['a deleted attachment', { message: "ENOENT: no such file or directory, open '/tmp/shot.png'", phase: 'start' }, 'other'],
  ['an unreadable attachment', { message: "EACCES: permission denied, open '/tmp/shot.png'", phase: 'start' }, 'other'],
  [
    'a switch that failed on the folder',
    { message: "Couldn't start Claude Code: ENOENT: no such file or directory, stat '/gone'", phase: 'start' },
    'other',
  ],
  [
    'a deleted chat folder',
    { message: 'This chat’s folder no longer exists: "/gone". Restore the folder, or continue in a new chat.', phase: 'start' },
    'other',
  ],
];

const ACP: Case[] = [
  ['opencode usage', { message: '5-hour usage limit reached' }, 'usage-limit'],
  ['quota', { message: 'You have exceeded your current quota' }, 'usage-limit'],
  ['rate limit', { message: '429 Too Many Requests' }, 'overload'],
  ['overload', { message: 'The model is overloaded. Please try again later.' }, 'overload'],
  ['gateway', { message: 'upstream returned 502 Bad Gateway' }, 'overload'],
  ['unavailable', { message: '503 Service Unavailable' }, 'overload'],
  ['sign in', { message: 'Authentication required' }, 'signed-out'],
  ['bad key', { message: 'invalid api key' }, 'signed-out'],
  ['refused organization', { message: 'oauth_not_allowed_for_organization' }, 'signed-out'],
  ['gone model', { message: 'model gemini-1 not found' }, 'model-gone'],
  ['no such model', { message: 'Unknown model: foo' }, 'model-gone'],
  ['context', { message: 'prompt is too long' }, 'other'],
  ['missing binary at a start', { message: "Couldn't start Kimi: spawn kimi ENOENT", phase: 'start' }, 'will-not-start'],
  ['a handshake that never came', { message: 'initialize timed out', phase: 'start' }, 'will-not-start'],
  ['an agent that quit during its handshake', { message: 'Goose didn’t start: goose exited (1)', phase: 'start' }, 'will-not-start'],
  ['a hook’s missing command', { message: 'pre-send hook: command not found', phase: 'start' }, 'other'],
  ['a tool naming a missing file mid-turn', { message: 'ENOENT: no such file' }, 'other'],
  ['a start refused for another reason', { message: 'Voice conversation is still active', phase: 'start' }, 'other'],
  ['nothing said', { message: null }, 'other'],
  ['a signal that is no word', { signal: 7 }, 'other'],
];

for (const [harness, cases] of [
  ['Codex', CODEX],
  ['Claude Code', CLAUDE],
  ['ACP', ACP],
] as const)
  test(`${harness} failures are read as their reason`, () => {
    for (const [name, failure, reason] of cases) assert.equal(failureReason(failure), reason, `${harness}: ${name}`);
    for (const reason of FAILURE_REASONS)
      assert.ok(
        cases.some((c) => c[2] === reason),
        `${harness} covers ${reason}`,
      );
  });

test('the Claude Code usage-limit strings are the Agent SDK’s own', async () => {
  const sdk = await import(require.resolve('@anthropic-ai/claude-agent-sdk'));
  assert.deepEqual([...CLAUDE_USAGE_LIMIT_PREFIXES], [...sdk.USAGE_LIMIT_ERROR_PREFIXES]);
  for (const prefix of CLAUDE_USAGE_LIMIT_PREFIXES)
    assert.equal(failureReason({ signal: 'rate_limit', message: `${prefix} · resets soon` }), 'usage-limit', prefix);
});

test('each reason has its words, and an unknown one a plain one', () => {
  assert.equal(failurePhrase('Codex', 'overload'), 'Codex is overloaded');
  assert.equal(failurePhrase('Codex', 'near-limit'), 'Codex is nearly at its usage limit');
  assert.equal(failurePhrase('Codex', 'nonsense'), 'Codex couldn’t answer');
});
