// The Bots destination for the phone's drawer: offered while the connected computer lists the bots' view in its hello, and drawn as a full-screen page over Chats; a bot's chat opens in the ordinary chat screen once the page closes.
import { useMemo, useState, type ReactNode } from 'react';
import { Modal } from 'react-native';
import type { MobileRuntime } from '../contracts';
import { useLoad } from '../momo/useLoad';
import { Bots } from '../screens/Bots';
import { createBotsApi } from './api';

export function useBotsDestination(
  runtime: MobileRuntime,
  online: boolean,
  showChat: (chatId: string) => void,
): { open?: () => void; screen: ReactNode } {
  const api = useMemo(() => createBotsApi(runtime), [runtime]);
  // asked again each time the computer connects; an older computer that lists no bots never shows the row
  const offered = useLoad(runtime, async () => (online ? api.offered() : false), [api, online]);
  const [shown, setShown] = useState(false);
  const open = offered.data === true ? () => setShown(true) : undefined;
  const screen = shown ? (
    <Modal visible animationType="slide" presentationStyle="fullScreen" onRequestClose={() => setShown(false)}>
      <Bots
        runtime={runtime}
        back={() => setShown(false)}
        openChat={(chatId) => {
          setShown(false);
          showChat(chatId);
        }}
      />
    </Modal>
  ) : null;
  return { open, screen };
}
