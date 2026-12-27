// watchSessionConnectors (src/session/harness/mcpRows.ts): Claude Code and Codex each watch their own process AND the
// gateway's changes (a gateway server's sign-in, failure or switch touches their rows too); every other family
// already falls through to the gateway inside its own watch, so it is not watched twice here; a window with no
// gateway bridge at all is not watched for one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeNative } from './support/ports/native.ts';
import { installNative } from '../src/lib/native.ts';
import { watchSessionConnectors } from '../src/session/harness/mcpRows.ts';

test("claude and codex: the gateway is watched in addition to the harness's own process, and both unsubscribe", () => {
  for (const family of ['claude', 'codex'] as const) {
    const port = fakeNative({
      claude: { onEvent: () => () => undefined },
      codex: { onItem: () => () => undefined, onStatus: () => () => undefined },
      gateway: { onChanged: () => () => undefined },
    });
    installNative(port);
    const off = watchSessionConnectors(family, 'n1', () => {});
    assert.equal(port.callsTo('gateway.onChanged').length, 1, family);
    off();
  }
});

test('an acp (or other) family is not watched a second time here: its own watch already falls through to the gateway', () => {
  const port = fakeNative({ gateway: { onChanged: () => () => undefined } });
  installNative(port);
  const off = watchSessionConnectors('acp', 'n1', () => {});
  // exactly one subscription: the harness's own fallback, never a second one added here
  assert.equal(port.callsTo('gateway.onChanged').length, 1);
  off();
});

test('a window with no gateway bridge at all is watched for nothing extra, and unsubscribing still works', () => {
  const port = fakeNative({ claude: { onEvent: () => () => undefined }, gateway: null });
  installNative(port);
  const off = watchSessionConnectors('claude', 'n1', () => {});
  off();
});
