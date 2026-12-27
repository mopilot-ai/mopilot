// The @ list's file rows (src/components/composer/ComposerPopups.tsx): type icon, name, parent folder, ignored folders, 8 rows, states.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { createElement } from 'react';
import { fakeStore, render, flush } from './support/shell-chrome-kit.ts';
import { installNativeStub } from './support/ports/native.ts';
import { stubStore } from './support/stubs.ts';

const store = fakeStore({ threads: {}, threadOrder: [], claudeArchived: {}, cwd: '/repo' });
let files: any[] = [];
stubStore({
  useStore: store.useStore,
  currentCwdForNewChat: () => '/repo',
  threadTitle: () => '',
  searchThreads: async () => ({}),
  navigate: () => {},
  toastFailure: () => () => {},
});
installNativeStub({ search: { files: async () => ({ files }) } });
mock.module('../src/components/ui/Popover.tsx', { exports: { Popover: ({ children }: any) => children } });
mock.module('../src/components/composer/BrowserTabMentions.tsx', {
  exports: { useBrowserTabMentions: () => [], BrowserTabRows: () => null },
});
const { MentionPopup } = await import('../src/components/composer/ComposerPopups.tsx');

async function show(query: string) {
  const r = await render(
    createElement(MentionPopup, {
      anchor: document.createElement('div'),
      threadId: null,
      query,
      index: 0,
      setIndex: () => {},
      onPick: () => {},
      onPickChat: () => {},
      onPickTab: () => {},
      onClose: () => {},
    }),
  );
  await new Promise((resolve) => setTimeout(resolve, 120));
  await flush();
  return r;
}

test('file rows: a type icon, the bold name, the parent folder; build and dependency folders are dropped; 8 rows', async () => {
  files = [
    { path: 'node_modules/x/index.js', file_name: 'index.js', indices: null },
    { path: 'dist/app.js', file_name: 'app.js', indices: null },
    { path: 'a/coverage/lcov.info', file_name: 'lcov.info', indices: null },
    { path: 'docs/plan.pdf', file_name: 'plan.pdf', indices: null },
    { path: '九州行程.html', file_name: '九州行程.html', indices: null },
    { path: 'src/', file_name: 'src', match_type: 'directory', indices: null },
    ...Array.from({ length: 12 }, (_, i) => ({ path: `src/f${i}.ts`, file_name: `f${i}.ts`, indices: null })),
  ];
  const { host, unmount } = await show('a');
  try {
    const rows = [...host.querySelectorAll('.menu-item')];
    assert.equal(rows.length, 8);
    assert.deepEqual(
      rows.slice(0, 3).map((r) => r.querySelector('.file-type-icon')!.getAttribute('data-kind')),
      ['pdf', 'html', 'folder'],
    );
    assert.deepEqual(
      rows.slice(0, 3).map((r) => r.querySelector('.mention-name')!.textContent),
      ['plan.pdf', '九州行程.html', 'src'],
    );
    assert.equal(rows[0].querySelector('.mention-path > bdi')!.textContent, 'docs');
    assert.equal(rows[1].querySelector('.mention-path'), null, 'a file at the top has no folder detail');
    assert.doesNotMatch(host.textContent!, /node_modules|coverage|dist/);
  } finally {
    await unmount();
  }
});

test('a bare @ with nothing to list says how to start; an empty typed search shows nothing', async () => {
  files = [];
  const bare = await show('');
  try {
    assert.equal(bare.host.textContent, 'Type to search for files');
  } finally {
    await bare.unmount();
  }
  const typed = await show('zzz');
  try {
    assert.equal(typed.host.querySelectorAll('.menu-item').length, 0);
  } finally {
    await typed.unmount();
  }
});
