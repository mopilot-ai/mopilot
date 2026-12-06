// Applies the Expo 58 Swift 6.2 compiler workaround only to the scratch iOS test dependency.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const FILE = 'apple/Sources/ExpoModulesJSI/Runtime/Values/JavaScriptObject.swift';
const SLOT = '    nonisolated(unsafe) let slot = buffer.baseAddress!\n    expo.emplaceUndefined(slot)';
const ENCODE = '      try JavaScriptActor.assumeIsolated {\n        try encode(JavaScriptValue.Slot(slot), runtime)';

/** Swift 6.2 rejects capturing an unsafe pointer here. Pass its address through the same synchronous actor check instead.
 * See https://github.com/expo/expo/issues/52754. This does not extend the temporary allocation past the call. */
export function patchExpoJsiForXCTest(project) {
  const dependency = path.join(project, 'node_modules', 'expo-modules-jsi');
  const manifest = JSON.parse(readFileSync(path.join(dependency, 'package.json'), 'utf8'));
  if (manifest.version !== '58.0.21') return false;
  const file = path.join(dependency, FILE);
  const source = readFileSync(file, 'utf8');
  const at = source.indexOf('private func withEncodedValue(');
  const body = at < 0 ? '' : source.slice(at);
  if (body.includes('let slotAddress = UInt(bitPattern: slot)')) return false;
  if (body.split(SLOT).length !== 2 || body.split(ENCODE).length !== 2) {
    throw new Error('The Expo JSI XCTest workaround no longer matches the locked source.');
  }
  const patched = body
    .replace(SLOT, '    let slot = buffer.baseAddress!\n    let slotAddress = UInt(bitPattern: slot)\n    expo.emplaceUndefined(slot)')
    .replace(
      ENCODE,
      '      try JavaScriptActor.assumeIsolated {\n        let slot = UnsafeMutablePointer<facebook.jsi.Value>(bitPattern: slotAddress)!\n        try encode(JavaScriptValue.Slot(slot), runtime)',
    );
  writeFileSync(file, source.slice(0, at) + patched);
  return true;
}
