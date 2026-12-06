// The composer's prompt history (src/lib/promptHistory.ts): prompts, with their pictures and files, read from a chat's transcript plus what this window sent.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { bangCommand, bangMessage } from '../src/lib/bangMessage.ts';
import { HISTORY_MAX, promptHistory, recordPrompt, resetPromptHistory, transcriptPrompts } from '../src/lib/promptHistory.ts';
import { userInput } from '../shared/userInput.mjs';
import { scopeHostPictures, scopedHostImageUrl, withSentPictures, withoutPreviewPaths } from '../shared/host/images.mjs';

const require = createRequire(import.meta.url);
const { buildClaudeMessage } = require('../electron/harness/claude/message.cjs');

beforeEach(() => resetPromptHistory());

const prompt = (...texts: string[]) => ({
  type: 'userMessage',
  id: texts[0],
  clientId: null,
  content: texts.map((text) => ({ type: 'text', text })),
});
const message = (...content: any[]) => ({ type: 'userMessage', id: 'm', clientId: null, content });
const turn = (...items: any[]) => ({ id: 'turn', items }) as any;
const texts = (list: { text: string }[]) => list.map((p) => p.text);

test('a transcript gives what the person typed, oldest first, without injected context or empty prompts', () => {
  const turns = [
    turn(prompt('<sage-chat-context>hidden</sage-chat-context>first'), { type: 'agentMessage', id: 'r', text: 'reply' }),
    turn({ type: 'userMessage', id: 'img', clientId: null, content: [{ type: 'image', url: 'x' }] }, prompt('  ')),
    turn(prompt('second', 'line two')),
  ];
  assert.deepEqual(transcriptPrompts(turns), [
    { text: 'first', attachments: [], pictures: [] },
    { text: 'second\nline two', attachments: [], pictures: [] },
  ]);
  assert.deepEqual(transcriptPrompts(undefined), []);
});

test("a transcript's prompt keeps its pictures and files, as each harness records them", () => {
  const data = 'data:image/png;base64,AAAA';
  const host = `host-image:${'c'.repeat(64)}`;
  const [claude, own, pictureOnly, fileOnly, typedMention] = transcriptPrompts([
    // Claude Code: the picture's bytes, an attached file as an `@path` line after the text, and a picture that could not be read
    turn(message({ type: 'image', url: data }, { type: 'text', text: "look\n@/p/a b.md\n[x.heic couldn't be attached]\n@C:\\w\\c.txt" })),
    // this app's own turn and Codex's: the picture's file, a machine picture still drawn from its file, a file mention
    turn(
      message(
        { type: 'text', text: 'again', text_elements: [] },
        { type: 'localImage', path: '/pics/shot.png' },
        { type: 'image', url: host, path: '/pics/drawn.png' },
        { type: 'image', url: 'https://x/y.png' },
        { type: 'mention', name: 'b', path: '/x/b.txt' },
        { type: 'mention', path: '/x/unnamed.txt' },
        { type: 'mention', name: 'none' },
        { type: 'localAudio', path: '/a.m4a' },
        // nothing to bring back from these
        { type: 'text' },
        { type: 'localImage', path: '' },
        { type: 'image' },
      ),
    ),
    // a machine's picture with no words
    turn(message({ type: 'image', url: host })),
    // a message that was only a file
    turn(message({ type: 'text', text: '@/only/f.md' })),
    // a relative mention the person typed stays as typed
    turn(message({ type: 'text', text: 'see\n@src/x.ts' })),
  ]);
  assert.deepEqual(claude, {
    text: 'look',
    attachments: [
      { kind: 'file', path: '/p/a b.md', name: 'a b.md' },
      { kind: 'file', path: 'C:\\w\\c.txt', name: 'c.txt' },
    ],
    pictures: [data],
  });
  assert.deepEqual(own, {
    text: 'again',
    attachments: [
      { kind: 'image', path: '/pics/shot.png', name: 'shot.png' },
      { kind: 'image', path: '/pics/drawn.png', name: 'drawn.png' },
      { kind: 'file', path: '/x/b.txt', name: 'b' },
      { kind: 'file', path: '/x/unnamed.txt', name: 'unnamed.txt' },
    ],
    pictures: [],
  });
  assert.deepEqual(pictureOnly, { text: '', attachments: [], pictures: [host] });
  assert.deepEqual(fileOnly, { text: '', attachments: [{ kind: 'file', path: '/only/f.md', name: 'f.md' }], pictures: [] });
  assert.deepEqual(typedMention, { text: 'see\n@src/x.ts', attachments: [], pictures: [] });
});

