// A folded group of steps counts what it did, as Claude Desktop does ("Read 3 files", "Ran 2 commands") (#1523).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { summarizeSteps } from '../src/components/thread/items/stepModel.ts';

const s = (kind: string, extra: any = {}) => ({ kind, item: {}, ...extra }) as any;

test('a group counts its reads, commands and tool calls; one of each reads in the singular', () => {
  assert.equal(summarizeSteps([s('read'), s('read'), s('read'), s('command'), s('command')]).text, 'Read 3 files, ran 2 commands');
  assert.equal(summarizeSteps([s('read'), s('command'), s('tool')]).text, 'Read a file, ran a command, used a tool');
  assert.equal(summarizeSteps([s('tool'), s('tool'), s('tool')]).text, 'Used 3 tools');
});

test('thinking is named only in a group that did nothing else, as Claude Desktop folds it', () => {
  assert.equal(summarizeSteps([s('reasoning'), s('tool'), s('reasoning')]).text, 'Used a tool');
  assert.equal(summarizeSteps([s('reasoning'), s('command'), s('command')]).text, 'Ran 2 commands');
  assert.deepEqual(summarizeSteps([s('reasoning'), s('reasoning')]), { text: 'Thought', icon: 'reasoning' });
});
