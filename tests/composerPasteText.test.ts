// A large paste becomes a "Pasted text" file chip for a local chat and a machine chat; every refusal keeps the text.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { createElement as h } from 'react';
import { mount } from './support/composer-kit.ts';
import { mockSource } from './support/stubs.ts';
import { installNativeStub } from './support/ports/native.ts';
let target: any,
  attachments: any[],
  notices: any[],
  drafts: any,
  saved: any[],
  save: (t: string) => Promise<string | null>,
  api: any,
  inserted: string[],
  focused: number;
const current = { current: 'home' },
  input = { current: {} as any };
const setAttachments = (value: any) => {
  attachments = typeof value === 'function' ? value(attachments) : value;
};
mockSource('src/session/useAttachmentTarget.ts', {
  useAttachmentTarget: () => ({ why: 'No skills', read: () => target }),
});
mockSource('src/store/core.ts', {
  get: () => ({ drafts }),
  setDraft: (k: string, d: any) => (drafts[k] = d),
  toast: (...a: any[]) => notices.push(a),
});
installNativeStub({
  fs: {
    savePastedText: (t: string) => (saved.push(t), save(t)),
    readImageDataUrl: async () => null,
    pathForFile: () => '',
    saveTempImage: async () => null,
  },
});
mockSource('src/lib/ignored.ts', { noteIgnored: () => undefined, errorText: String });
// the box's own insertion (mentions, lists) is its test's; here only what reaches it and whether it was focused first
mockSource('src/components/composer/composerReferenceChips.ts', {
  insertComposerText: (box: any, text: string) => inserted.push(box === input.current ? text : `elsewhere:${text}`),
});
const { useComposerAttachments } = await import('../src/components/composer/useComposerAttachments.ts');
function Probe() {
  api = useComposerAttachments({
    draftKey: 'home',
    currentDraftKey: current,
    taRef: input,
    setAttachments,
    attachments,
    threadId: null,
  });
  return h('i');
}
beforeEach(() => {
  target = { key: 'local', blocked: false, pending: false };
  attachments = [];
  notices = [];
  drafts = {};
  saved = [];
  inserted = [];
  current.current = 'home';
  input.current = { focus: () => focused++ };
  focused = 0;
  let n = 0;
  save = async () => `/tmp/pasted-text-${++n}.txt`;
});
const big = (n = 40 * 1024, ch = 'a') => ch.repeat(n);
const event = (text: string) => {
  const e = {
    clipboardData: { files: [], getData: () => text },
    defaultPrevented: false,
    preventDefault: () => void (e.defaultPrevented = true),
  };
  return e;
};
const paste = async (text: string) => {
  const e = event(text);
  await api.onPaste(e);
  await new Promise((r) => setTimeout(r, 0));
  return e;
};

test('32 KiB of text becomes a chip, 32 KiB minus one byte stays inline', async () => {
  const m = await mount(h(Probe));
  try {
    const small = await paste(big(32 * 1024 - 1));
    assert.equal(small.defaultPrevented, false);
    assert.deepEqual(attachments, []);
    const large = await paste(big(32 * 1024));
    assert.equal(large.defaultPrevented, true);
    assert.deepEqual(attachments, [
      {
        kind: 'file',
        path: '/tmp/pasted-text-1.txt',
        name: 'pasted-text.txt',
        bytes: 32 * 1024,
      },
    ]);
    assert.equal(saved.length, 1);
  } finally {
    await m.unmount();
  }
});

test('multibyte text counts in bytes and keeps its byte size', async () => {
  const m = await mount(h(Probe));
  try {
    await paste('あ'.repeat(10_923));
    assert.equal(attachments[0].bytes, 32_769);
  } finally {
    await m.unmount();
  }
});

