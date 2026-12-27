// The Tasks pane's + (the design's "new task"): a task is asked for in MoMo's own composer, where it runs at once (design 5.3), so this puts the cursor there. Everything and MoMo's other pages have no composer, so Main opens first.
import { dispatchComposerFocus } from '../../../lib/composerEvents';
import { ignoring } from '../../../lib/ignored';
import { native } from '../../../lib/native';
import { navigate } from '../../../store/panes';
import type { MomoTab } from '../MomoNav';

/** Where the focus goes once the page has drawn (the same beat as the app's own composer shortcuts). */
export const FOCUS_DELAY_MS = 50;

export function askForTask({ tab, feed, chatId }: { tab?: MomoTab; feed?: boolean; chatId?: string }) {
  const elsewhere = feed || (tab && tab !== 'chat');
  if (elsewhere) navigate({ name: 'momo', tab: 'chat' });
  // MoMo's composer sits in a pane of its own, which takes only a focus that names its chat: the channel shown, else Main
  const shown = elsewhere ? undefined : chatId;
  setTimeout(() => {
    Promise.resolve(shown ?? native.momoChat.mainChat().then((r) => r.chatId))
      .then((id) => dispatchComposerFocus(window, id))
      .catch(ignoring('put the cursor in MoMo’s composer'));
  }, FOCUS_DELAY_MS);
}
