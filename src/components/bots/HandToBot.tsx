// "Hand to bot" in a chat's menu: while bots are on, each bot is offered; picking one gives it an item linked to the chat, and the bot is told each time that chat finishes a turn (electron/molly/handed.cjs). The chat itself stays where it is.
import { native } from '../../lib/native';
import { ignoring } from '../../lib/ignored';
import { threadTitle, toast } from '../../store/core';
import type { Thread } from '../../store/types';
import { MenuItem, SubMenu } from '../ui/Popover';
import { mollyCall, useMollyEnabled, useMollyState } from './useMolly';

/** The chat's title is read only when a bot is picked, so the menu's own render reads nothing more of the chat. */
export function HandToBotMenu({ thread }: { thread: Thread }) {
  const enabled = useMollyEnabled();
  const { state } = useMollyState();
  if (!enabled || !state?.ok || !state.bots.length) return null;
  // a failure was shown as a toast by mollyCall
  const hand = (botId: string, name: string) =>
    mollyCall(() => native.molly.hand(botId, thread.id, { title: threadTitle(thread) }), `Could not hand the chat to ${name}`).then(
      ({ notTold }) =>
        notTold
          ? toast(`${name} follows this chat now and will be told later. ${notTold}`, 'error')
          : toast(`${name} follows this chat now.`),
      ignoring(`hand a chat to ${name}`),
    );
  return (
    <SubMenu label="Hand to bot">
      {state.bots.map((bot) => (
        <MenuItem key={bot.id} onSelect={() => void hand(bot.id, bot.name)}>
          {bot.name}
        </MenuItem>
      ))}
    </SubMenu>
  );
}
