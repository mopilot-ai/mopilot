// The pages over the chat list (mobile/src/useOpenPages.ts) and the computer they need: tried at once when a chat is opened while it is away, and a refusal is the connection's to show.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot, flush } from './support/phone/component-kit';

const pagesPath = '../mobile/src/useOpenPages';
const { useOpenPages } = await import(pagesPath);

test('a chat opened with its computer away has that computer tried at once; with none there is nothing to try', async () => {
  const tried: string[] = [];
  const runtime: any = {
    snapshot: () => ({ phase: 'offline' }),
    connect: async (pair: string) => {
      tried.push(pair);
      throw new Error('Computer is offline');
    },
  };
  const clearChat = () => {};
  let pages: any;
  function Page(props: { computer?: string; chat?: string }) {
    pages = useOpenPages({ runtime, computer: null, kept: true, chat: null, clearChat, ...props });
    return null;
  }
  const root = createRoot(document.createElement('div'));
  await act(async () => root.render(createElement(Page, {})));
  assert.equal(await pages.reach(), undefined);
  assert.deepEqual(tried, []);
  await act(async () => root.render(createElement(Page, { computer: 'p_a', chat: 'c1' })));
  await flush();
  assert.deepEqual(tried, ['p_a']);
  assert.equal(await pages.reach(), undefined, 'the failure is not an error of the page');
  assert.deepEqual(tried, ['p_a', 'p_a']);
  await act(async () => root.unmount());
});
