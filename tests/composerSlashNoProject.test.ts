// The composer's /Chat ("Don't work in a project") starts where Settings starts chats without a project.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act } from 'react';
import './support/dom.ts';
import './support/composer-kit.ts';
import { mountComposer, reset, settle, store } from './support/composer-setup.ts';

test('"Chat" starts without a project where Settings says those chats start', async () => {
  reset();
  const studio = { id: 'ssh:studio', name: 'Studio' };
  const m = await mountComposer({ threadId: 't1' });
  try {
    await act(async () =>
      store.set({
        prefs: { ...store.get().prefs, newChatMachine: studio, hostFolders: { [studio.id]: '/srv/b' } },
        newChatTemporary: false,
      }),
    );
    await m.type('/chat');
    await m.key('Enter');
    await settle();
    assert.deepEqual([store.get().newChatHost?.id, store.get().newChatHost?.path], [studio.id, '/srv/b']);
  } finally {
    await m.unmount();
  }
});
