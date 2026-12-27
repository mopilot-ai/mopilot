// The notes editor while it adds, what it keeps of a video's frame, and where the keyboard and undo go.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  window,
  createElement,
  act,
  NotesChat,
  FileMediaPreview,
  composerOpened,
  received,
  $,
  button,
  press,
  key,
  pointer,
  marks,
  sized,
  type,
  picture,
  mount,
  pixels,
  disk,
  players,
} from './support/picture-notes-kit.ts';

const toasts = () => (get().toasts ?? []).length;
const { get } = await import('../src/store/core.ts');
const open = async (host: HTMLElement) => {
  await act(() => host.querySelector('img')!.click());
  await press('Add notes');
};
const focused = () => document.activeElement;
const nth = (i = 0) => document.querySelectorAll<HTMLElement>('.picture-note-mark')[i];

test('while the picture is added nothing can be changed, and Cancel or Escape stops the add', async (t) => {
  t.after(composerOpened('busy'));
  const before = received.length;
  const { host, root } = await mount(t, picture('busy', { path: '/x/busy.png' }));
  await open(host);
  await press('Add pin');
  await press('Add pin');
  await press('Undo');
  let done!: (path: string | null) => void;
  const slow = () => (disk.save = () => new Promise((r) => (done = r)));
  slow();
  await act(() => button('Add to message').focus());
  await press('Add to message');
  // what had the keyboard is disabled: the dialog holds it
  assert.equal(focused(), $('.picture-notes'));
  assert.ok($('.picture-notes-body').hasAttribute('inert'));
  for (const name of ['Add pin', 'Add box', 'Undo', 'Redo', 'Add to message']) assert.equal(button(name).disabled, true, name);
  await key('z', { metaKey: true });
  assert.equal(marks().length, 1);
  await key('Tab');
  assert.equal(focused(), button('Cancel'));
  await key('Tab');
  assert.equal(focused(), button('Cancel'));
  await press('Cancel');
  await act(async () => done('/tmp/late.png'));
  assert.equal(received.length, before);
  assert.equal($('.picture-notes-body').hasAttribute('inert'), false);
  assert.equal(marks().length, 1);
  // Escape stops it too, and a stopped add that then fails says nothing
  slow();
  await press('Add to message');
  await key('Escape');
  const said = toasts();
  await act(async () => done(null));
  assert.equal(toasts(), said);
  assert.equal($('.picture-notes [role="alert"]'), null);
  // left and opened again while adding: what was written since stays
  slow();
  await press('Add to message');
  await act(() => root.render(createElement('div')));
  await act(() => root.render(picture('busy', { path: '/x/busy.png' })));
  await open(host);
  await type($('input[aria-label="Text of note 1"]'), 'newer');
  await act(async () => done('/tmp/first.png'));
  assert.equal(received.length, before + 1);
  await press('Cancel');
  await press('Discard');
  disk.save = async () => '/tmp/marked.png';
});

test('the keyboard stays in the editor, and an arrow that moves nothing is no step', async (t) => {
  t.after(composerOpened('keys'));
  const { host } = await mount(t, picture('keys', { path: '/x/keys.png' }));
  await open(host);
  sized();
  const surface = $('.picture-notes-surface');
  await pointer('pointerdown', surface, 0, 50);
  await pointer('pointerup', surface, 0, 50);
  await press('Add pin');
  await press('Undo');
  await act(() => nth().focus());
  await key('ArrowLeft');
  assert.equal(button('Redo').disabled, false);
  // a held key is one step
  await key('ArrowRight');
  await key('ArrowRight', { repeat: true });
  await key('ArrowRight', { repeat: true });
  assert.equal(nth().parentElement!.style.left, '3%');
  await press('Undo');
  assert.equal(nth().parentElement!.style.left, '0%');
  // Keep editing gives the chosen pin the keyboard back
  await act(() => nth().focus());
  await key('Escape');
  await act(() => button('Keep editing').focus());
  await press('Keep editing');
  assert.equal(focused(), nth());
  await act(() => button('Cancel').focus());
  await press('Cancel');
  await act(() => button('Keep editing').focus());
  await press('Keep editing');
  assert.equal(focused(), $('.picture-notes'));
  // Undo until it disables
  await act(() => button('Undo').focus());
  await press('Undo');
  assert.equal(button('Undo').disabled, true);
  assert.equal(focused(), $('.picture-notes'));
  await press('Cancel');
});

test("a video's unfinished notes come back at their second, never on another picture", async (t) => {
  t.after(composerOpened('frames'));
  const media = (window as any).HTMLMediaElement.prototype;
  media.pause = () => {};
  media.load = () => {};
  const clip = (path: string) =>
    createElement(
      NotesChat.Provider,
      { value: 'frames' },
      createElement(FileMediaPreview, { key: path, path, kind: 'video', onRetry() {}, onReady() {}, onFailure() {} }),
    );
  const { host, root } = await mount(t, createElement('div'));
  const made: any[] = [];
  const addNotesAt = async (path: string, time: number) => {
    await act(() => root.render(createElement('div')));
    await act(() => root.render(clip(path)));
    const video = host.querySelector('video')!;
    await act(() => void video.dispatchEvent(new window.Event('loadeddata') as any));
    Object.defineProperty(video, 'currentTime', { value: time, configurable: true });
    await act(() => button('Add notes').focus());
    const player = players(false);
    await act(async () => {
      button('Add notes').click();
      await new Promise((r) => setTimeout(r, 0));
    });
    player.restore();
    made.splice(0, made.length, ...player.made);
    return made.map((v) => v.at);
  };
  await addNotesAt('/a/demo.mp4', 12.3456);
  await press('Add pin');
  // another video of that name, at that time
  await addNotesAt('/b/demo.mp4', 12.3456);
  assert.deepEqual(marks(), []);
  await key('Escape');
  // closing gives the button the keyboard back
  assert.equal(focused(), button('Add notes'));
  assert.deepEqual(await addNotesAt('/a/demo.mp4', 12.41), [12.3456]);
  assert.deepEqual(marks(), ['Note 1, pin']);
  // recorded anew: the frame on screen, with nothing on it
  pixels.url = 'data:image/png;base64,ZZ';
  assert.deepEqual(await addNotesAt('/a/demo.mp4', 12.41), [12.3456, 12.41]);
  assert.deepEqual(marks(), []);
  pixels.url = 'data:image/png;base64,AA';
  // every note deleted: the next one is the frame on screen
  await addNotesAt('/a/demo.mp4', 12.3456);
  await press('Delete note 1');
  assert.deepEqual(await addNotesAt('/a/demo.mp4', 12.9), [12.9]);
});