test('several pastes get distinct names', async () => {
  const m = await mount(h(Probe));
  try {
    await paste(big());
    await paste(big());
    await paste(big());
    assert.deepEqual(
      attachments.map((a) => a.name),
      ['pasted-text.txt', 'pasted-text-2.txt', 'pasted-text-3.txt'],
    );
  } finally {
    await m.unmount();
  }
});

test('a chat on a machine takes the chip too, since its files are staged at send', async () => {
  target.blocked = true;
  const m = await mount(h(Probe));
  try {
    await paste(big());
    assert.equal(attachments.length, 1);
    assert.deepEqual(notices, []);
  } finally {
    await m.unmount();
  }
});

test('a chat that cannot take a file yet gets the text inline, without a word', async () => {
  target.pending = true;
  const m = await mount(h(Probe));
  try {
    const e = await paste(big());
    assert.equal(e.defaultPrevented, false);
    assert.deepEqual(attachments, []);
    assert.deepEqual(notices, []);
    assert.deepEqual(saved, []);
  } finally {
    await m.unmount();
  }
});

test('a paste too big to attach says so in one line and puts nothing in the box or the tray', async () => {
  const m = await mount(h(Probe));
  try {
    const e = await paste('a'.repeat(8 * 1024 * 1024 + 1));
    assert.equal(e.defaultPrevented, true);
    assert.deepEqual(attachments, []);
    assert.deepEqual(inserted, []);
    assert.deepEqual(saved, []);
    assert.equal(notices.length, 1);
    assert.equal(notices[0][0], 'Too big to attach. Save it as a file and attach that.');
    assert.equal(notices[0][1], 'error');
  } finally {
    await m.unmount();
  }
});

test('a file that cannot be written leaves the text in the box', async () => {
  save = async () => null;
  const m = await mount(h(Probe));
  try {
    const text = big();
    await paste(text);
    assert.deepEqual(attachments, []);
    assert.deepEqual(inserted, [text]);
    assert.equal(focused, 1);
  } finally {
    await m.unmount();
  }
});

test('a write that throws also leaves the text in the box', async () => {
  save = async () => {
    throw new Error('disk full');
  };
  const m = await mount(h(Probe));
  try {
    const text = big();
    await paste(text);
    assert.deepEqual(inserted, [text]);
  } finally {
    await m.unmount();
  }
});

test('a paste is kept in the draft it was made in when the person goes to another chat while it is saved', async () => {
  let finish!: (p: string) => void;
  save = () => new Promise((r) => (finish = r));
  drafts = {
    home: { text: 'kept', attachments: [{ kind: 'file', path: '/a', name: 'pasted-text.txt' }] },
    other: { text: '', attachments: [] },
  };
  const m = await mount(h(Probe));
  try {
    await api.onPaste(event(big()));
    // the box now shows another chat, whose attachments are not this paste's
    current.current = 'other';
    target = { ...target, key: 'other-destination' };
    attachments = [{ kind: 'file', path: '/b', name: 'pasted-text.txt' }];
    finish('/data/pasted-text-9.txt');
    await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(
      attachments.map((a) => a.path),
      ['/b'],
      "the other chat's tray is untouched",
    );
    assert.deepEqual(drafts.other, { text: '', attachments: [] });
    assert.deepEqual(
      drafts.home.attachments.map((a: any) => [a.path, a.name]),
      [
        ['/a', 'pasted-text.txt'],
        ['/data/pasted-text-9.txt', 'pasted-text-2.txt'],
      ],
      'named against its own chat, after what it holds',
    );
    assert.equal(drafts.home.text, 'kept');
    assert.deepEqual(notices, []);
  } finally {
    await m.unmount();
  }
});

test('a paste whose file cannot be written goes into the draft it was made in, not the box showing another chat', async () => {
  let finish!: (p: string | null) => void;
  save = () => new Promise((r) => (finish = r));
  drafts = { home: { text: 'ab', attachments: [] } };
  const m = await mount(h(Probe));
  try {
    const text = big();
    await api.onPaste(event(text));
    current.current = 'other';
    finish(null);
    await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(inserted, []);
    assert.equal(focused, 0);
    assert.equal(drafts.home.text, `ab${text}`);
  } finally {
    await m.unmount();
  }
});

