// The chip above the composer while an edited message waits, on a session that rewinds there itself: it says the files come
// back (or why they stay), and Undo drops the pending rewind.
import {
  test,
  assert,
  $,
  click,
  mount,
  createElement,
  SwitchChip,
  store,
  EMPTY_SESSION,
  sessionOf,
} from './support/harness-picker-ui/fixture.ts';

test('the chip says what the rewind will do, and Undo cancels it', async () => {
  const pendingSwitch = { harness: 'acp:opencode', model: null, modelLabel: '', mode: 'auto', restart: { keep: 1, restore: true } };
  store.reset({ ...store.getState(), sessions: { c: { ...EMPTY_SESSION, pendingSwitch, acp: { rewind: { files: true } } } } });
  await mount(createElement(SwitchChip, { threadId: 'c' }));
  assert.match(document.body.textContent!, /Rewinds to here: later messages and their file changes are undone/);
  await click($('[aria-label="Cancel restart"]'));
  assert.equal(sessionOf('c').pendingSwitch, null);
});

test('a pending rewind with no files promised says what happens to them', async () => {
  for (const [files, said] of [
    [true, /files stay as they are/],
    [false, /not a git folder/],
  ] as const) {
    const pendingSwitch = { harness: 'acp:opencode', model: null, modelLabel: '', mode: 'auto', restart: { keep: 1 } };
    store.reset({ ...store.getState(), sessions: { c: { ...EMPTY_SESSION, pendingSwitch, acp: { rewind: { files } } } } });
    document.body.innerHTML = '';
    await mount(createElement(SwitchChip, { threadId: 'c' }));
    assert.match(document.body.textContent!, said);
  }
});
