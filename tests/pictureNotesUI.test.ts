// Notes on a picture, on screen: Add notes in the preview and under a video, the editor, and what reaches the message box.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  window,
  createElement,
  act,
  ZoomableImage,
  NotesChat,
  addNotes,
  videoFrame,
  FileMediaPreview,
  SketchPad,
  composerOpened,
  get,
  set,
  drawn,
  received,
  loaded,
  $,
  button,
  press,
  key,
  pointer,
  marks,
  place,
  sized,
  type,
  picture,
  mount,
  pixels,
  disk,
  screen,
  players,
} from './support/picture-notes-kit.ts';

test('a chat that cannot take input offers nothing', async (t) => {
  const { host } = await mount(t, picture('nobody', {}));
  await act(() => host.querySelector('img')!.click());
  assert.ok($('.lightbox'));
  assert.equal(button('Add notes'), undefined);
  await key('Escape', {}, window);
});

test('pins and boxes are placed, moved, edited, deleted, undone, and added to the message', async (t) => {
  t.after(composerOpened('c1'));
  const { host } = await mount(t, picture('c1', { alt: 'Chart' }));
  const thumb = host.querySelector('img')!;
  await act(() => thumb.focus());
  await act(() => thumb.click());
  // Tab goes between Close and Add notes
  await key('Tab', {}, window);
  assert.equal(document.activeElement, button('Add notes'));
  await key('Tab', {}, window);
  assert.equal(document.activeElement, button('Close'));
  await press('Add notes');
  assert.equal($('.picture-notes').getAttribute('aria-label'), 'Notes on Chart');
  assert.equal(button('Add to message').disabled, true);
  // Tab from nowhere, either way, stays inside
  await key('Tab', { shiftKey: true });
  assert.equal(document.activeElement, button('Cancel'));
  await act(() => $('.picture-notes').focus());
  await key('Tab');
  assert.equal(document.activeElement, button('Add pin'));
  await key('Tab', { shiftKey: true });
  assert.equal(document.activeElement, button('Cancel'));
  sized();
  const surface = $('.picture-notes-surface');
  // other buttons and a stray move or release do nothing
  await pointer('pointerdown', surface, 10, 10, 2);
  await pointer('pointermove', surface, 50, 50);
  await pointer('pointerup', surface, 50, 50);
  assert.deepEqual(marks(), []);
  // a click is a pin, and its text field is ready
  await pointer('pointerdown', surface, 10, 20);
  await pointer('pointermove', surface, 11, 20);
  await pointer('pointerup', surface, 11, 20);
  assert.deepEqual(marks(), ['Note 1, pin']);
  assert.equal(document.activeElement, $('input[aria-label="Text of note 1"]'));
  await type($('input[aria-label="Text of note 1"]'), 'too');
  await type($('input[aria-label="Text of note 1"]'), 'too big');
  // a drag is a box, shown while drawn; a cancelled one is nothing
  await pointer('pointerdown', surface, 30, 30);
  await pointer('pointermove', surface, 60, 50);
  assert.ok($('.picture-note.box'));
  await pointer('pointercancel', surface, 60, 50);
  assert.equal($('.picture-note.box'), null);
  await pointer('pointerdown', surface, 30, 30);
  await pointer('pointermove', surface, 60, 50);
  await pointer('pointerup', surface, 60, 50);
  assert.deepEqual(marks(), ['Note 1, pin: too big', 'Note 2, box']);
  assert.deepEqual(place(1), ['30%', '30%', '30%']);
  // dragging a mark moves it, as one step
  const first = () => $('.picture-note-mark');
  await pointer('pointerdown', first(), 10, 20);
  await pointer('pointermove', surface, 30, 40);
  await pointer('pointermove', surface, 40, 50);
  await pointer('pointerup', surface, 40, 50);
  assert.deepEqual(place(0).slice(0, 2), ['40%', '50%']);
  await press('Undo');
  assert.deepEqual(place(0).slice(0, 2), ['10%', '20%']);
  await press('Redo');
  assert.deepEqual(place(0).slice(0, 2), ['40%', '50%']);
  // undone while still held: the move that follows finds no note
  await press('Add pin');
  await pointer('pointerdown', [...document.querySelectorAll('.picture-note-mark')][2], 50, 50);
  await key('z', { metaKey: true });
  await pointer('pointermove', surface, 80, 80);
  await pointer('pointerup', surface, 80, 80);
  assert.equal(marks().length, 2);
  await key('z', { ctrlKey: true, shiftKey: true });
  assert.equal(marks().length, 3);
  await key('z', { ctrlKey: true });
  // arrows move the chosen one, Shift sizes a box, Delete removes it
  const nth = (i: number) => document.querySelectorAll<HTMLElement>('.picture-note-mark')[i];
  await act(() => nth(0).focus());
  await key('ArrowRight');
  await key('ArrowUp', { shiftKey: true });
  assert.deepEqual(place(0).slice(0, 2), ['41%', '49%']);
  await key('a');
  await act(() => nth(1).focus());
  await key('ArrowRight', { shiftKey: true });
  assert.equal(place(1)[2], '31%');
  await press('Add box');
  assert.equal(document.activeElement, nth(2));
  await key('Delete');
  assert.equal(marks().length, 2);
  assert.equal(document.activeElement, nth(1));
  await act(() => nth(0).focus());
  await key('Backspace');
  assert.deepEqual(marks(), ['Note 1, box']);
  await press('Delete note 1');
  assert.deepEqual(marks(), []);
  assert.equal(document.activeElement, $('.picture-notes'));
  await press('Undo');
  // Escape asks because there are notes; Escape again keeps them; composing text is left alone
  await key('Escape', { isComposing: true });
  await key('Escape');
  assert.ok($('.picture-notes [role="alert"]'));
  await key('Escape');
  assert.equal($('.picture-notes [role="alert"]'), null);
  await press('Cancel');
  await press('Keep editing');
  // a picture that cannot be read, or saved, keeps the notes
  pixels.readable = false;
  await press('Add to message');
  pixels.readable = true;
  disk.save = async () => null;
  await press('Add to message');
  assert.equal(marks().length, 1);
  assert.equal(received.length, 0);
  // two presses add once
  let done!: (path: string) => void;
  disk.save = () => new Promise((r) => (done = r));
  await act(async () => {
    button('Add to message').click();
    button('Add to message').click();
  });
  await act(async () => done('/tmp/marked.png'));
  disk.save = async () => '/tmp/marked.png';
  assert.equal(received.length, 1);
  assert.equal(received[0].threadId, 'c1');
  assert.equal(received[0].text, 'Notes on Chart:\n1. Box');
  assert.equal(received[0].attachments[0].name, 'Notes \u00b7 Chart');
  assert.equal($('.picture-notes'), null);
  assert.equal($('.lightbox'), null);
  assert.equal(document.activeElement, thumb);
});

