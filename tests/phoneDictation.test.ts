// Dictating on the phone (#6151 G5): the mic listens at once and the words appear after what was typed; typing, sending, another app or leaving ends it without losing text; refusals lead to Settings; the computer's transcription stays a switch away.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, click, createElement, createRoot, flush, inputText } from './support/phone/component-kit';
import { withOutbox } from './support/phone/outbox-kit';
import { fakeDraft } from './support/phone/drafts';
import { fakeMedia } from './support/phone/m3';
import { useState } from 'react';

const menuPath = '../mobile/src/components/DictationMenu';
const hookPath = '../mobile/src/remote/useDictation';
const composerPath = '../mobile/src/components/ChatComposer';
const dictationPath = '../mobile/src/platform/dictation';
const { DictationMenu, dictationEngine } = await import(menuPath);
const { finishing, useDictation } = await import(hookPath);
const { ChatComposer } = await import(composerPath);
const { nativeDictation } = await import(dictationPath);
const g = globalThis as any;
const load = nativeDictation.load;
const WAIT = finishing.wait;

const mounted: any[] = [];
async function unmountAll() {
  for (const old of mounted.splice(0)) await act(async () => old.unmount());
  document.body.replaceChildren();
}
afterEach(async () => {
  await unmountAll();
  nativeDictation.load = load;
  finishing.wait = WAIT;
  dictationEngine.picked = 'phone';
  delete process.env.EXPO_PUBLIC_MOPILOT_DICTATION;
  g.__phoneOpenedSettings = undefined;
});

function fake(answers: (string | Error | Promise<string>)[] = []) {
  const calls: string[] = [];
  let run = 0;
  let listener: (heard: any) => void = () => {};
  return {
    calls,
    hear: async (event: object, of = run) => {
      await act(async () => listener({ run: of, ...event }));
    },
    get run() {
      return run;
    },
    native: {
      start: async (next: number) => {
        run = next;
        calls.push('start');
        const answer = answers.shift() ?? 'ok';
        if (answer instanceof Error) throw answer;
        return answer;
      },
      finish: () => calls.push('finish'),
      cancel: () => calls.push('cancel'),
      listen: (next: (heard: any) => void) => ((listener = next), () => {}),
    },
  };
}

/** A composer-like owner of the draft, with the menu under it. */
async function menu(native: any, over: { draft?: string; preview?: boolean } = {}) {
  await unmountAll();
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push(root);
  const draft = { value: over.draft ?? '' };
  const busy: boolean[] = [];
  const held: { type: (text: string) => void; close: () => void } = { type: () => {}, close: () => {} };
  const onBusy = (b: boolean) => {
    busy.push(b);
  };
  function Owner() {
    const [text, setText] = useState(draft.value);
    const [open, setOpen] = useState(true);
    draft.value = text;
    held.type = setText;
    held.close = () => setOpen(false);
    return createElement(DictationMenu, {
      native,
      open,
      draft: text,
      setDraft: setText,
      onBusy,
      voice: (hold: (b: boolean) => void) => createElement('button', { onClick: () => hold(true) }, 'voice note'),
      preview: over.preview,
    });
  }
  await act(async () => root.render(createElement(Owner)));
  await flush();
  return {
    host,
    draft,
    busy,
    type: async (text: string) => {
      await act(async () => held.type(text));
      await flush();
    },
    close: async () => {
      await act(async () => held.close());
      await flush();
    },
    text: () => host.textContent!,
  };
}

test('opening listens at once and the words go after what was typed, restarts included', async () => {
  const f = fake();
  const v = await menu(f.native, { draft: 'Please', preview: true });
  assert.deepEqual(f.calls, ['start']);
  assert.match(v.text(), /Listening 0:00/);
  assert.equal(v.busy.at(-1), true);
  assert.doesNotMatch(v.text(), /On your computer/, 'the switch waits while it listens');
  await f.hear({ type: 'words', text: 'fix the', ends: false });
  await f.hear({ type: 'words', text: 'fix the test', ends: true });
  await f.hear({ type: 'words', text: 'then push', ends: false });
  assert.equal(v.draft.value, 'Please fix the test then push');
  assert.match(v.text(), /Please fix the test then push/);
  await f.hear({ type: 'level', level: 0.5 });
  await f.hear({ type: 'level', level: 1 }, f.run + 100);
  await click('Stop dictating');
  assert.match(v.text(), /Transcribing…/);
  assert.equal(f.calls.at(-1), 'finish');
  await f.hear({ type: 'words', text: 'then push it', ends: true });
  await f.hear({ type: 'end', failed: false });
  assert.equal(v.draft.value, 'Please fix the test then push it');
  assert.match(v.text(), /Start dictating/);
  assert.equal(v.busy.at(-1), false);
  await click('Start dictating');
  assert.match(v.text(), /Listening/);
});

