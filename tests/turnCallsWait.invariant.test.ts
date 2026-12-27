// A call that starts while its chat's last turn still lets go of what it held is cut off, or loses the tab or the desktop it takes
// (#6503). So every way in that takes a turn's token for a call also waits for that let-go (turnTokens.cjs afterLetGo).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

export const GUARDS = ['electron/'];

const ROOT = path.join(import.meta.dirname, '..');

/** The code of a source file, without its comments. */
const codeOf = (file: string) => fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/^\s*(?:\/\/|\/?\*).*$/gm, '');

/** Whether the code takes a token for a call (`turns.issue(...)`, whatever holds the tokens). */
const takesToken = (code: string) => /\bturns(?:\(\))?\??\.issue\(/.test(code);
const waits = (code: string) => /\bturns(?:\(\))?\??\.afterLetGo\(/.test(code);

test('I: every way in that takes a turn token for a call waits for the let-go of the last turn', () => {
  const sources = fs.readdirSync(path.join(ROOT, 'electron'), { recursive: true, encoding: 'utf8' }).filter((f) => /\.[cm]js$/.test(f));
  const entries = sources.map((f) => path.join('electron', f)).filter((f) => takesToken(codeOf(f)));
  assert.deepEqual(
    entries.filter((f) => !waits(codeOf(f))),
    [],
    'run what the call does through turns.afterLetGo(chatId, () => ...)',
  );
  // the scan still sees both ways in there are
  for (const f of ['electron/capabilities/contract/registry.cjs', 'electron/capabilities/browser/iabBackend/backend.cjs'])
    assert.ok(entries.includes(f), `${f} takes no token any more: is the scan still right?`);
});

test('the scan tells a call that waits from one that does not', () => {
  const token = 'const token = turns.issue(chatId, thread);';
  assert.equal(takesToken(token), true);
  assert.equal(takesToken('this.turns()?.issue(chatId)'), true);
  assert.equal(takesToken('linear.issue(id); turns.current(token);'), false);
  assert.equal(waits(token), false);
  assert.equal(waits('this.turns.afterLetGo(chatId, () => act())'), true);
});
