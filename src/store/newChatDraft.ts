// What a new chat's draft starts from and forgets: the defaults a new chat from the tray or Mini starts with, the Run on
// choice later drafts reuse, and clearing the draft's project.
import { native } from '../lib/native';
import { newChatStartMachine, rememberedNewChatHost } from './types';
import { get, set, setPrefs, toastFailure } from './core';
import { replaceDraftHarness } from './draftHarness';
import { newChatHostPick, unsent } from './newChatRunOn';
import type { AppState } from './state';
import { useSparseChoice } from './sparseChoice';
import { selectLocalProject } from './localProjectDraft';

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
  // picking This Mac ends a machine pick, one that no longer applied too
  set((s) => ({ ...(lastNewChatHost ? { newChatOnThisMac: false } : { newChatOnThisMac: true, newChatHost: null }), ...placed(s) }));
}

const placed = (s: AppState) => ({ newChatPlaced: (s.newChatPlaced ?? 0) + 1 });

const OUTSIDE_PROJECTS = { newChatProjectId: 'none', newChatCwd: null, newChatRepositoryGroup: undefined };

/** Clear the local project. Regular New chat uses the last Run on choice. */
export function clearNewChatProject(reuseRunOn = false) {
  if (!reuseRunOn) return set((s) => (s.newChatRepositoryGroup ? { ...OUTSIDE_PROJECTS, newChatCloudEnv: null } : OUTSIDE_PROJECTS));
  const s = get();
  // with a default named, New chat goes back to a message written for a chat without a project where it is; any other draft
  // starts where Settings says, its message kept
  if (!s.prefs.newChatMachine || !unsent(s.drafts.home) || !withoutProject(s)) startWhereSettingsSays();
}

/** The draft is a kept chat outside any project already: on a machine, or on this computer. */
function withoutProject(s: AppState) {
  if (s.newChatTemporary || s.newChatRepositoryGroup) return false;
  // nothing picked is the latest chat's project, and with no projects none
  return !!newChatHostPick(s) || s.newChatProjectId === 'none' || (!s.newChatCwd && !s.savedProjects.length);
}

/** A new draft outside any local project, on the machine Settings (or the last Run on choice) names. */
function startWhereSettingsSays() {
  set((s) => {
    const active = s.newChatHost?.id === newChatStartMachine(s.prefs)?.id ? s.newChatHost : null;
    const remembered = rememberedNewChatHost(s.prefs, active?.path);
    return {
      ...OUTSIDE_PROJECTS,
      newChatProjectId: remembered ? null : 'none',
      newChatHost: remembered,
      newChatCloudEnv: remembered || s.newChatRepositoryGroup ? null : s.newChatCloudEnv,
      newChatTemporary: false,
      newChatOnThisMac: false,
      ...placed(s),
    };
  });
}

/**
 * A chat without a project asked for by name (New Standalone Chat, /Chat, the project menu, a text link): it starts where
 * Settings starts those, a temporary chat on this computer. `inDraft`: This Mac picked in Run on for this draft stays.
 */
export function startWithoutProject(inDraft: boolean) {
  const s = get();
  if (!s.prefs.newChatMachine || s.newChatTemporary || (inDraft && s.newChatOnThisMac && !s.newChatHost)) return selectLocalProject('none');
  startWhereSettingsSays();
}

/** What says where the draft runs: any of it changed is another choice. */
const PLACE = [
  ...(['newChatProjectId', 'newChatCwd', 'newChatHost', 'newChatOnThisMac'] as const),
  ...(['newChatCloudEnv', 'newChatRepositoryGroup', 'newChatPlaced'] as const),
];

/**
 * A Run on choice made by hand ends once its message has gone out (`started`: the draft it went from), or with a chat that
 * takes no message. It stays while a message is in the box, and so does a draft placed elsewhere meanwhile.
 */
export function endRunOnPick(started: AppState) {
  const s = get();
  const pick = newChatHostPick(started);
  const byHand = pick ? !pick.remembered : started.newChatOnThisMac;
  if (!s.prefs.newChatMachine || !byHand || s.newChatTemporary || unsent(s.drafts.home)) return;
  if (PLACE.every((k) => s[k] === started[k])) startWhereSettingsSays();
}
