// Follows a chat for the lifetime of its children: the Mac refuses a device's review, terminal and live-view requests unless it follows the chat.
import { type ReactNode, useEffect } from 'react';
import type { MobileRuntime } from '../contracts';
import { ensureFollowed, holdFollow } from '../presentation/follow';
import { Loadable } from './Loadable';

export function Followed({ runtime, chatId, children }: { runtime: MobileRuntime; chatId: string; children: ReactNode }) {
  useEffect(() => holdFollow(runtime, chatId), [runtime, chatId]);
  return (
    <Loadable what="chat" load={() => ensureFollowed(runtime, chatId)}>
      {() => children}
    </Loadable>
  );
}
