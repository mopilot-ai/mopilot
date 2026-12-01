// Which way a harness signs in (src/harness/acpLogin.ts): a method the agent handles itself over ACP authenticate is
// never replaced by the quirks' terminal login when the harness names a primary method (Antigravity), which stays the
// fallback; harnesses without one keep their terminal logins.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loginCommand, loginTerminal, signInChoices, terminalLogin } from '../src/harness/acpLogin.ts';

const GOOGLE = { id: 'oauth-personal', name: 'Log in with Google' };
const BUSINESS = { id: 'oauth-business', name: 'Log in with Gemini Enterprise' };
const KEY = { id: 'gemini-api-key', name: 'Gemini API key' };
const agy = (o: any = {}): any => ({
  id: 'antigravity',
  label: 'Antigravity',
  state: 'signin',
  reason: null,
  bin: '/Users/me/.local/bin/agy',
  version: '1.5.20',
  login: ['agy', 'acp', '--login'],
  signIn: { primary: 'oauth-personal' },
  authMethods: [BUSINESS, KEY, GOOGLE],
  ...o,
});

test('every method of a harness with a primary sign-in authenticates over ACP; the terminal login is the fallback', () => {
  for (const id of ['oauth-personal', 'oauth-business', 'gemini-api-key', null]) assert.equal(loginCommand(agy(), id), null, String(id));
  assert.deepEqual(terminalLogin(agy()), {
    command: ['/Users/me/.local/bin/agy', 'acp', '--login'],
    title: 'Antigravity login',
  });
  // the chat's recovery button takes the same way
  assert.equal(loginTerminal(agy()), null);
});

test("before the agent has said its methods, or with none, the quirks' terminal login stands in", () => {
  const bare = agy({ authMethods: [] });
  assert.deepEqual(loginCommand(bare, null), terminalLogin(bare));
  assert.deepEqual(loginTerminal(bare), terminalLogin(bare));
  assert.equal(terminalLogin(agy({ login: null })), null, 'the standalone server has none');
});

test('a method with a terminal of its own opens it, primary or not', () => {
  const typed = { id: 'term', name: 'Terminal', type: 'terminal', args: ['--login'] };
  const h = agy({ authMethods: [GOOGLE, typed] });
  assert.deepEqual(loginCommand(h, 'term'), { command: ['/Users/me/.local/bin/agy', '--login'], title: 'Antigravity login' });
  assert.equal(loginCommand(h, 'oauth-personal'), null);
});

test('a managed sign-in owner that is unavailable refuses the terminal fallback visibly, not the browser sign-in', () => {
  const h = agy({ authBin: null });
  assert.equal(loginCommand(h, 'oauth-personal'), null);
  assert.equal(terminalLogin(h)!.command, null);
  assert.match((terminalLogin(h) as any).reason, /Repair/);
});

test('a harness that names no primary sign-in keeps its terminal login for every method (Goose, opencode)', () => {
  const goose: any = { ...agy({ id: 'goose', label: 'Goose', bin: '/bin/goose', login: ['goose', 'configure'] }), signIn: undefined };
  goose.authMethods = [{ id: 'goose-provider', name: 'Provider' }];
  assert.deepEqual(loginCommand(goose, 'goose-provider'), { command: ['/bin/goose', 'configure'], title: 'Goose login' });
  assert.deepEqual(loginCommand(goose, null), { command: ['/bin/goose', 'configure'], title: 'Goose login' });
});

test('the choices: the named method first and alone, the others and the terminal login behind "Other ways to sign in"', () => {
  const c = signInChoices(agy());
  assert.equal(c.primary, GOOGLE);
  assert.deepEqual(c.others, [BUSINESS, KEY]);
  assert.equal(c.terminal, true);
  assert.equal(signInChoices(agy({ login: null })).terminal, false, 'no terminal login, no link to it');
  // the agent offers no method the quirks name, or the harness names none: every method is a peer
  for (const h of [agy({ signIn: { primary: 'gone' } }), agy({ signIn: undefined })]) {
    const flat = signInChoices(h);
    assert.equal(flat.primary, null);
    assert.deepEqual(flat.others, h.authMethods);
    assert.equal(flat.terminal, false);
  }
});
