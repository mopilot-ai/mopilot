// Every Expo module runs its async functions on one shared native queue: a call that waits there for a system service holds up the keychain, files and crypto of the whole app (#3644).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const lock = JSON.parse(readFileSync('mobile/package-lock.json', 'utf8')) as { packages: Record<string, { version: string }> };

/** Whether `version` is `least` or later, by its three numbers. */
export function atLeast(version: string, least: string): boolean {
  const [a, b] = [version, least].map((v) => v.split('.').map((n) => Number.parseInt(n, 10)));
  const i = a.findIndex((n, k) => n !== b[k]);
  return i < 0 || a[i] > b[i];
}

/** Lines of Swift or Objective-C that hold their thread until something else signals. */
export function blockingWaits(source: string): string[] {
  const wait =
    /\bDispatchSemaphore\b|\bdispatch_semaphore_(?:create|wait)\b|\bDispatchGroup\b|\bdispatch_group_wait\b|\.wait\((?:timeout|wallTimeout|\))/;
  return source.split('\n').filter((line) => wait.test(line.replace(/\/\/.*$/, '')));
}

function nativeSources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'Pods' || entry.name === 'node_modules' ? [] : nativeSources(path);
    return /\.(?:swift|mm?)$/.test(entry.name) ? [path] : [];
  });
}

test('expo-notifications is a version whose permission read does not block the shared queue', () => {
  const { version } = lock.packages['node_modules/expo-notifications'];
  assert.ok(atLeast(version, '58.1.12'), `expo-notifications ${version} waits for iOS on the queue the keychain uses; 58.1.12 does not`);
});

test('no native module of ours holds its thread for an answer', () => {
  const found = nativeSources('mobile/modules').flatMap((file) =>
    blockingWaits(readFileSync(file, 'utf8')).map((line) => `${file}: ${line.trim()}`),
  );
  assert.deepEqual(found, [], 'use an async function or a completion handler instead of waiting');
});

test('the checks tell a wait and an older version from the rest', () => {
  assert.deepEqual(
    blockingWaits('let gate = DispatchSemaphore(value: 0)\ngate.wait()\n// semaphore.wait() would block\nawait settings()'),
    ['let gate = DispatchSemaphore(value: 0)', 'gate.wait()'],
  );
  assert.equal(atLeast('58.1.7', '58.1.12'), false);
  assert.equal(atLeast('58.1.12', '58.1.12'), true);
  assert.equal(atLeast('58.2.0', '58.1.12'), true);
  assert.equal(atLeast('57.9.99', '58.1.12'), false);
});
