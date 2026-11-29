// Audio draft persistence and boot recovery surface storage failures while retaining editable input.
import { test, mock, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { loadStore, impl, resetAll, flush, bootImpls, callsOf } from './support/store-harness.ts';
mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
const { store: S, resetState } = await loadStore();
beforeEach(() => {
  resetState();
  resetAll();
  bootImpls();
});
const audio: any = { kind: 'audio', path: '/keep.wav', name: 'Audio' };

test('audio draft persistence reports a failed write and clearing the final audio reference also persists', async () => {
  impl['speech.draft'] = async () => {
    throw new Error('disk full');
  };
  assert.deepEqual(S.buildInput('', [audio]), [{ type: 'localAudio', path: '/keep.wav' }]);
  S.setDraft('chat', { text: 'Keep', attachments: [audio] });
  await flush();
  assert.equal(S.useStore.getState().drafts.chat.text, 'Keep');
  assert.match(S.useStore.getState().toasts.at(-1)!.text, /Could not save the draft/);
  impl['speech.draft'] = async () => undefined;
  S.setDraft('chat', { text: '', attachments: [] });
  await flush();
  assert.equal(callsOf('speech.draft').length, 2);
});

test('failed boot recovery is visible; a successful recovery restores audio alongside initial preferences', async () => {
  impl['speech.drafts'] = async () => {
    throw new Error('unreadable');
  };
  await S.boot();
  await flush();
  assert.match(
    S.useStore
      .getState()
      .toasts.map((t) => t.text)
      .join('\n'),
    /Could not restore audio drafts/,
  );
  resetState();
  resetAll();
  bootImpls();
  impl['speech.drafts'] = async () => ({ home: { text: 'Recovered', attachments: [audio] } });
  await S.boot();
  assert.equal(S.useStore.getState().drafts.home.text, 'Recovered');
  assert.equal(S.useStore.getState().drafts.home.attachments[0].kind, 'audio');
});

const image = (path: string): any => ({ kind: 'image', path, name: path });
const toastTexts = () =>
  S.useStore
    .getState()
    .toasts.map((t) => t.text)
    .join('\n');

test('a typed draft is saved after a pause, so a restart finds it', async () => {
  S.setDraft('chat', { text: 'Half a thought', attachments: [] });
  await flush();
  assert.equal(callsOf('speech.textDraft').length, 0);
  mock.timers.tick(1_000);
  await flush();
  assert.equal(callsOf('speech.textDraft').length, 1);
  assert.equal(callsOf('speech.draft').length, 0, 'a draft without audio stays out of the audio store');
});

test('typed drafts come back alongside audio ones; a failed read of them is visible', async () => {
  impl['speech.textDrafts'] = async () => ({ chat: { text: 'Typed', attachments: [] } });
  impl['speech.drafts'] = async () => ({ home: { text: 'Recorded', attachments: [audio] } });
  await S.boot();
  assert.equal(S.useStore.getState().drafts.chat.text, 'Typed');
  assert.equal(S.useStore.getState().drafts.home.text, 'Recorded');
  resetState();
  resetAll();
  bootImpls();
  impl['speech.textDrafts'] = async () => {
    throw new Error('unreadable');
  };
  await S.boot();
  await flush();
  assert.match(toastTexts(), /Could not restore unsent drafts/);
});

test('Quick Chat takes back no typed drafts and keeps none', async () => {
  impl['speech.textDrafts'] = async () => ({ home: { text: 'Main window text', attachments: [] } });
  await S.boot({ quickChat: true });
  assert.equal(callsOf('speech.textDrafts').length, 0);
  assert.equal(S.useStore.getState().drafts.home, undefined);
  S.setDraft('home', { text: 'Quick', attachments: [] });
  mock.timers.tick(1_000);
  await flush();
  assert.equal(callsOf('speech.textDraft').length, 0);
});

test('restored images get their previews back; one whose file is gone leaves the draft with a notice', async () => {
  impl['speech.textDrafts'] = async () => ({
    home: { text: 'With pictures', attachments: [image('/here.png'), image('/gone.png')] },
    gone: { text: '', attachments: [image('/also-gone.png')] },
  });
  impl['fs.readImageDataUrl'] = async (p: string) => (p === '/here.png' ? 'data:image/png;base64,AA' : null);
  await S.boot();
  await flush();
  const home = S.useStore.getState().drafts.home;
  assert.deepEqual(
    home.attachments.map((a) => [a.path, a.previewUrl]),
    [['/here.png', 'data:image/png;base64,AA']],
  );
  assert.deepEqual(S.useStore.getState().drafts.gone.attachments, []);
  assert.match(toastTexts(), /2 images attached to unsent drafts are gone/);
});

test('one missing image is named in the singular, and a draft cleared meanwhile is left alone', async () => {
  impl['speech.textDrafts'] = async () => ({ home: { text: '', attachments: [image('/gone.png')] } });
  let release!: (v: null) => void;
  impl['fs.readImageDataUrl'] = () => new Promise((r) => (release = r));
  await S.boot();
  S.useStore.setState((s) => ({ drafts: { ...s.drafts, home: undefined as any } }));
  release(null);
  await flush();
  assert.equal(S.useStore.getState().drafts.home, undefined);
  assert.match(toastTexts(), /An image attached to an unsent draft is gone/);
});
