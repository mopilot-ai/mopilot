// src/harness/signInCopy.ts: a method in the app's own verb, a sign-in failure in one short sentence, and a plan without the harness's name.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shortPlan, shortSignInError, signInName } from '../src/harness/signInCopy.ts';

const AGY =
  "Antigravity: Couldn't sign in: no Gemini Enterprise license found for this account; configure gcp.project and gcp.location in settings.json and try again. Sign in once with the Antigravity CLI on this machine (agy), or configure GEMINI_API_KEY or Application Default Credentials, then try again.";

test("a failure is the agent's first clause, without the harness's name or \"Couldn't sign in:\"", () => {
  assert.equal(shortSignInError(AGY, 'Antigravity'), 'No Gemini Enterprise license found for this account.');
  assert.equal(shortSignInError('Login was denied in the browser. Try again.', 'Goose'), 'Login was denied in the browser.');
  // a dot inside a word is not a sentence end
  assert.equal(shortSignInError('bad gcp.project value', 'X'), 'Bad gcp.project value.');
  assert.equal(shortSignInError('Goose: Couldnt sign in', 'Goose'), "Couldn't sign in.");
});

test('nothing left says it could not sign in; a long one is cut', () => {
  assert.equal(shortSignInError("Antigravity: Couldn't sign in:", 'Antigravity'), "Couldn't sign in.");
  assert.equal(shortSignInError('  ', 'X'), "Couldn't sign in.");
  const long = shortSignInError(`a ${'word '.repeat(40)}`, 'X');
  assert.ok(long.length <= 90 && long.endsWith('…'), long);
});

test('a plan loses the harness name and a trailing Quota or Plan', () => {
  assert.equal(shortPlan('Antigravity Starter Quota', 'Antigravity'), 'Antigravity Starter');
  assert.equal(shortPlan('Pro plan', 'Kimi'), 'Kimi Pro');
  assert.equal(shortPlan('Free', 'Kimi'), 'Kimi Free');
  assert.equal(shortPlan('Quota', 'Kimi'), 'Kimi Quota');
  assert.equal(shortPlan('Kimi Quota', 'Kimi'), 'Kimi Quota');
  // a plan that already leads with the product's first word is not prefixed again
  assert.equal(shortPlan('Opencode Starter Quota', 'OpenCode CLI'), 'Opencode Starter');
  // a name that is only spaces keeps what it was given
  assert.equal(shortPlan('  ', 'Kimi'), '');
});

test("signInName: every agent's method reads in the app's own verb; other names stay as the agent says them", () => {
  assert.equal(signInName('Log in with Google'), 'Sign in with Google');
  assert.equal(signInName('Login with Kimi'), 'Sign in with Kimi');
  assert.equal(signInName(' log in with Gemini Enterprise '), 'Sign in with Gemini Enterprise');
  assert.equal(signInName('Signin with GitHub'), 'Sign in with GitHub');
  assert.equal(signInName('Gemini API key'), 'Gemini API key');
  assert.equal(signInName('Loginless mode'), 'Loginless mode', 'a word that only starts like it is left alone');
});
