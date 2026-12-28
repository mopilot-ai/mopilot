// Opening a skill from its name: the skill pane, or the SKILL.md itself with the modifier.
import { useStore } from '../store/core';
import { openPaneTab } from '../store/panes';
import { hasSidePane } from '../store/split';
import { skillName } from '../lib/skills';
import { modKey } from '../lib/platform';
import { openMessagePath } from './open';

/** The SKILL.md outside the app: an answer or a message wrote the link, so main looks at the file first, as at any path in one. */
const openFileItself = (path: string) => void openMessagePath(path, null, {}, true);

/** Beside the page; one without a side pane (MoMo, Bots, Quick Chat) opens the file itself. */
export function openSkill(path: string) {
  if (hasSidePane(useStore.getState())) openPaneTab('skill', { path, title: skillName(path) });
  else openFileItself(path);
}

/** A click on a skill's name: the skill pane, or the file itself with the modifier (as a path link opens it). */
export function openSkillClick(path: string, e: Parameters<typeof modKey>[0]) {
  if (modKey(e)) openFileItself(path);
  else openSkill(path);
}
