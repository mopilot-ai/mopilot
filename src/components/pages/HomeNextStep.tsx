// The next step under a new chat's composer while there is no chat yet (flag `ui.emptyHints`): type a task, or connect a phone to hand one off.
import { useFlag } from '../../lib/flags';
import { isOwnChat } from '../../lib/botChats';
import { openConnectPhone, usePhoneEntry } from '../../lib/phoneEntry';
import { useStore } from '../../store/core';
import { useListsSettled } from '../../store/sidebarSnapshot';

export function HomeNextStep() {
  return useFlag('ui.emptyHints') ? <Hint /> : null;
}

/** Mounted only while the flag is on, so an app without it asks nothing about phones. */
function Hint() {
  const settled = useListsSettled();
  // an app assistant's chats (MoMo, a bot) are no chat of an ordinary list
  const none = useStore((s) => s.threadOrder.every((id) => isOwnChat(s.momoChats, s.botChats, id)));
  // a temporary chat says what it is above: nothing to teach there
  const temporary = useStore((s) => s.newChatTemporary);
  const phone = usePhoneEntry();
  // a list still being read is not an empty one, a saved empty snapshot or not
  if (!settled || !none || temporary) return null;
  return (
    <p className="home-setup login-hint home-next">
      Type a task above to start a chat.
      {phone.available && phone.paired === 0 && (
        <>
          {' '}
          <button type="button" className="text-link" onClick={openConnectPhone}>
            Connect your phone
          </button>{' '}
          to hand one off.
        </>
      )}
    </p>
  );
}
