// The composer hands its attachment tray the chat it is in (an annotation's comment is dictated for that chat), and takes
// the keyboard back once a comment is saved, so that a second Enter sends the message.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { realPaths } from './support/composer-goal-modules.ts';
import { importsToStubWithChatVisibility as importsToStub } from './support/source-modules.ts';
import './support/dom.ts';
import { cap, f } from './support/composer-goal-fakes.ts';

(globalThis as any).requestAnimationFrame = (fn: FrameRequestCallback) => {
  fn(0);
  return 1;
};
(globalThis as any).cancelAnimationFrame = () => {};
const { act, createElement } = await import('react');
const { createRoot } = await import('react-dom/client');
let chip: any;
// stands for src/lib/annotations: the composer's list after an edit is all this test needs of it
f.editSelection = (items: unknown[]) => [...items];
f.useComposerDrop = () => ({ dragOver: false, drop: {} });
f.SelectionChip = (props: any) => {
  chip = props;
  return null;
};
for (const [file, names] of importsToStub(realPaths.map((p) => new URL('../' + p, import.meta.url))))
  mock.module(file, { namedExports: Object.fromEntries([...names].map((name) => [name, f[name] ?? (() => null)])) });
const { Composer } = await import('../src/components/composer/Composer.tsx');

test('saving an annotation’s comment gives the keyboard back to the message box', async () => {
  f.state = {
    drafts: { main: { attachments: [{ kind: 'selection', name: 's', path: 's', text: 'picked', annotationId: 'a' }] } },
    chatConfig: {},
    runtime: {},
    prefs: { permission: 'default' },
    threads: { main: {} },
    threadOrder: [],
    claudeArchived: {},
    segments: {},
    conn: 'idle',
  };
  f.session = { queue: [], tasks: [], queued: [], plan: false, acp: {}, runningElsewhere: false };
  Object.assign(f, { cap, harness: 'codex', basic: null, off: null, blocked: null, sent: [], notices: [], refs: [], provider: null });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host as any);
  await act(async () => root.render(createElement(Composer, { threadId: 'main', variant: 'thread' })));
  assert.equal(chip.threadId, 'main');
  (document.activeElement as HTMLElement | null)?.blur();
  await act(async () => chip.onEdit(0, 'why?'));
  assert.equal(document.activeElement, host.querySelector('textarea'));
  await act(async () => root.unmount());
  host.remove();
});
