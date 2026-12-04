// Chooses the phone UI of the rebuilt chat for a test file: it binds the chat flag, so one file can mount the classic and the rebuilt version of a component.
import { bindChatFlag } from '../../../mobile/src/ui/chatFlag.ts';

export type PhoneUi = 'classic' | 'v2';

/** `set` picks the UI the shims read from then on; the first UI is `initial`. */
export function mockPhoneUi(initial: PhoneUi = 'classic') {
  let ui = initial;
  bindChatFlag(() => ui === 'v2');
  return {
    set: (next: PhoneUi): void => {
      ui = next;
    },
  };
}