test('a chat that stops taking files while the file is written gets the text in its draft', async () => {
  let finish!: (p: string) => void;
  save = () => new Promise((r) => (finish = r));
  const m = await mount(h(Probe));
  try {
    const text = big();
    await api.onPaste(event(text));
    target = { ...target, pending: true };
    finish('/data/pasted-text-9.txt');
    await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(attachments, []);
    assert.deepEqual(inserted, [text]);
    assert.equal(focused, 1, 'the box is focused first, so the text lands there');
  } finally {
    await m.unmount();
  }
});

test('hidden characters are removed from the file text with a notice', async () => {
  const m = await mount(h(Probe));
  try {
    await paste(`${big()}\u200B\u200B`);
    assert.equal(saved[0].length, 40 * 1024);
    assert.deepEqual(notices, [['Removed 2 hidden characters (zero-width).']]);
  } finally {
    await m.unmount();
  }
});

test('a paste that falls under the limit once hidden characters go is inserted inline, cleaned', async () => {
  const m = await mount(h(Probe));
  try {
    const e = await paste(`${'a'.repeat(32 * 1024 - 10)}${'\u{E0041}'.repeat(5)}`.padEnd(32 * 1024 + 5, '\u200B'));
    assert.equal(e.defaultPrevented, true);
    assert.deepEqual(attachments, []);
    assert.equal(inserted.length, 1);
    assert.equal(inserted[0].length, 32 * 1024 - 10);
    assert.equal(notices.length, 1);
  } finally {
    await m.unmount();
  }
});

test('an empty or file-only clipboard attaches no text', async () => {
  const m = await mount(h(Probe));
  try {
    assert.equal((await paste('')).defaultPrevented, false);
    assert.deepEqual(attachments, []);
  } finally {
    await m.unmount();
  }
});

test('a paste whose chat has no saved draft goes in as the first draft, named from nothing', async () => {
  let finish!: (p: string | null) => void;
  save = () => new Promise((r) => (finish = r));
  const m = await mount(h(Probe));
  try {
    await api.onPaste(event(big()));
    current.current = 'other';
    finish('/data/pasted-text-1.txt');
    await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(
      drafts.home.attachments.map((a: any) => a.name),
      ['pasted-text.txt'],
    );
    drafts = {};
    await api.onPaste(event(big()));
    finish(null);
    await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(drafts.home, { text: big(), attachments: [] });
  } finally {
    await m.unmount();
  }
});

test('files and sketches attach to the box showing the chat, and a chat that takes no files refuses them with its reason', async () => {
  const m = await mount(h(Probe));
  try {
    await api.addFiles(['/p/notes.md']);
    assert.deepEqual(
      attachments.map((a) => [a.kind, a.path, a.name]),
      [['file', '/p/notes.md', 'notes.md']],
    );
    target = { ...target, pending: true };
    await api.addFiles(['/p/more.md']);
    assert.equal(attachments.length, 1);
    assert.equal(notices.at(-1)?.[0], 'No skills');
  } finally {
    await m.unmount();
  }
});

test('the hook says whether a file can be attached now, for the plain paste to point to', async () => {
  const m = await mount(h(Probe));
  try {
    assert.equal(api.canAttachText(), true);
    target = { key: 'local', blocked: false, pending: true };
    assert.equal(api.canAttachText(), false);
    assert.equal(api.admit({ kind: 'file', path: '/a', name: 'a' }), false, 'a chat that takes no files refuses one');
    target = { key: 'local', blocked: false, pending: false };
    assert.equal(api.admit({ kind: 'file', path: '/a', name: 'a' }), true);
  } finally {
    await m.unmount();
  }
});