test('a stop that gets no last words gives up after a moment, keeping what it has', async () => {
  finishing.wait = 1;
  const f = fake();
  const v = await menu(f.native);
  await f.hear({ type: 'words', text: 'hello', ends: false });
  await click('Stop dictating');
  await act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
  assert.match(v.text(), /Start dictating/);
  assert.equal(v.draft.value, 'hello');
  assert.equal(f.calls.at(-1), 'cancel');
});

test('typing, sending or closing ends it and nothing heard later changes the field', async () => {
  const f = fake();
  const v = await menu(f.native);
  await f.hear({ type: 'words', text: 'one', ends: false });
  await v.type('one two typed');
  assert.match(v.text(), /Start dictating/);
  const first = f.run;
  await f.hear({ type: 'words', text: 'late', ends: false }, first);
  assert.equal(v.draft.value, 'one two typed');
  await click('Start dictating');
  await f.hear({ type: 'words', text: 'three', ends: false });
  // a send clears the field
  await v.type('');
  assert.match(v.text(), /Start dictating/);
  await click('Start dictating');
  await v.close();
  assert.equal(f.calls.at(-1), 'cancel');
});

test('another app taking the microphone, or leaving the app, pauses it; Resume goes on after the words so far', async () => {
  const f = fake(['ok', 'ok', 'busy', 'ok']);
  const v = await menu(f.native);
  await f.hear({ type: 'words', text: 'first', ends: false });
  await f.hear({ type: 'interrupted' });
  assert.match(v.text(), /Paused: another app is using the microphone\./);
  await click('Resume dictating');
  await f.hear({ type: 'words', text: 'second', ends: false });
  assert.equal(v.draft.value, 'first second');
  await act(async () => g.__phoneAppState('inactive'));
  assert.match(v.text(), /Listening/);
  await act(async () => g.__phoneAppState('background'));
  assert.match(v.text(), /Paused/);
  await act(async () => g.__phoneAppState('background'));
  await click('Resume dictating');
  assert.match(v.text(), /Paused/, 'the microphone is still taken');
  await click('Done');
  assert.match(v.text(), /Start dictating/);
});

test('a refused permission leads to Settings; no offline language, a failure and a recognizer error say so', async () => {
  const mic = fake(['mic-denied']);
  const one = await menu(mic.native);
  assert.match(one.text(), /Allow microphone access for MoPilot to dictate\./);
  await click('Open Settings');
  assert.equal(g.__phoneOpenedSettings, true);
  const speech = await menu(fake(['speech-denied']).native);
  assert.match(speech.text(), /Allow Speech Recognition for MoPilot to dictate\./);
  const none = await menu(fake(['unavailable', 'cancelled']).native);
  assert.match(none.text(), /cannot recognize speech offline/);
  await click('Try again');
  assert.match(none.text(), /Start dictating/);
  const thrown = await menu(fake([new Error('The audio system is busy.')]).native);
  assert.match(thrown.text(), /The audio system is busy\./);
  const f = fake();
  const heard = await menu(f.native);
  await f.hear({ type: 'end', failed: true });
  assert.match(heard.text(), /Couldn’t hear you\. Try again\./);
});

test('an answer that comes after the menu closed is dropped, granted or failed', async () => {
  for (const settle of ['resolve', 'reject'] as const) {
    let done: (value: any) => void = () => {};
    const waiting = new Promise<string>((resolve, reject) => {
      done = settle === 'resolve' ? resolve : reject;
    });
    const f = fake([waiting]);
    const v = await menu(f.native);
    assert.match(v.text(), /Starting…/);
    await v.close();
    await act(async () => done(settle === 'resolve' ? 'ok' : new Error('late')));
    await flush();
    assert.match(v.text(), /Start dictating/);
  }
});

