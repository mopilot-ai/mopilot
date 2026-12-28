// "Hand to bot" when the chat is followed but the bot cannot be told yet: the toast says both, with why.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { createElement as h } from 'react';
import { render, click, byText, flush } from './support/shell-chrome-kit.ts';
import { popoverStubs } from './support/stubs.ts';
import { stubBotLeaves } from './support/botLeaves.ts';
import { useFakeNative } from './support/ports/native.ts';

const toasts: any[] = [];
stubBotLeaves(mock);
mock.module('../src/lib/flags.ts', { namedExports: { useFlag: () => true } });
mock.module('../src/components/ui/Popover.tsx', {
  namedExports: { ...popoverStubs({ item: 'button', closeOnPick: true }), SubMenu: ({ children }: any) => h('div', null, children) },
});
mock.module('../src/store/core.ts', {
  namedExports: { toast: (...args: any[]) => toasts.push(args), threadTitle: (t: any) => t.title },
});

const { HandToBotMenu } = await import('../src/components/bots/HandToBot.tsx');
const { refreshMolly } = await import('../src/components/bots/useMolly.ts');

test('a chat handed over to a bot that cannot be told yet says it is followed, and why', async (t) => {
  useFakeNative(t, {
    molly: {
      state: async () => ({ ok: true, dir: '/tmp', bots: [{ id: 'b1', name: 'Molly' }] }),
      onChanged: () => () => undefined,
      hand: async () => ({ notTold: "The bot's agent is signed out." }),
    },
  });
  await refreshMolly();
  const view = await render(h(HandToBotMenu, { thread: { id: 'chat-1', title: 'Fix login' } as never }));
  await click(byText(view.host, 'Molly'));
  await flush();
  assert.deepEqual(toasts.at(-1), ["Molly follows this chat now and will be told later. The bot's agent is signed out.", 'error']);
  await view.unmount();
});
