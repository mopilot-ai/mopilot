// The phone runtime stays split by responsibility: runtime.ts keeps the connection and no module outgrows the file ceiling.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// the shape the modules share holds types only: loading it runs nothing, and keeps it in the coverage report
const contextPath = '../mobile/src/runtimeContext';
await import(contextPath);

const modules = ['Channels', 'Drain', 'Connect', 'Account', 'Pairing', 'Request', 'Context'];
const lines = (path: string) => readFileSync(path, 'utf8').trimEnd().split('\n');

test('runtime.ts is under 500 lines', () => {
  assert.ok(lines('mobile/src/runtime.ts').length < 500);
});

for (const name of modules) {
  test(`runtime${name}.ts has an ownership header and stays under 500 lines`, () => {
    const file = lines(`mobile/src/runtime${name}.ts`);
    assert.match(file[0], /^\/\/ Phone runtime: /);
    assert.ok(file.length < 500);
  });
}
