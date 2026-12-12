// Runs the open chat's list upkeep (see useOpenChatList) as a child that draws nothing, so the in-flight flags it needs (a read, a page) re-render only it, not the app root and the open chat.
import { useOpenChatList } from './useOpenChatList';
import { useListFlag, type ListStatusStore } from './listStatus';

type Props = Omit<Parameters<typeof useOpenChatList>[0], 'loading'> & { status: ListStatusStore };

export function OpenChatListWatcher({ status, more, ...rest }: Props) {
  const reading = useListFlag(status, 'reading');
  const loading = useListFlag(status, 'loading');
  useOpenChatList({ ...rest, more: more && !reading, loading });
  return null;
}
