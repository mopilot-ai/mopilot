// A settings row holds one text field at most: more would squeeze the row's words to a column (Jira's three did), so they go in a dialog. Read from the source of every settings and harness page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from '../mobile/node_modules/typescript/lib/typescript.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const FOLDERS = ['src/components/pages/settings', 'src/components/harness'];
const NOT_TEXT = new Set(['checkbox', 'radio', 'range', 'color', 'file', 'hidden']);

/** Rows that hold more than one today, and exactly how many fields: none may be added, and a fixed one leaves the list. */
const ALLOWED: Record<string, number> = {};

const files = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const at = path.join(dir, e.name);
    return e.isDirectory() ? files(at) : at.endsWith('.tsx') ? [at] : [];
  });

const tagOf = (n: ts.Node) =>
  ts.isJsxSelfClosingElement(n) ? n.tagName.getText() : ts.isJsxElement(n) ? n.openingElement.tagName.getText() : null;

const isTextField = (n: ts.Node) => {
  const tag = tagOf(n);
  if (tag === 'textarea') return true;
  if (tag !== 'input') return false;
  const el = ts.isJsxElement(n) ? n.openingElement : (n as ts.JsxSelfClosingElement);
  const type = el.attributes.properties.find((a) => ts.isJsxAttribute(a) && a.name.getText() === 'type') as ts.JsxAttribute | undefined;
  return !(type?.initializer && ts.isStringLiteral(type.initializer) && NOT_TEXT.has(type.initializer.text));
};

/** The text fields each `<Row>` of a source holds, counting a same-file component or function that draws one. */
export function fieldsPerRow(source: string): number[] {
  const file = ts.createSourceFile('x.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const has = (n: ts.Node): boolean => isTextField(n) || !!n.forEachChild((c) => has(c) || undefined);
  const drawers = new Set<string>();
  const find = (n: ts.Node) => {
    if (ts.isFunctionDeclaration(n) && n.name && n.body && has(n.body)) drawers.add(n.name.text);
    if (ts.isVariableDeclaration(n) && n.initializer && ts.isArrowFunction(n.initializer) && has(n.initializer))
      drawers.add(n.name.getText());
    n.forEachChild(find);
  };
  find(file);
  const count = (n: ts.Node): number => {
    let total = 0;
    const tag = tagOf(n);
    if (isTextField(n) || (tag && drawers.has(tag))) total++;
    if (ts.isCallExpression(n) && drawers.has(n.expression.getText())) total++;
    n.forEachChild((c) => void (total += count(c)));
    return total;
  };
  const rows: number[] = [];
  const visit = (n: ts.Node) => {
    if (tagOf(n) === 'Row') rows.push(count(n));
    n.forEachChild(visit);
  };
  visit(file);
  return rows;
}

test('the count sees a field, a field drawn by a helper, and leaves a switch alone', () => {
  assert.deepEqual(fieldsPerRow('const a = <Row><input /><textarea></textarea><input type="checkbox" /></Row>;'), [2]);
  assert.deepEqual(fieldsPerRow('const f = () => <input type="password" />; const a = <Row>{f()}{f()}</Row>;'), [2]);
  assert.deepEqual(fieldsPerRow('function F() { return <input />; } const a = <Row><F /></Row>;'), [1]);
});

test('no settings row holds more than one text field', () => {
  const found: Record<string, number> = {};
  for (const folder of FOLDERS)
    for (const file of files(path.join(root, folder))) {
      const over = fieldsPerRow(fs.readFileSync(file, 'utf8')).filter((n) => n > 1);
      if (over.length) found[path.relative(root, file).split(path.sep).join('/')] = over.reduce((a, b) => a + b, 0);
    }
  assert.deepEqual(found, ALLOWED, 'move the fields into a dialog (ConnectDialog.tsx)');
});
