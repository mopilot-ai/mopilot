// src/store/terminalRestart.ts: the toast after an account switch and what its button says when a restart fails.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { stubStore } from './support/stubs.ts';
import { installNativeStub } from './support/ports/native.ts';

const said: { text: string; kind?: string; opts?: any }[] = [];
stubStore({ toast: (text: string, kind?: string, opts?: any) => said.push({ text, kind, opts }) });
let old: any = { count: 0, working: 0, startOver: 0 };
let result: any = { restarted: 1, error: null };
const asked: string[] = [];
installNativeStub({
  terminalChats: {
    oldAccount: async () => {
      if (old instanceof Error) throw old;
      return old;
    },
    restartOnAccount: async (agent: string) => {
      asked.push(agent);
      if (result instanceof Error) throw result;
      return result;
    },
  },
});
const { offerTerminalRestart } = await import('../src/store/terminalRestart.ts');
// the bridge's types, with nothing to run
await import('../src/lib/native/terminalChats.ts');
const settled = () => new Promise((r) => setTimeout(r, 0));

test('the toast counts the old terminals, and its button restarts them', async () => {
  await offerTerminalRestart('codex');
  old = new Error('no main');
  await offerTerminalRestart('codex');
  assert.equal(said.length, 0);
  old = { count: 3, working: 1, startOver: 1 };
  await offerTerminalRestart('claude');
  assert.equal(said[0].text, '3 Claude Code terminals still use the old account. 1 will start over.');
  assert.equal(said[0].opts.action.label, 'Restart all (3)');
  assert.ok(said[0].opts.duration >= 15000);
  old = { count: 1, working: 1, startOver: 0 };
  await offerTerminalRestart('codex');
  assert.equal(said[1].text, '1 Codex terminal still uses the old account. 1 is still working.');
  assert.equal(said[1].opts.action.label, 'Restart');
  old = { count: 2, working: 2, startOver: 0 };
  await offerTerminalRestart('codex');
  assert.match(said[2].text, / 2 are still working\.$/);
  old = { count: 1, working: 0, startOver: 0 };
  await offerTerminalRestart('codex');
  assert.equal(said[3].text, '1 Codex terminal still uses the old account.');
  said.length = 0;
  old = { count: 1, working: 0, startOver: 0 };
  await offerTerminalRestart('codex');
  const click = async () => {
    said[0].opts.action.run();
    await settled();
  };
  await click();
  assert.equal(said.length, 1);
  result = { restarted: 0, error: "Codex couldn't start: ENOENT" };
  await click();
  assert.equal(said[1].text, "Couldn't restart the terminal: Codex couldn't start: ENOENT");
  result = new Error('gone');
  await click();
  assert.equal(said[2].text, "Couldn't restart the terminal: gone");
  assert.deepEqual(asked, ['codex', 'codex', 'codex']);
});
