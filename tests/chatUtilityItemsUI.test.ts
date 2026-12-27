// Relocated session utilities remain available in the chat header across all harnesses and follow main's lineage.
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { createElement as h } from 'react';
import { click, render, popoverExports, byText } from './support/shell-chrome-kit.ts';
import { installNativeStub } from './support/ports/native.ts';
import { stubStore } from './support/stubs.ts';
import type { Thread } from '../src/store/types.ts';
let children: Record<string, any> = {};
const calls: unknown[][] = [];
let fails = false;
stubStore({
  useStore: () => ({}),
  openPaneTab: () => {},
  toast: () => {},
  toastFailure: (what: string) => (error: Error) => calls.push(['error', what, error.message]),
});
installNativeStub({
  shell: {
    reveal: async (path: string) => {
      calls.push(['reveal', path]);
    },
  },
  orchestration: {
    child: async (...args: unknown[]) => {
      calls.push(args);
      if (fails) throw new Error('busy');
      return { detached: true };
    },
  },
});
// the test replaces `children` between renders: the view reads it as it is now
const sideView = {
  get children() {
    return children;
  },
};
mock.module('../src/lib/sideSessions.ts', {
  namedExports: {
    useOrchestration: () => sideView,
    useOrchestrationSelect: (select: any) => select(sideView),
    orchestrationNow: () => sideView,
    subscribeOrchestration: () => () => {},
  },
});
let blocked: string | null = null;
mock.module('../src/session/chatMenuActions.ts', {
  namedExports: { regenerateTitleBlocked: () => blocked, regenerateChatTitle: async (id: string) => void calls.push(['title', id]) },
});
mock.module('../src/components/ui/Popover.tsx', { namedExports: popoverExports });
const { ChatUtilityItems } = await import('../src/components/titleBar/ChatUtilityItems.tsx');

test('header utilities reveal a saved file and detach linked chats without optimistic lineage edits', async () => {
  for (const id of ['codex/chat', 'claude-chat', 'acp:gemini:chat']) {
    calls.length = 0;
    fails = false;
    children = {};
    const thread = { id } as Thread;
    const view = await render(h(ChatUtilityItems, { thread }));
    assert.doesNotMatch(view.host.textContent ?? '', /Reveal session file|Detach to top level/);
    children = { [id]: { parentId: 'parent' } };
    await view.rerender(h(ChatUtilityItems, { thread: { ...thread, path: '/saved/session.jsonl' } }));
    await click(byText(view.host, 'Reveal session file'));
    await click(byText(view.host, 'Detach to top level'));
    assert.deepEqual(calls, [
      ['reveal', '/saved/session.jsonl'],
      [id, 'detach'],
    ]);
    assert.equal(children[id].detached, undefined);
    fails = true;
    await click(byText(view.host, 'Detach to top level'));
    assert.deepEqual(calls.at(-1), ['error', "Couldn't detach the session. Try again.", 'busy']);
    children = { [id]: { detached: true } };
    await view.rerender(h(ChatUtilityItems, { thread: { ...thread, path: '/saved/session.jsonl' } }));
    assert.equal(view.host.textContent?.includes('Detach to top level'), false);
    await view.unmount();
  }
});

test('Regenerate title asks for a new title, and is dimmed with the reason where the chat cannot have one', async () => {
  calls.length = 0;
  children = {};
  const view = await render(h(ChatUtilityItems, { thread: { id: 'codex/chat' } as Thread }));
  const item = () => byText(view.host, 'Regenerate title').closest('button')!;
  await click(item());
  assert.deepEqual(calls, [['title', 'codex/chat']]);
  blocked = 'Not on a machine chat';
  await view.rerender(h(ChatUtilityItems, { thread: { id: 'codex/chat', path: '/saved/session.jsonl' } as Thread }));
  assert.equal(item().disabled, true);
  assert.match(item().textContent ?? '', /Not on a machine chat/);
  await view.rerender(h(ChatUtilityItems, { thread: { id: 'codex/chat' } as Thread }));
  assert.equal(view.host.textContent, '', 'with nothing else to use the submenu is not there');
  blocked = null;
  await view.unmount();
});
