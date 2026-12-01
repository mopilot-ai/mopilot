// The title of a Claude Code session started outside MoPilot (#5576, Phase 4): its first user prompt, read from the transcript's head and nothing past it. Temp fixtures only: nothing here reads the real ~/.claude.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createClaudeNativeSessions, TITLES_MAX } = require('../electron/harness/claude/nativeSessions.cjs');
const { headTitle, CHUNK, HEAD_MAX, TITLE_MAX } = require('../electron/harness/claude/nativeTitle.cjs');

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
let root: string;
let before: string | undefined;
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'native-title-')));
  before = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = root;
});
afterEach(() => {
  if (before === undefined) delete process.env.CLAUDE_CONFIG_DIR;
  else process.env.CLAUDE_CONFIG_DIR = before;
  fs.rmSync(root, { recursive: true, force: true });
});
const line = (o: unknown) => `${JSON.stringify(o)}\n`;
const user = (content: unknown, over: object = {}) => line({ type: 'user', message: { role: 'user', content }, ...over });
function transcript(n: number, body: string) {
  const dir = path.join(root, 'projects', '-p');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${id(n)}.jsonl`);
  fs.writeFileSync(file, body);
  return file;
}
/** Lines that are no transcript a reader knows: reading them as one would be a bug. */
const LATER = `${line({ type: 'custom-title', customTitle: 'Named later' })}${line({ type: 'summary', summary: 'a summary' })}not json, never parsed\n`;

test('titles are the first user prompt from the head of the transcript; a custom title, a summary or anything after the prompt is never used', async () => {
  const here = fs.mkdtempSync(path.join(root, 'cwd-'));
  transcript(
    1,
    line({ type: 'summary', summary: 'old' }) +
      user('note', { isMeta: true, cwd: '/meta' }) +
      user('  first\nwords  ', { cwd: here }) +
      LATER,
  );
  transcript(
    2,
    user(
      [
        { type: 'text', text: '<local-command-stdout>x' },
        { type: 'text', text: '  ' },
        { type: 'text', text: 'real' },
      ],
      { cwd: path.join(root, 'gone') },
    ),
  );
  transcript(3, user('<command-name>/review</command-name>\n<command-args>123</command-args>') + LATER);
  transcript(
    4,
    user([{ type: 'tool_result', content: 'x' }]) + user('[Request interrupted by user]') + user('after', { cwd: 'relative/path' }),
  );
  transcript(5, 'not json at all\n{"torn":');
  transcript(
    6,
    user({ not: 'a prompt' }, { cwd: here }) +
      line({ type: 'user' }) +
      user('x', { isCompactSummary: true }) +
      line({ type: 'assistant', message: { content: 'hi' } }),
  );
  transcript(7, user('y'.repeat(TITLE_MAX + 50)));
  transcript(8, JSON.stringify({ type: 'user', message: { content: 'no newline at the end' } }));
  transcript(9, line(null) + user([null, 7, { type: 'image' }, { type: 'text', text: 5 }, { type: 'text', text: 'after parts' }]));
  transcript(11, line({ type: 'assistant', message: { content: 'no folder, no prompt' } }));
  const cap = createClaudeNativeSessions();
  await cap.list();
  const got = await cap.titles([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map(id));
  assert.deepEqual(got.get(id(1)), { title: 'first words', folder: here });
  assert.deepEqual(got.get(id(2)), { title: 'real', folder: path.join(root, 'gone'), folderMissing: true });
  assert.deepEqual(got.get(id(3)), { title: '/review' }, 'a slash command is named by its command');
  assert.deepEqual(got.get(id(4)), { title: 'after' }, 'a folder that is not absolute is not believed');
  assert.deepEqual(got.get(id(5)), { format: 'unknown' }, 'nothing in the head parses');
  assert.deepEqual(got.get(id(6)), { folder: here }, 'no prompt before the first answer: no title');
  assert.equal(got.get(id(7)).title, `${'y'.repeat(TITLE_MAX)}…`);
  assert.equal(got.get(id(8)).title, 'no newline at the end');
  assert.equal(got.get(id(9)).title, 'after parts');
  assert.deepEqual(got.get(id(10)), { format: 'unknown' }, 'a session the last scan did not find is not read');
  assert.deepEqual(got.get(id(11)), {}, 'a transcript it knows with nothing to name it by');
  const many = Array.from({ length: TITLES_MAX + 5 }, (_, i) => id(100 + i));
  assert.equal((await cap.titles(many)).size, TITLES_MAX, 'only that many are looked at');
});

test('nothing past the first user prompt is read: one read of the head, never the rest of the transcript', async () => {
  const file = transcript(1, user('the prompt', { cwd: '/w' }) + LATER.repeat(20_000));
  const reads: [number, number][] = [];
  const open = async (f: string, flags: number) => {
    const fh = await fs.promises.open(f, flags);
    const read = fh.read.bind(fh);
    (fh as any).read = (buffer: Buffer, offset: number, length: number, position: number) => (
      reads.push([position, length]), read(buffer, offset, length, position)
    );
    return fh;
  };
  assert.deepEqual(await headTitle(file, { open }), { title: 'the prompt', folder: '/w' });
  assert.deepEqual(reads, [[0, CHUNK]], 'the chunk that holds the prompt, and nothing after it');
  // a prompt that is not in the head is not looked for past it
  const far = transcript(2, line({ type: 'assistant', message: { content: 'z'.repeat(HEAD_MAX) } }) + user('too far'));
  reads.length = 0;
  assert.equal(await headTitle(far, { open }), null, 'no whole line in the head: not a transcript this reader knows');
  assert.equal(Math.max(...reads.map(([p, l]) => p + l)), HEAD_MAX);
});

test('a transcript that is a link or a pipe is never read, and the title read never hangs on one', async () => {
  const real = path.join(root, 'elsewhere.jsonl');
  fs.writeFileSync(real, user('secret'));
  fs.mkdirSync(path.join(root, 'projects', '-p'), { recursive: true });
  const link = path.join(root, 'projects', '-p', `${id(1)}.jsonl`);
  fs.symlinkSync(real, link);
  await assert.rejects(headTitle(link), /ELOOP|EMLINK|symbolic/i);
  const pipe = path.join(root, 'pipe.jsonl');
  assert.equal(spawnSync('mkfifo', [pipe]).status, 0);
  assert.equal(await headTitle(pipe), null);
  // listed as a plain file, then swapped for a link before its title is read: the session's format is unknown
  const file = transcript(2, user('fine'));
  const cap = createClaudeNativeSessions();
  await cap.list();
  fs.rmSync(file);
  fs.symlinkSync(real, file);
  assert.deepEqual((await cap.titles([id(2)])).get(id(2)), { format: 'unknown' });
});

test('the first prompt is the title whatever it starts with; only the wrappers the CLI writes are skipped, and nothing past an answer is ever taken', async () => {
  // a prompt that starts like a tag is still the person's words, not a note of the CLI's
  const tag = transcript(
    1,
    user('<div> why is this centered wrong', { cwd: '/w' }) +
      line({ type: 'assistant', message: { content: 'SECRET-ASSISTANT' } }) +
      user('second prompt'),
  );
  assert.deepEqual(await headTitle(tag), { title: '<div> why is this centered wrong', folder: '/w' });
  // the CLI's own wrappers before the prompt are skipped
  const wrapped = transcript(
    2,
    [
      '<system-reminder>r</system-reminder>',
      '<local-command-caveat>c</local-command-caveat>',
      '<bash-input>ls</bash-input>',
      '<bash-stdout>a</bash-stdout>',
      '<task-notification>t</task-notification>',
      '<user-memory-input>m</user-memory-input>',
      'Stop hook feedback: no',
    ]
      .map((t) => user(t))
      .join('') + user('the real one'),
  );
  assert.deepEqual(await headTitle(wrapped), { title: 'the real one' });
  // an answer before any prompt ends the read: the prompt after it is never taken, and the answer is never parsed
  const answered = transcript(
    3,
    user('<system-reminder>r</system-reminder>', { cwd: '/w' }) +
      line({ type: 'assistant', message: { content: 'SECRET-ASSISTANT' } }) +
      user('later prompt'),
  );
  const parse = JSON.parse;
  const parsedTexts: string[] = [];
  JSON.parse = (text: string, ...rest: any[]) => (parsedTexts.push(text), parse(text, ...rest));
  try {
    assert.deepEqual(await headTitle(answered), { folder: '/w' });
  } finally {
    JSON.parse = parse;
  }
  assert.ok(
    !parsedTexts.some((t) => t.includes('SECRET-ASSISTANT') || t.includes('later prompt')),
    'neither the answer nor what follows it is parsed',
  );
  // an answer written with its message before its type (what most CLI versions write) is told apart unparsed too, by its message's first key
  for (const [n, message] of [
    [4, { model: 'm', id: 'x', role: 'assistant', content: 'SECRET-ASSISTANT' }],
    [5, { id: 'x', type: 'message', role: 'assistant', content: 'SECRET-ASSISTANT' }],
    [6, { role: 'assistant', content: 'SECRET-ASSISTANT' }],
  ] as const) {
    const reordered = transcript(n, `${JSON.stringify({ parentUuid: null, message, type: 'assistant' })}\n${user('later prompt')}`);
    const seen: string[] = [];
    JSON.parse = (text: string, ...rest: any[]) => (seen.push(text), parse(text, ...rest));
    try {
      assert.deepEqual(await headTitle(reordered), {}, JSON.stringify(message));
    } finally {
      JSON.parse = parse;
    }
    assert.ok(!seen.some((t) => t.includes('SECRET-ASSISTANT') || t.includes('later prompt')), `unparsed: ${JSON.stringify(message)}`);
  }
  // an answer whose message starts with its content is not told apart unparsed: once parsed, its type still ends the read
  assert.deepEqual(
    await headTitle(
      transcript(
        8,
        `${JSON.stringify({ message: { content: 'an answer', role: 'assistant' }, type: 'assistant' })}\n${user('later prompt')}`,
      ),
    ),
    {},
  );
  // a person's message written with its keys message-first is still a prompt
  assert.deepEqual(
    await headTitle(
      transcript(7, `${JSON.stringify({ message: { role: 'user', content: 'message first prompt' }, type: 'user', cwd: '/m' })}\n`),
    ),
    { title: 'message first prompt', folder: '/m' },
  );
});

test('the read stops at the newline that ends the first prompt: nothing after it in the same piece is decoded or parsed', async () => {
  const file = transcript(1, user('the prompt') + user('AFTER-PROMPT') + line({ type: 'assistant', message: { content: 'AFTER-PROMPT' } }));
  const decoded: string[] = [];
  const decode = TextDecoder.prototype.decode;
  const toString = Buffer.prototype.toString;
  TextDecoder.prototype.decode = function (this: TextDecoder, ...a: any[]) {
    const out = decode.apply(this, a as any);
    decoded.push(out);
    return out;
  };
  Buffer.prototype.toString = function (this: Buffer, ...a: any[]) {
    const out = toString.apply(this, a as any);
    decoded.push(out);
    return out;
  } as any;
  try {
    assert.deepEqual(await headTitle(file), { title: 'the prompt' });
  } finally {
    TextDecoder.prototype.decode = decode;
    Buffer.prototype.toString = toString;
  }
  assert.ok(!decoded.some((t) => t.includes('AFTER-PROMPT')), 'the lines after the prompt stay bytes');
  // a line longer than a piece, with a character split across two pieces, is read whole
  const long = `${'é'.repeat(CHUNK)} end`;
  assert.deepEqual(await headTitle(transcript(2, user(long))), { title: `${long.slice(0, TITLE_MAX)}…` });
});

test('a command typed without arguments (/clear) does not name the session when a prompt follows it; alone before an answer, it does', async () => {
  const cleared = transcript(
    1,
    user('<command-message>clear</command-message>\n<command-name>/clear</command-name>\n<command-args></command-args>') +
      user('<local-command-stdout></local-command-stdout>') +
      user('<command-name>/model</command-name><command-args> </command-args>') +
      user('the real prompt'),
  );
  assert.deepEqual(await headTitle(cleared), { title: 'the real prompt' });
  const alone = transcript(
    2,
    user('<command-name>/init</command-name>') + line({ type: 'assistant', message: { content: 'x' } }) + user('later'),
  );
  assert.deepEqual(await headTitle(alone), { title: '/init' }, 'the first bare command, when nothing better comes before the answer');
});
