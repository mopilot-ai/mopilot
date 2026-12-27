// The saved secrets as a window lists them (Settings, "Add a secret"): names, chats and last use, never a value.
import { useCallback, useEffect, useState } from 'react';
import { native } from '../../lib/native';
import type { SavedSecretRow } from '../../lib/native/secrets';
import { ignoring } from '../../lib/ignored';
import { threadTitle, useStore } from '../../store/core';

export function useSavedSecrets() {
  const [rows, setRows] = useState<SavedSecretRow[]>([]);
  // the window knows each chat's title; main's copy is empty for some agents
  const threads = useStore((s) => s.threads);
  const load = useCallback(() => {
    native.secrets.list().then(setRows).catch(ignoring('list the saved secrets'));
  }, []);
  useEffect(load, [load]);
  const chatName = (s: SavedSecretRow) => (s.chatId && threads[s.chatId] ? threadTitle(threads[s.chatId]) : 'No chat');
  return { rows, load, chatName };
}
