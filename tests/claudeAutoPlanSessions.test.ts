// An Auto chat's Claude Code process runs on its subscription login whatever the key setting when its turn asks for the plan
// (harness/claude/own.cjs claudePlanLogin, sessions.cjs): no key, credits or cloud route reaches its CLI, its billing reads as
// the subscription, and the next send after the login stops qualifying (a limit, the preference off) restarts the idle CLI on
// the key. Run against a fake Agent SDK.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire, registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';
import { waitFor } from './support/waitFor.ts';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sage-claude-autoplan-'));
fs.writeFileSync(
  path.join(tmp, 'electron.cjs'),
  `module.exports = { app: { getPath: () => ${JSON.stringify(tmp)} }, safeStorage: { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from('enc:' + s), decryptString: (b) => String(b).slice(4) } };`,
);
fs.writeFileSync(
  path.join(tmp, 'sdk.mjs'),
  'export const query = (args) => globalThis.__fakeQuery(args);\nexport const getSessionMessages = async () => [];',
);
const fakes: Record<string, string> = { electron: 'electron.cjs', '@anthropic-ai/claude-agent-sdk': 'sdk.mjs' };
registerHooks({
  resolve(specifier, context, next) {
    if (fakes[specifier]) return { url: pathToFileURL(path.join(tmp, fakes[specifier])).href, shortCircuit: true };
    return next(specifier, context);
  },
});

const queries: { options: any; closed: boolean }[] = [];
(globalThis as any).__fakeQuery = ({ prompt, options }: { prompt: AsyncIterable<any>; options: any }) => {
  const out: any[] = [];
  let wake = () => {};
  const q = {
    options,
    closed: false,
    close() {
      q.closed = true;
      wake();
    },
    async interrupt() {},
    async setPermissionMode() {},
    async getSettings() {
      return { applied: {} };
    },
    async applyFlagSettings() {},
    async *[Symbol.asyncIterator]() {
      for (;;) {
        if (out.length) yield out.shift();
        else if (q.closed) return;
        else await new Promise<void>((r) => (wake = r));
      }
    },
  };
  (async () => {
    for await (const _m of prompt) {
      out.push({ type: 'result', subtype: 'success' });
      wake();
    }
  })();
  queries.push(q);
  return q;
};

const claude = createRequire(import.meta.url)('../electron/harness/claude/index.cjs').createClaudeHarness();
claude.timing.retireMs = 50;
const handlers = new Map<string, (...a: any[]) => any>();
const events: any[] = [];
claude.register(
  { handle: (name: string, fn: (...a: any[]) => any) => handlers.set(name, fn) },
  (channel: string, evt: any) => channel === 'claude:event' && events.push(evt),
);
const call = (name: string, ...args: any[]) => handlers.get(name)!({}, ...args);
const results = (key: string) => events.filter((e) => e.key === key && e.kind === 'message' && e.msg.type === 'result');
const opts = (sessionId: string, account: string, plan?: boolean) => ({
  bin: process.execPath,
  sessionId,
  resume: true,
  cwd: tmp,
  account,
  ...(plan === undefined ? {} : { plan }),
});
const msg = (text: string) => ({ role: 'user', content: text });

test('an Auto chat runs on its subscription login under an API key, and goes back to the key once it no longer qualifies', async () => {
  await call('claude:setApiKey', 'sk-ant-auto1');
  assert.equal(claude.turnApi.autoPlanPaid(), true);
  const key = 'claude:auto';
  const before = queries.length;
  await claude.send(key, opts('auto', 'b1', true), msg('one'));
  await waitFor(() => results(key).length === 1, 'the reply on the plan');
  const onPlan = queries[before].options.env;
  assert.notEqual(onPlan.ANTHROPIC_API_KEY, 'sk-ant-auto1', 'no key reaches a session on the plan');
  assert.doesNotMatch(String(onPlan.CLAUDE_CONFIG_DIR ?? ''), /key-apiKey$/);
  // its messages are a login's, so a limit it reports is put on that login
  assert.equal(results(key)[0].login, true);
  assert.equal(claude.billingSig(true), 'subscription');

  // the same login, still the plan, and a send that says nothing of it (a steer's path): the CLI is kept
  await claude.send(key, opts('auto', 'b1', true), msg('two'));
  await waitFor(() => results(key).length === 2, 'the second reply');
  await claude.send(key, opts('auto', 'b1'), msg('two and a half'));
  await waitFor(() => results(key).length === 3, 'the reply to a send without the plan named');
  assert.equal(queries.length - before, 1);
  // a key change restarts idle CLIs on the key, never one on the plan
  await call('claude:setApiKey', 'sk-ant-auto2');
  assert.equal(queries[before].closed, false);

  // the login reached its limit (or the preference was turned off): the next send restarts the idle CLI on the key
  await claude.send(key, opts('auto', 'b1', false), msg('three'));
  await waitFor(() => results(key).length === 4, 'the reply on the key');
  assert.equal(queries.length - before, 2);
  assert.ok(queries[before].closed);
  assert.equal(queries[before + 1].options.env.ANTHROPIC_API_KEY, 'sk-ant-auto2');
  assert.equal(results(key)[3].login, false);
  await call('claude:control', key, 'close');
});

test('MoPilot credits and an opted-in cloud account are paid per use; a plan session gets neither', async () => {
  claude.setGatewayKeyProvider(() => 'mpk_auto');
  await call('claude:setAuthMode', 'mopilot');
  assert.equal(claude.turnApi.autoPlanPaid(), true);
  assert.equal(claude.cleanEnv(undefined, true).ANTHROPIC_AUTH_TOKEN, undefined);
  await call('claude:setAuthMode', 'subscription');
  assert.equal(claude.turnApi.autoPlanPaid(), false);

  process.env.CLAUDE_CODE_USE_BEDROCK = '1';
  claude.scrubProcessEnv();
  try {
    await call('claude:setCloudEnv', true);
    assert.equal(claude.turnApi.autoPlanPaid(), true);
    assert.equal(claude.cleanEnv().CLAUDE_CODE_USE_BEDROCK, '1');
    assert.equal(claude.cleanEnv(undefined, true).CLAUDE_CODE_USE_BEDROCK, undefined, 'the plan session is not routed to the cloud');
  } finally {
    await call('claude:setCloudEnv', false);
  }
});
