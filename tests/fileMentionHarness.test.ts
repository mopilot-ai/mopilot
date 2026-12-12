// How a message's @ files reach each harness: Codex gets ChatGPT's markdown links and a `# Files mentioned by the user:` turn
// context block; Claude Code reads `@path` and the quoted `@"path with space"` itself, so its message is the text as drafted.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { buildInput, turnParams, fileMentionParams } = require('../electron/harness/codexParams.cjs');
const { buildClaudeMessage } = require('../electron/harness/claude/message.cjs');

const text = '看看 @"docs/My Notes 九州.pdf" 和 @src/a.ts，别动 @john.doe';

test('Codex: each @ file is a markdown link with the name and path literal; names stay text', () => {
  assert.deepEqual(buildInput(text), [
    { type: 'text', text: '看看 [My Notes 九州.pdf](docs/My Notes 九州.pdf) 和 [a.ts](src/a.ts)，别动 @john.doe', text_elements: [] },
  ]);
  assert.deepEqual(buildInput('plain words'), [{ type: 'text', text: 'plain words', text_elements: [] }]);
});

test('Codex: the turn context lists each file with an absolute path where the chat folder is known', () => {
  const block = fileMentionParams(text, '/repo').additionalContext['mopilot.files-mentioned'];
  assert.deepEqual(block, {
    kind: 'untrusted',
    value: '# Files mentioned by the user:\n\n## My Notes 九州.pdf: /repo/docs/My Notes 九州.pdf\n\n## a.ts: /repo/src/a.ts',
  });
  const rooted = fileMentionParams('@/abs/x.md and @~/y.md', '/repo').additionalContext['mopilot.files-mentioned'].value;
  assert.match(rooted, /## x\.md: \/abs\/x\.md\n\n## y\.md: ~\/y\.md$/);
  assert.match(fileMentionParams('@a.ts', null).additionalContext['mopilot.files-mentioned'].value, /## a\.ts: a\.ts$/);
  assert.deepEqual(fileMentionParams('no files', '/repo'), {});
  assert.deepEqual(fileMentionParams(undefined, '/repo'), {});
});

test('Codex turn params: the files block rides beside the shared memories; a message without files adds no context', () => {
  const item = { text: 'read @a.ts', attachments: [], opts: { prefix: 'Context:' } };
  const params = turnParams('t1', 'c1', item, {}, '/repo');
  assert.equal(params.input[0].text, 'Context:\n\nread [a.ts](a.ts)');
  assert.deepEqual(Object.keys(params.additionalContext), ['mopilot.files-mentioned']);
  assert.equal(turnParams('t1', 'c1', { text: 'hello', attachments: [] }, {}, '/repo').additionalContext, undefined);
  const history = { kind: 'computerHistory', name: 'h', path: 'h', text: 'x' };
  const both = turnParams('t1', 'c1', { text: 'read @a.ts', attachments: [history] }, {}, '/repo').additionalContext;
  assert.ok(both['mopilot.files-mentioned']);
});

test('Claude: the quoted form and plain @path go to Claude Code as drafted (it reads both), tab tokens still become words', () => {
  const sent = buildClaudeMessage({ text }).content;
  assert.equal(sent, text);
});
