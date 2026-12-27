// Runs a project's environment action (the title bar's Actions, ⇧⌘D) in a terminal tab that stays when the command ends, so what it printed can be read.
import { openPaneTab } from '../store/panes';
import { shellScript } from '../lib/platform';
import type { EnvAction } from '../lib/environments';

export const runEnvironmentAction = (action: Pick<EnvAction, 'name' | 'command'>, cwd: string) =>
  openPaneTab('terminal', { cwd, title: action.name, command: shellScript(action.command), keepOutput: true });
