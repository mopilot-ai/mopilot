// A moved chat's folder on its row, whichever list the row came from.
import { useStore } from './core';

// A harness goes on listing a moved chat under the session it started with, in the old folder: main's record says where it is.
useStore.subscribe((s, prev) => {
  if (s.threads === prev.threads && s.chatMoved === prev.chatMoved) return;
  let threads: typeof s.threads | null = null;
  for (const [id, { cwd }] of Object.entries(s.chatMoved)) {
    const t = s.threads[id];
    // without the harness's own project id the saved link (meta.projectId) files the chat
    if (t && (t.cwd !== cwd || t.projectId)) (threads ??= { ...s.threads })[id] = { ...t, cwd, projectId: null };
  }
  if (threads) useStore.setState({ threads });
});
