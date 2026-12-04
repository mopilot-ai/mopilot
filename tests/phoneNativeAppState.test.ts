// A native UI check that ends with the app still running says what it was doing (tests/e2e/fixtures/phone-native-app-state.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const { appState, STACK_LINES } = await import('./e2e/fixtures/phone-native-app-state.mjs');

test('a running app is told by its CPU use, state and the top of its call graph, bounded', () => {
  const calls: string[][] = [];
  const told = appState({
    udid: 'U-1',
    run: (bin: string, args: string[]) => {
      calls.push([bin, ...args]);
      if (bin === 'pgrep') return '4242\n';
      if (bin === 'ps') return ' 99.0 R\n';
      return ['header', 'Call graph:', ...Array.from({ length: 200 }, (_, i) => `frame ${i} ${'y'.repeat(300)}`)].join('\n');
    },
  }).split('\n');
  assert.equal(told[0], 'PHONE_APP_STATE cpu and state: 99.0 R');
  assert.equal(told[1], 'Call graph:');
  assert.equal(told.length, STACK_LINES + 1);
  assert.ok(told.every((line) => line.length <= 200));
  assert.match(calls[0]![3]!, /^Devices\/U-1\//);
  assert.deepEqual(calls[2], ['sample', '4242', '3', '-mayDie']);
});

test('a sample with no call graph is said so, without its header', () => {
  const told = appState({ udid: 'U', run: (bin: string) => (bin === 'sample' ? 'only line' : '1') });
  assert.equal(told, 'PHONE_APP_STATE cpu and state: 1\nno call graph in the sample');
});

test('no running app, or any failure to look, is said in a line and never thrown', () => {
  for (const thrown of [new Error('Command failed: pgrep\nmore'), 'gone']) {
    const told = appState({
      udid: 'U',
      run: () => {
        throw thrown;
      },
    });
    assert.match(told, /^PHONE_APP_STATE not available: (Command failed: pgrep|gone)$/);
  }
});

test('every native UI check reports the app before it takes the simulator down', () => {
  const specs = readdirSync('tests/e2e').filter((name) => /^(phone|mobile)-native-.*\.spec\.ts$/.test(name));
  assert.ok(specs.length >= 5);
  for (const name of specs) {
    const text = readFileSync(`tests/e2e/${name}`, 'utf8');
    assert.ok(text.indexOf('appState({ udid, run })') > 0, name);
    assert.ok(text.indexOf('appState({ udid, run })') < text.indexOf("'shutdown', udid"), name);
  }
});