test('unfinished notes are there again, and Discard drops them', async (t) => {
  t.after(composerOpened('c2'));
  const node = () => picture('c2', { path: '/x/shot.png' });
  const open = async (host: HTMLElement) => {
    await act(() => host.querySelector('img')!.click());
    await press('Add notes');
  };
  const first = await mount(t, node());
  await open(first.host);
  await press('Add pin');
  await act(() => first.root.render(createElement('div')));
  assert.equal($('.picture-notes'), null);
  await act(() => first.root.render(node()));
  await open(first.host);
  assert.equal($('.picture-notes').getAttribute('aria-label'), 'Notes on shot.png');
  assert.deepEqual(marks(), ['Note 1, pin']);
  await key('Escape');
  await press('Discard');
  assert.ok($('.lightbox'));
  await press('Add notes');
  assert.deepEqual(marks(), []);
  // with nothing placed, Cancel and Escape leave at once
  await press('Cancel');
  await press('Add notes');
  await key('Escape');
  assert.equal($('.picture-notes'), null);
  await key('Escape', {}, window);
});

test('a file served by the app is read with its token, and names itself', async (t) => {
  t.after(composerOpened(null));
  const { host } = await mount(
    t,
    createElement(NotesChat.Provider, { value: null }, createElement(ZoomableImage, { src: 'codex-asset:///tmp/my%20a.png?preview=2' })),
  );
  await act(() => host.querySelector('img')!.click());
  await press('Add notes');
  assert.equal($('.picture-notes').getAttribute('aria-label'), 'Notes on my a.png');
  await press('Add pin');
  await press('Add to message');
  assert.equal(loaded.at(-1), 'codex-asset:///tmp/my%20a.png?preview=2&pixels=T');
  assert.equal(received.at(-1)!.threadId, null);
  // a picture with neither a file nor words of its own
  const bare = await mount(
    t,
    createElement(NotesChat.Provider, { value: null }, createElement(ZoomableImage, { src: 'data:image/png;base64,CC' })),
  );
  await act(() => bare.host.querySelector('img')!.click());
  await press('Add notes');
  assert.equal($('.picture-notes').getAttribute('aria-label'), 'Notes on picture');
  await press('Cancel');
  await key('Escape', {}, window);
});