test('the switch picks the computer’s transcription, remembered, and nothing listens there', async () => {
  const f = fake();
  const v = await menu(f.native);
  await click('Stop dictating');
  await f.hear({ type: 'end', failed: false });
  await click('On your computer');
  assert.match(v.text(), /voice note/);
  await click('voice note');
  assert.equal(v.busy.at(-1), true);
  assert.doesNotMatch(v.text(), /On this iPhone/);
  const again = await menu(fake().native);
  assert.match(again.text(), /voice note/);
  await click('On this iPhone');
  assert.match(again.text(), /Start dictating/);
});

const composerProps = (over: Record<string, unknown> = {}) => {
  const runtime: any = { snapshot: () => ({ selectedPair: 'p', generation: 1 }), request: async () => ({}) };
  withOutbox(runtime);
  return {
    drafts: fakeDraft(''),
    request: runtime.request,
    chatId: 'c',
    media: fakeMedia().media,
    items: [],
    busy: false,
    send: () => true,
    guard: (s: () => void) => s,
    onVoiceBusy: () => {},
    placeholder: 'Message',
    focusKey: 'message',
    autoFocus: false,
    running: false,
    stopDisabled: false,
    menuOpen: false,
    ...over,
  };
};
async function composer(over: Record<string, unknown> = {}) {
  await unmountAll();
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push(root);
  const props = composerProps(over);
  await act(async () => root.render(createElement(ChatComposer, props)));
  await flush();
  return { host, props };
}

test('in the chat the mic dictates on a build with the flag, and opens the voice note without it', async () => {
  const f = fake();
  nativeDictation.load = () => ({
    start: f.native.start,
    finish: f.native.finish,
    cancel: f.native.cancel,
    addListener: (_name: string, listener: any) => (f.native.listen(listener), { remove: () => {} }),
  });
  const plain = await composer();
  await click('Dictate');
  assert.match(plain.host.textContent!, /Record voice note/);
  assert.deepEqual(f.calls, []);
  process.env.EXPO_PUBLIC_MOPILOT_DICTATION = '1';
  const on = await composer();
  await click('Dictate');
  assert.deepEqual(f.calls, ['start']);
  await f.hear({ type: 'words', text: 'hello there', ends: false });
  assert.equal((on.props.drafts as any).get(), 'hello there');
  // the field's own typing ends it
  await inputText('Message', 'hello');
  assert.equal(f.calls.at(-1), 'cancel');
});

test('on the new-chat sheet the words show in the sheet, and the computer’s transcript fills the field and closes it', async () => {
  const sheetPath = '../mobile/src/components/NewChatVoice';
  const { NewChatVoice } = await import(sheetPath);
  const closed: boolean[] = [];
  const text = { value: 'Start' };
  const media = fakeMedia().media;
  const draw = async () => {
    await unmountAll();
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    mounted.push(root);
    function Owner() {
      const [value, setValue] = useState(text.value);
      text.value = value;
      const request = async (method: string) => (method === 'chat.attach' ? { id: 'a', uploadId: 'a' } : { text: ' from the computer ' });
      return createElement(NewChatVoice, {
        media,
        request,
        caps: null,
        text: value,
        setText: setValue,
        open: true,
        used: () => closed.push(true),
      });
    }
    await act(async () => root.render(createElement(Owner)));
    await flush();
    return host;
  };
  const plain = await draw();
  assert.match(plain.textContent!, /Record voice note/);
  await click('Record voice note');
  await click('Stop and transcribe');
  await flush();
  await click('Use text');
  assert.equal(text.value, 'Start from the computer');
  assert.deepEqual(closed, [true]);
  text.value = 'Start';
  const f = fake();
  process.env.EXPO_PUBLIC_MOPILOT_DICTATION = '1';
  nativeDictation.load = () => ({
    start: f.native.start,
    finish: f.native.finish,
    cancel: f.native.cancel,
    addListener: (_name: string, listener: any) => (f.native.listen(listener), { remove: () => {} }),
  });
  const on = await draw();
  await f.hear({ type: 'words', text: 'a task', ends: false });
  assert.match(on.textContent!, /Start a task/);
  assert.equal(text.value, 'Start a task');
});

test('a second start while one is under way, and a stop with nothing listening, do nothing', async () => {
  const f = fake();
  let held: any;
  function Owner() {
    held = useDictation(f.native, '', () => {});
    return null;
  }
  await unmountAll();
  const root = createRoot(document.createElement('div'));
  mounted.push(root);
  await act(async () => root.render(createElement(Owner)));
  await act(async () => held.finish());
  assert.deepEqual(f.calls, []);
  await act(async () => {
    void held.start();
    void held.start();
  });
  assert.deepEqual(f.calls, ['start']);
});