test("a chat's history is its transcript, then what was sent here that the transcript does not show; repeats in a row show once", () => {
  recordPrompt('c1', 'b');
  recordPrompt('c1', '!ls');
  recordPrompt('c1', '!ls');
  recordPrompt('c1', '   ');
  recordPrompt('c2', 'other chat');
  assert.deepEqual(texts(promptHistory('c1', [turn(prompt('a')), turn(prompt('b')), turn(prompt('b'))])), ['a', 'b', '!ls']);
  assert.deepEqual(promptHistory('c3', undefined), []);
  // the new-chat composer steps through what any composer sent
  recordPrompt(null, 'from home');
  assert.deepEqual(texts(promptHistory(null, [turn(prompt('ignored'))])), ['b', '!ls', 'other chat', 'from home']);
});

test('a prompt sent here keeps its pictures and files, never their previews or the context it carried', () => {
  recordPrompt('c1', ' see these ', [
    { kind: 'image', path: '/tmp/p.png', name: 'Pasted image', previewUrl: 'data:image/png;base64,AAAA' },
    { kind: 'file', path: '/n.md', name: 'n.md' },
    { kind: 'selection', path: '', name: 'sel', text: 'quoted' },
    { kind: 'session', path: 'chat', name: 'Chat' },
    { kind: 'skill', path: '/s/SKILL.md', name: 'ship' },
    { kind: 'file', path: '', name: 'no path' },
  ]);
  // a picture alone, without words, is a prompt too
  recordPrompt('c1', '', [{ kind: 'image', path: '/tmp/q.png', name: 'q.png' }]);
  recordPrompt('c1', '', [{ kind: 'selection', path: '', name: 'only context' }]);
  assert.deepEqual(promptHistory('c1', undefined), [
    {
      text: 'see these',
      attachments: [
        { kind: 'image', path: '/tmp/p.png', name: 'Pasted image' },
        { kind: 'file', path: '/n.md', name: 'n.md' },
      ],
      pictures: [],
    },
    { text: '', attachments: [{ kind: 'image', path: '/tmp/q.png', name: 'q.png' }], pictures: [] },
  ]);
});

test('a prompt sent here is the one its transcript shows, however each records what it carried', () => {
  const pic = { kind: 'image' as const, path: '/tmp/p.png', name: 'p.png' };
  const shape = (list: any[]) => list.map((p) => [p.text, p.attachments.length + p.pictures.length]);
  // Claude Code keeps the picture's bytes, not the file sent, or only a line saying it couldn't be attached
  recordPrompt('c1', 'look', [pic]);
  recordPrompt('c2', 'unread', [pic]);
  assert.deepEqual(
    shape(promptHistory('c1', [turn(message({ type: 'image', url: 'data:image/png;base64,AA' }, { type: 'text', text: 'look' }))])),
    [['look', 1]],
  );
  assert.deepEqual(shape(promptHistory('c2', [turn(message({ type: 'text', text: "unread\n[p.png couldn't be attached]" }))])), [
    ['unread', 0],
  ]);
  // a path typed on the last line reads back as a file, here as in the transcript
  recordPrompt('c3', 'review\n@/Users/me/a.ts');
  const typed = promptHistory('c3', [turn(prompt('review\n@/Users/me/a.ts'))]);
  assert.deepEqual(typed, [{ text: 'review', attachments: [{ kind: 'file', path: '/Users/me/a.ts', name: 'a.ts' }], pictures: [] }]);
  // prompts of pictures alone are told apart by how many they carried
  recordPrompt('c4', '', [pic]);
  recordPrompt('c4', '', [pic, pic]);
  assert.deepEqual(shape(promptHistory('c4', [turn(message({ type: 'image', url: 'data:image/png;base64,AA' }))])), [
    ['', 1],
    ['', 2],
  ]);
});

