// A selection comment's dictation writes the words of the project of the chat it belongs to.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import './support/dom.ts';
import { mockTsx, mount } from './support/composer-kit.ts';

let folder: (() => string | undefined) | undefined;
mockTsx(new URL('../src/components/ui/Dictation.tsx', import.meta.url), {
  Dictation: (p: { projectFolder?: () => string | undefined }) => ((folder = p.projectFolder), null),
});
const { AnnotationComment } = await import('../src/components/composer/AnnotationComment.tsx');
const { useStore } = await import('../src/store/core.ts');
const { installNative } = await import('../src/lib/native.ts');
// the store saves what a test sets
const quiet: any = new Proxy({}, { get: () => new Proxy({}, { get: () => async () => null }) });
installNative(quiet);

test('the chat’s own project, or a new chat’s', async () => {
  useStore.setState({
    threads: { c: { id: 'c', cwd: '/work/infra/src' } as any },
    savedProjects: [
      { id: 'o', name: 'Other', roots: [{ path: '/work/other' }] },
      { id: 'p', name: 'Infra', roots: [{ path: '/work/infra' }] },
    ] as any,
    home: '/home',
    newChatProjectId: 'o',
  });
  for (const [threadId, path] of [
    ['c', '/work/infra'],
    [null, '/work/other'],
  ] as const) {
    const m = await mount(createElement(AnnotationComment, { threadId, onSave() {}, onCancel() {} }));
    assert.equal(folder!(), path);
    await m.unmount();
  }
});