test('with the composer gone the draft keeps the picture, after what was typed', async () => {
  screen.composer = false;
  const note = { id: 'n', x: 0, y: 0, text: '' };
  set({ drafts: { d: { text: 'typed\n', attachments: [] } } });
  const stopped = () => false;
  assert.equal(await addNotes({ chatId: 'd', src: 'codex-asset:///a.png', name: 'a', notes: [note], stopped }), true);
  assert.equal(get().drafts.d.text, 'typed\nNotes on a:\n1. Pin');
  assert.equal(get().drafts.d.attachments.length, 1);
  assert.equal(await addNotes({ chatId: null, src: 'data:x', name: 'b', notes: [note], stopped }), true);
  assert.equal(get().drafts.home.text, 'Notes on b:\n1. Pin');
  screen.composer = true;
});

test('a frame is read at its time, and a video that cannot be read says so', async () => {
  const ok = players(false);
  assert.equal(await videoFrame('codex-asset:///v.mp4', 4), 'data:image/png;base64,AA');
  assert.deepEqual([ok.made[0].at, ok.made[0].url], [4, 'codex-asset:///v.mp4?pixels=T']);
  ok.restore();
  const bad = players(true);
  await assert.rejects(videoFrame('codex-asset:///v.mp4', 0));
  bad.restore();
});

test('Add notes on a video pauses it and marks the frame with its time', async (t) => {
  t.after(composerOpened('v'));
  const media = (window as any).HTMLMediaElement.prototype;
  let paused = 0;
  media.pause = () => void paused++;
  media.load = () => {};
  const { host } = await mount(
    t,
    createElement(
      NotesChat.Provider,
      { value: 'v' },
      createElement(FileMediaPreview, { path: '/m/clip.mp4', kind: 'video', onRetry() {}, onReady() {}, onFailure() {} }),
    ),
  );
  const video = host.querySelector('video')!;
  await act(() => void video.dispatchEvent(new window.Event('loadeddata') as any));
  Object.defineProperty(video, 'currentTime', { value: 75, configurable: true });
  const bad = players(true);
  await press('Add notes');
  bad.restore();
  assert.equal($('.picture-notes'), null);
  const ok = players(false);
  await act(async () => {
    button('Add notes').click();
    button('Add notes').click();
    await new Promise((r) => setTimeout(r, 0));
  });
  assert.equal(ok.made.length, 1);
  ok.restore();
  assert.ok(paused > 0);
  await press('Add pin');
  await press('Cancel');
  await press('Discard');
  assert.equal($('.picture-notes'), null);
  const again = players(false);
  await act(async () => {
    button('Add notes').click();
    await new Promise((r) => setTimeout(r, 0));
  });
  again.restore();
  await press('Add pin');
  await press('Add to message');
  assert.equal(received.at(-1)!.text, 'Notes on clip.mp4 at 1:15:\n1. Pin');
  assert.equal($('.picture-notes'), null);
});

test('the sketch pad draws, clears and inserts with the shared canvas code', async (t) => {
  const inserted: string[] = [];
  const { host } = await mount(t, createElement(SketchPad, { onClose() {}, onInsert: async (url: string) => (inserted.push(url), true) }));
  const canvas = host.querySelector('canvas')!;
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 100 }) as DOMRect;
  (canvas as any).setPointerCapture = () => {};
  drawn.length = 0;
  await pointer('pointerdown', canvas, 1, 1);
  await pointer('pointermove', canvas, 2, 2);
  await pointer('pointerup', canvas, 2, 2);
  await press('Eraser');
  await pointer('pointerdown', canvas, 3, 3);
  await press('Clear');
  await press('Insert');
  assert.equal(drawn.filter((d) => d.startsWith('stroke ')).length, 3);
  assert.equal(drawn.filter((d) => d.startsWith('fillRect')).length, 1);
  assert.deepEqual(inserted, ['data:image/png;base64,AA']);
});
