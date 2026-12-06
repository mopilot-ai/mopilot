// The native XCTest build's version-pinned Expo workaround only changes the synchronous slot handoff.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { type TestContext, test } from 'node:test';
import { patchExpoJsiForXCTest } from './e2e/fixtures/phone-native-expo-jsi.mjs';

const source = `before
private func withEncodedValue(
  _ body: (borrowing facebook.jsi.Value) -> Void
) {
  try withUnsafeTemporaryAllocation(of: facebook.jsi.Value.self, capacity: 1) { buffer in
    nonisolated(unsafe) let slot = buffer.baseAddress!
    expo.emplaceUndefined(slot)
    defer { expo.destroyValues(slot, 1) }
    try runtime._withUnsafeGuaranteedRef { runtime in
      try JavaScriptActor.assumeIsolated {
        try encode(JavaScriptValue.Slot(slot), runtime)
      }
    }
    body(slot.pointee)
  }
}
after
`;

function project(t: TestContext, version: string, swift = source) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'expo-jsi-xctest-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dep = path.join(root, 'node_modules', 'expo-modules-jsi');
  const file = path.join(dep, 'apple/Sources/ExpoModulesJSI/Runtime/Values/JavaScriptObject.swift');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(path.join(dep, 'package.json'), JSON.stringify({ version }));
  fs.writeFileSync(file, swift);
  return { root, read: () => fs.readFileSync(file, 'utf8') };
}

test('the locked Expo version captures a scalar only during the actor check and can be prepared twice', (t) => {
  const p = project(t, '58.0.21');
  assert.equal(patchExpoJsiForXCTest(p.root), true);
  const changed = p.read();
  assert.match(changed, /slotAddress = UInt\(bitPattern: slot\)/);
  assert.match(changed, /assumeIsolated \{\n\s+let slot = UnsafeMutablePointer<facebook.jsi.Value>\(bitPattern: slotAddress\)!/);
  assert.match(changed, /defer \{ expo.destroyValues\(slot, 1\) \}/);
  assert.match(changed, /body\(slot.pointee\)/);
  assert.equal(patchExpoJsiForXCTest(p.root), false);
  assert.equal(p.read(), changed);
});

test('new versions are untouched and an unexpected locked source fails without writing', (t) => {
  const next = project(t, '58.0.24');
  assert.equal(patchExpoJsiForXCTest(next.root), false);
  assert.equal(next.read(), source);
  const unexpected = project(t, '58.0.21', 'private func unexpected() {}');
  assert.throws(() => patchExpoJsiForXCTest(unexpected.root), /no longer matches/);
  assert.equal(unexpected.read(), 'private func unexpected() {}');
});
