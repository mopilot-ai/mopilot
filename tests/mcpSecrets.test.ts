// shared/mcpSecrets.mjs: what in an MCP server's address, command line or error output looks like a key, and how each
// is hidden once saved — an address without its query, a command with a key's value masked, an error line with keys
// hidden. Used by the gateway (what a row carries) and the Add form (the "keep it apart" offer).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MASK,
  looksLikeKeyName,
  looksLikeKeyValue,
  addressOf,
  keyInAddress,
  withoutParam,
  hideKeysInArgs,
  maskedLine,
  hideKeysInText,
} from '../shared/mcpSecrets.mjs';

test('looksLikeKeyName/looksLikeKeyValue: a name that says key/token/secret/password/auth/credential/sig, or a value shaped like a vendor key or a long token', () => {
  assert.ok(looksLikeKeyName('api_key'));
  assert.ok(looksLikeKeyName('Authorization'));
  assert.ok(looksLikeKeyName('sig'));
  assert.equal(looksLikeKeyName('name'), false);
  assert.ok(looksLikeKeyValue('sk-abcdefghijklmnop'));
  assert.ok(looksLikeKeyValue('ghp_abcdefghijklmnopqrstuvwx'));
  assert.ok(looksLikeKeyValue('A'.repeat(32)));
  assert.equal(looksLikeKeyValue('short'), false);
});

test('addressOf: strips user info, query and fragment; an address that is not a URL is cut at its first ? or #', () => {
  assert.equal(addressOf('https://u:p@team.example/mcp?api_key=x#frag'), 'https://team.example/mcp');
  assert.equal(addressOf('not a url?x=1'), 'not a url');
  assert.equal(addressOf('not a url'), 'not a url');
});

test('keyInAddress: the first query parameter whose name or value looks like a key, or null for none or an unparseable address', () => {
  assert.deepEqual(keyInAddress('https://a.example/mcp?api_key=SECRET123VALUEHERE'), { param: 'api_key', value: 'SECRET123VALUEHERE' });
  assert.deepEqual(keyInAddress('https://a.example/mcp?region=eu'), null);
  assert.equal(keyInAddress('not a url'), null);
  // an empty value is never a key
  assert.deepEqual(keyInAddress('https://a.example/mcp?token=&region=eu'), null);
});

test('withoutParam: drops one query parameter; an unparseable address is returned as given', () => {
  assert.equal(withoutParam('https://a.example/mcp?api_key=x&region=eu', 'api_key'), 'https://a.example/mcp?region=eu');
  assert.equal(withoutParam('not a url', 'x'), 'not a url');
});

test('hideKeysInArgs: `--flag value` of a key flag, `NAME=value` of a key name, a bare vendor key, and an address are each hidden; other words are not', () => {
  assert.deepEqual(hideKeysInArgs(['--api-key', 'SECRET123VALUEHERE', '--region', 'eu']), ['--api-key', MASK, '--region', 'eu']);
  // the flag is at the end: nothing follows it to hide
  assert.deepEqual(hideKeysInArgs(['--api-key']), ['--api-key']);
  // the next word looks like another flag: it is not swallowed as the value
  assert.deepEqual(hideKeysInArgs(['--api-key', '--next']), ['--api-key', '--next']);
  assert.deepEqual(hideKeysInArgs(['TOKEN=abc123']), [`TOKEN=${MASK}`]);
  assert.deepEqual(hideKeysInArgs(['NAME=plain']), ['NAME=plain']);
  assert.deepEqual(hideKeysInArgs(['sk-abcdefghijklmnop']), [MASK]);
  assert.deepEqual(hideKeysInArgs(['-e', '0']), ['-e', '0']);
  assert.deepEqual(hideKeysInArgs(['https://a.example/mcp?api_key=SECRET123VALUEHERE']), ['https://a.example/mcp']);
  assert.deepEqual(hideKeysInArgs(['https://a.example/mcp']), ['https://a.example/mcp']);
});

test('maskedLine: the whole command line, a key hidden, re-quoted; the mask itself is never quoted', () => {
  assert.equal(
    maskedLine({ command: 'npx', args: ['-y', 'server', '--api-key', 'SECRET123VALUEHERE'] }),
    `npx -y server --api-key ${MASK}`,
  );
  assert.equal(maskedLine({ command: 'it', args: ["'s"] }), "it ''\\''s'");
});

test("hideKeysInText: a bearer/basic header, a key=value or key: value pair, a bare address and a bare vendor key are each hidden in a line of a server's own words", () => {
  // "Authorization" itself looks like a key name, so both the bearer mask and the name=value mask apply in turn
  assert.equal(hideKeysInText('Authorization: Bearer sk-abcdefghijklmnop'), `Authorization: ${MASK} ${MASK}`);
  assert.equal(hideKeysInText('api_key=SECRET123VALUEHERE failed'), `api_key=${MASK} failed`);
  assert.equal(hideKeysInText('token: SECRET123VALUEHERE'), `token: ${MASK}`);
  assert.equal(hideKeysInText('see https://a.example/mcp?api_key=x for help'), 'see https://a.example/mcp for help');
  assert.equal(
    hideKeysInText('GET (HTTPS://a.example/mcp?x=1#y), then http://b.example/z?k=2.'),
    'GET (https://a.example/mcp), then http://b.example/z.',
  );
  assert.equal(hideKeysInText('leaked sk-abcdefghijklmnop in the log'), `leaked ${MASK} in the log`);
  assert.equal(hideKeysInText('a plain line with nothing to hide'), 'a plain line with nothing to hide');
});
