// Why a connection to a computer did not come about: which reasons waiting fixes, and the few that end the link.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { REFRESH_SERVICE_UPDATE } from '../mobile/src/accountRecovery.ts';
import { ConnectionCancelled, isFinal, isTransient, NotJoined, Unreachable } from '../mobile/src/linkErrors.ts';

test('what is worth waiting for: an absent computer, a lost network, an account service that is down', () => {
  assert.equal(isTransient(new Unreachable('Computer is offline')), true);
  assert.equal(isTransient(new TypeError('Network request failed')), true);
  assert.equal(isTransient(new Error('relay connection failed')), true);
  assert.equal(isTransient(new Error('relay disconnected')), true);
  assert.equal(isTransient(new Error('Account service returned HTTP 503')), true);
  assert.equal(isTransient(new Error('Account service returned HTTP 401')), false);
  assert.equal(isTransient(new Error('Unknown pair')), false);
  assert.equal(isTransient('text'), false);
});

test('the phone being offline is worth waiting out, however the platform words it (a plain Error from the native fetch, not only a TypeError)', () => {
  for (const message of [
    'fetch failed: The Internet connection appears to be offline.',
    'fetch failed: The network connection was lost.',
    'fetch failed: The request timed out.',
    'fetch failed: A server with the specified hostname could not be found.',
    'fetch failed: Could not connect to the server.',
    'Network request failed',
  ])
    assert.equal(isTransient(new Error(message)), true, message);
  assert.equal(isTransient(new Error('fetch failed: The certificate for this server is invalid.')), false, 'a refusal is not a wait');
  assert.equal(isTransient(new Error('fetch failed')), true, 'a bare failure to reach the service');
});

test('the account service being slow or briefly down is worth waiting out', () => {
  const abort = Object.assign(new Error('The operation was aborted'), { name: 'AbortError' });
  assert.equal(isTransient(abort), true);
  assert.equal(isTransient(new Error('Aborted')), true);
  assert.equal(isTransient(new SyntaxError('Unexpected end of JSON input')), true);
  assert.equal(isTransient(new Error('relay acknowledgement timed out')), true);
  for (const status of [408, 425, 429, 502]) assert.equal(isTransient(new Error(`Account service returned HTTP ${status}`)), true);
  assert.equal(isTransient(new Error('Account service returned HTTP 403')), false);
});

test('only a refused sign-in or build ends the link; words nobody knows are tried again', () => {
  for (const message of [
    'sign in required',
    'account changed',
    'no relay token source',
    'invalid relay token response',
    REFRESH_SERVICE_UPDATE,
    'Account service returned HTTP 401',
  ])
    assert.equal(isFinal(new Error(message)), true, message);
  for (const message of [
    // a proxy or a firewall in between answers so, never the account service
    'Account service returned HTTP 403',
    'Account service returned HTTP 404',
    'Account service returned HTTP 407',
    'Account service returned HTTP 408',
    'Account service returned HTTP 425',
    'Account service returned HTTP 429',
    'Account service returned HTTP 503',
    'fetch failed: The certificate for this server is invalid.',
    'User interaction is not allowed.',
    'relay: forbidden',
  ])
    assert.equal(isFinal(new Error(message)), false, message);
  assert.equal(isFinal('sign in required'), false, 'only an error is read');
});

test('a newer connection and a removed computer are told apart from an absent one', () => {
  assert.equal(new ConnectionCancelled().message, 'Connection cancelled');
  assert.equal(isTransient(new ConnectionCancelled()), false);
  assert.equal(isTransient(new NotJoined('This computer was removed')), false);
  assert.equal(isTransient(new Unreachable('Computer is offline')), true);
});
