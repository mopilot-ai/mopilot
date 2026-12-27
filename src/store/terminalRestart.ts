// After a person switches the Claude Code or Codex login: offer to restart the terminal chats still on the old one.
import { native } from '../lib/native';
import { errorText, ignoring } from '../lib/ignored';
import { toast } from './core';

const LABEL = { claude: 'Claude Code', codex: 'Codex' } as const;

async function restart(agent: keyof typeof LABEL) {
  const failed = (why: string) => toast(`Couldn't restart the terminal: ${why}`, 'error');
  try {
    const r = await native.terminalChats.restartOnAccount(agent);
    if (r.error) failed(r.error);
  } catch (e) {
    failed(errorText(e));
  }
}

/** Says how many terminals are still on the old account, with a button that restarts them; nothing when none are. */
export async function offerTerminalRestart(agent: keyof typeof LABEL) {
  try {
    const { count, working, startOver } = await native.terminalChats.oldAccount(agent);
    if (!count) return;
    const one = count === 1;
    let text = `${count} ${LABEL[agent]} terminal${one ? '' : 's'} still use${one ? 's' : ''} the old account.`;
    if (startOver) text += ` ${startOver} will start over.`;
    else if (working) text += ` ${working} ${working === 1 ? 'is' : 'are'} still working.`;
    toast(text, 'info', { duration: 15000, action: { label: one ? 'Restart' : `Restart all (${count})`, run: () => void restart(agent) } });
  } catch (e) {
    ignoring('look for terminals on the old account')(e);
  }
}