test('a history keeps its newest prompts', () => {
  for (let i = 0; i < HISTORY_MAX + 5; i++) recordPrompt('c', `p${i}`);
  const list = promptHistory('c', undefined);
  assert.equal(list.length, HISTORY_MAX);
  assert.equal(list[0].text, 'p5');
  assert.equal(list.at(-1)!.text, `p${HISTORY_MAX + 4}`);
});

test('a prompt sent before the last one the transcript shows is not recalled as the newest', () => {
  recordPrompt('c1', '!ls');
  recordPrompt('c1', 'a');
  recordPrompt('c1', 'b');
  assert.deepEqual(texts(promptHistory('c1', [turn(prompt('a')), turn(prompt('b'))])), ['a', 'b']);
  // one still on its way shows after them
  recordPrompt('c1', 'queued');
  assert.deepEqual(texts(promptHistory('c1', [turn(prompt('a')), turn(prompt('b'))])), ['a', 'b', 'queued']);
});

test("a `!` command's message reads back as the command, and matches the one sent here", () => {
  recordPrompt('c1', '!git status');
  assert.deepEqual(texts(promptHistory('c1', [turn(prompt(bangMessage('git status')))])), ['!git status']);
  assert.equal(bangCommand(bangMessage('ls -la')), '!ls -la');
  for (const text of ['I ran ``', 'I ran `ls` somewhere', 'hello', bangMessage(''), bangMessage('x').slice(1)])
    assert.equal(bangCommand(text), null);
});

test('consecutive prompts with different pictures or attachments stay distinct, including image-only and queued sends', () => {
  const shot1 = { kind: 'image' as const, path: '/tmp/shot1.png', name: 'shot1.png' };
  const shot2 = { kind: 'image' as const, path: '/tmp/shot2.png', name: 'shot2.png' };
  const d1 = 'data:image/png;base64,AAAA';
  const d2 = 'data:image/png;base64,BBBB';

  // two consecutive image-only transcript turns keep both screenshots in order
  const transcriptOnly = promptHistory('c-img-t', [turn(message({ type: 'image', url: d1 })), turn(message({ type: 'image', url: d2 }))]);
  assert.deepEqual(
    transcriptOnly.map((p) => p.pictures),
    [[d1], [d2]],
  );

  // two consecutive image-only sends from this window stay distinct, and a queued second image after the first lands stays too
  recordPrompt('c-img-q', '', [shot1]);
  recordPrompt('c-img-q', '', [shot2]);
  assert.deepEqual(
    promptHistory('c-img-q', undefined).map((p) => p.attachments.map((a) => a.path)),
    [['/tmp/shot1.png'], ['/tmp/shot2.png']],
  );
  const afterFirstLanded = promptHistory('c-img-q', [turn(message({ type: 'image', url: d1 }))]);
  assert.deepEqual(afterFirstLanded, [
    { text: '', attachments: [], pictures: [d1] },
    { text: '', attachments: [shot2], pictures: [] },
  ]);

  // same text with different attachments is never collapsed, in transcript or queued
  recordPrompt('c-same-text', 'fix this');
  recordPrompt('c-same-text', 'fix this', [shot2]);
  const withQueuedPic = promptHistory('c-same-text', [turn(prompt('fix this'))]);
  assert.deepEqual(withQueuedPic, [
    { text: 'fix this', attachments: [], pictures: [] },
    { text: 'fix this', attachments: [shot2], pictures: [] },
  ]);
  const bothInTranscript = promptHistory('c-same-text-2', [
    turn(prompt('fix this')),
    turn(message({ type: 'text', text: 'fix this' }, { type: 'localImage', path: '/pics/shot2.png' })),
  ]);
  assert.equal(bothInTranscript.length, 2);
  assert.deepEqual(bothInTranscript[1].attachments, [{ kind: 'image', path: '/pics/shot2.png', name: 'shot2.png' }]);
});

