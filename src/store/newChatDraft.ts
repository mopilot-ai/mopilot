// What a new chat's draft starts from and forgets: the defaults a new chat from the tray or Mini starts with, the Run on
// choice later drafts reuse, and clearing the draft's project.
import { native } from '../lib/native';
import { rememberedNewChatHost } from './types';
import { get, set, setPrefs, toastFailure } from './core';
import { replaceDraftHarness } from './draftHarness';
import { useSparseChoice } from './sparseChoice';

/**
 * A new chat from the tray or the Mini bar starts from the default harness's own defaults: what the
 * last new chat set up (a temporary chat, a Codex Cloud environment, its own Worktree choice) doesn't
 * carry over. The model, effort, Fast and the Worktree switch's setting come from the saved prefs.
 */
export function resetNewChatDefaults() {
  useSparseChoice.setState({ choice: null });
  set((s) => ({
    newChatTemporary: false,
    newChatCloudEnv: null,
    newChatRepositoryGroup: undefined,
    newChatWorktree: null,
    newChatWorktreeHintOff: null,
    newChatBranch: null,
    newChatWorkspace: null,
    ...replaceDraftHarness(s, null),
  }));
}
/** An explicit Run on choice changes the default for later drafts. */
export function rememberRunOn({ id, name }: { id: string; name: string }) {
  const lastNewChatHost = id === 'local' ? null : { id, name };
  if (get().prefs.lastNewChatHost?.id !== lastNewChatHost?.id) setPrefs({ lastNewChatHost });
  else void native.prefs.patch({ lastNewChatHost }, []).catch(toastFailure("Couldn't save the Run on choice"));
}

/** Clear the local project. Regular New chat uses the last Run on choice. */
export function clearNewChatProject(reuseRunOn = false) {
  const local = { newChatProjectId: 'none', newChatCwd: null, newChatRepositoryGroup: undefined };
  if (!reuseRunOn) return set((s) => (s.newChatRepositoryGroup ? { ...local, newChatCloudEnv: null } : local));
  set((s) => {
    const active = s.newChatHost?.id === s.prefs.lastNewChatHost?.id ? s.newChatHost : null;
    const remembered = rememberedNewChatHost(s.prefs, active?.path);
    return {
      ...local,
      newChatProjectId: remembered ? null : 'none',
      newChatHost: remembered,
      newChatCloudEnv: remembered || s.newChatRepositoryGroup ? null : s.newChatCloudEnv,
      newChatTemporary: false,
    };
  });
}
