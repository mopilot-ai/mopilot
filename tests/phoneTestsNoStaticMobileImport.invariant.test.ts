// Whole-repository rule: a test file directly under tests/ never imports mobile's screen code (components/, screens/, MobileApp, App) with a literal path. tsconfig.node.json includes tests/*.ts, so such an import pulls React Native's types (setTimeout returns a number) into the Node project and breaks static (types) for electron/ and relay/, but only where mobile/node_modules is installed (CI), so a laptop without it does not see it. Pure-logic modules (outbox, reconnect, presentation/, push/, remote/) do not reach React Native and may be imported directly. Load screen code through a variable path (const appPath = '../mobile/src/MobileApp'; await import(appPath)) or through tests/support/.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname);
/** `import ... from`, `import()` and `require()` of mobile's screen code with a literal path. */
const STATIC = /(?:from\s+|import\s*\(\s*|require\s*\(\s*)['"]\.\.\/mobile\/(?:src\/(?:components|screens)\/|src\/MobileApp|src\/App|App)/g;

/** The offending lines of one file's text (comments are not code, so a line that only mentions a path in one is skipped). */
export function staticMobileImports(text: string): string[] {
  return text
    .split('\n')
    .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line))
    .filter((line) => new RegExp(STATIC.source).test(line))
    .map((line) => line.trim());
}

test('no test directly under tests/ imports mobile/ by a literal path', () => {
  const offenders: string[] = [];
  for (const f of readdirSync(here).filter((n) => /\.(ts|tsx)$/.test(n) && n !== path.basename(new URL(import.meta.url).pathname))) {
    const hits = staticMobileImports(readFileSync(path.join(here, f), 'utf8'));
    if (hits.length) offenders.push(`${f}: ${hits[0]}`);
  }
  assert.deepEqual(offenders, [], 'load mobile/ through a variable path or tests/support/ (see this file header)');
});

test('the rule sees each way of importing, and skips comments and variable paths', () => {
  assert.equal(staticMobileImports("import { A } from '../mobile/src/components/ui';").length, 1);
  assert.equal(staticMobileImports("const { A } = await import('../mobile/src/MobileApp');").length, 1);
  assert.equal(staticMobileImports("const a = require('../mobile/src/screens/Thread.tsx');").length, 1);
  assert.equal(staticMobileImports("// import { A } from '../mobile/src/components/ui'").length, 0);
  assert.equal(staticMobileImports("const appPath = '../mobile/src/MobileApp';\nawait import(appPath);").length, 0);
  assert.equal(staticMobileImports("import { createOutbox } from '../mobile/src/outbox.ts';").length, 0);
  assert.equal(staticMobileImports("import { x } from './support/phone/m3';").length, 0);
});

/** What a file loads as soon as it is loaded itself (types are gone by then). */
const LOADS = /^\s*(?:import|export)\s+(?!type\b)(?:[^'"]*?\sfrom\s+)?['"]([^'"]+)['"]/gm;
const loads = (text: string) => [...text.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(LOADS)].map((found) => found[1]!);
const file = (from: string, spec: string, has: (name: string) => boolean) =>
  ['', '.ts', '.tsx', '/index.ts', '/index.tsx']
    .map((end) => path.join(path.dirname(from), spec) + end)
    .find((name) => /\.\w+$/.test(name) && has(name));

/** The files on the way from a phone module to React, which it loads as soon as it is loaded; null when it loads none. */
export function wayToReact(
  from: string,
  has: (name: string) => boolean,
  read: (name: string) => string,
  seen = new Set<string>(),
): string[] | null {
  seen.add(from);
  for (const spec of loads(read(from))) {
    if (/^(react|react-native|expo[-\w]*|@expo|@react-\w+|react-native-[-\w]+)(\/|$)/.test(spec)) return [from, spec];
    const next = spec.startsWith('.') ? file(from, spec, has) : undefined;
    if (!next || seen.has(next) || !next.includes('mobile/')) continue;
    const way = wayToReact(next, has, read, seen);
    if (way) return [from, ...way];
  }
  return null;
}

// a literal path is loaded before the kit can point the phone's code at the React that draws: pages then stop with "Cannot read properties of null (reading 'useRef')"
test('a test that draws pages loads no phone module by a literal path that brings React with it', () => {
  const root = path.dirname(here);
  const has = (name: string) => existsSync(path.join(root, name));
  const read = (name: string) => readFileSync(path.join(root, name), 'utf8');
  const offenders: string[] = [];
  for (const name of readdirSync(here).filter((n) => /\.test\.tsx?$/.test(n))) {
    const found = loads(read(`tests/${name}`));
    if (!found.some((spec) => spec.startsWith('./support/phone/'))) continue;
    for (const spec of found.filter((s) => s.startsWith('../mobile/'))) {
      const from = file(`tests/${name}`, spec, has);
      const way = from && wayToReact(from, has, read);
      if (way) offenders.push(`${name}: ${way.join(' > ')}`);
    }
  }
  assert.deepEqual(offenders, [], 'load it through a variable path, or take what it needs from a module without React');
});

test('the way to React is found through other modules, not through types or what is loaded later', () => {
  const files: Record<string, string> = {
    'mobile/a.ts': "import type { T } from './view';\nimport { b } from './b';\nconst later = () => import('./view');",
    'mobile/b.ts': "// import { x } from 'react';\nexport { c } from './c';\nexport * from './a';",
    'mobile/c.ts': "import { u } from '../shared/u.mjs';",
    'mobile/d.ts': "import { b } from './b';\nimport {\n  View,\n} from './view';",
    'mobile/view.tsx': "import { useState } from 'react';",
  };
  const way = (from: string) =>
    wayToReact(
      from,
      (name) => name in files,
      (name) => files[name]!,
    );
  assert.equal(way('mobile/a.ts'), null);
  assert.deepEqual(way('mobile/d.ts'), ['mobile/d.ts', 'mobile/view.tsx', 'react']);
});