test('malformed transcript content never throws and CRLF file lines parse cleanly', () => {
  const turns = [
    turn({ type: 'userMessage', id: 'bad', clientId: null, content: null }),
    turn(message(null, { type: 'text', text: "look\r\n@/p/a.md\r\n[x.png couldn't be attached]\r\n" })),
    turn(message({ type: 'mention', path: '/x/empty-name.txt', name: '' })),
  ];
  assert.deepEqual(transcriptPrompts(turns), [
    { text: 'look', attachments: [{ kind: 'file', path: '/p/a.md', name: 'a.md' }], pictures: [] },
    { text: '', attachments: [{ kind: 'file', path: '/x/empty-name.txt', name: 'empty-name.txt' }], pictures: [] },
  ]);
});

test('round-trips real userMessage outputs from Codex/local, Claude Code, and Host image producers', () => {
  const pic = { kind: 'image' as const, path: '/pics/real.png', name: 'real.png' };
  const file = { kind: 'file' as const, path: '/repo/doc.md', name: 'doc.md' };

  // Codex / local app producer (shared/userInput.mjs)
  const localContent = userInput('check local', [pic, file]);
  assert.deepEqual(transcriptPrompts([turn({ type: 'userMessage', id: 'u1', clientId: null, content: localContent })]), [
    {
      text: 'check local',
      attachments: [
        { kind: 'image', path: '/pics/real.png', name: 'real.png' },
        { kind: 'file', path: '/repo/doc.md', name: 'doc.md' },
      ],
      pictures: [],
    },
  ]);

  // Claude Code producer (electron/harness/claude/message.cjs), translated to transcript blocks
  const claudeBuilt = buildClaudeMessage({ text: 'check claude', attachments: [pic, file] }, (p: string) =>
    p === '/pics/real.png' ? { type: 'base64', media_type: 'image/png', data: 'QUFB' } : null,
  );
  const claudeBlocks = (claudeBuilt.content as any[]).map((b) =>
    b.type === 'image' ? { type: 'image', url: `data:${b.source.media_type};base64,${b.source.data}` } : b,
  );
  recordPrompt('c-real-claude', 'check claude', [pic, file]);
  assert.deepEqual(promptHistory('c-real-claude', [turn({ type: 'userMessage', id: 'u2', clientId: null, content: claudeBlocks })]), [
    {
      text: 'check claude',
      attachments: [{ kind: 'file', path: '/repo/doc.md', name: 'doc.md' }],
      pictures: ['data:image/png;base64,QUFB'],
    },
  ]);

  // Host producer (shared/host/images.mjs): live message keeps preview path, saved record keeps scoped host-image ref
  const digest = 'a'.repeat(64);
  const hostEcho = { type: 'userMessage', id: 'u3', clientId: null, content: [{ type: 'text', text: 'check host' }, { type: 'image' }] };
  const live = withSentPictures(hostEcho, [{ ...pic, imageId: digest }], 'host-1');
  const saved = withoutPreviewPaths(scopeHostPictures(live, 'host-1'));
  assert.deepEqual(transcriptPrompts([turn(live), turn(saved)]), [
    { text: 'check host', attachments: [{ kind: 'image', path: '/pics/real.png', name: 'real.png' }], pictures: [] },
    { text: 'check host', attachments: [], pictures: [scopedHostImageUrl('host-1', digest)] },
  ]);
});
