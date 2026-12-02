// A session someone started outside MoPilot on a machine (flag `hosts.nativeSessions`), as a sidebar row: what a chat row of that machine shows (its harness mark when the sidebar shows harnesses, and its title), with no unread or running mark. It opens read-only (src/components/thread/NativeSessionView.tsx); a row of a machine that is offline is the last it listed, greyed, and opening it says so.
import { useStore, toast } from '../../store/core';
import { navigate } from '../../store/panes';
import { onActivate } from '../../lib/focus';
import { HarnessIcon } from '../harnessPicker/HarnessPicker';
import { nativeFamily } from '../../lib/hostNativeSessions';
import type { HostChatRow } from '../../lib/native/hostChats';

export function NativeSessionRow({
  machineId,
  machineName,
  row,
  offline,
}: {
  machineId: string;
  machineName: string;
  row: HostChatRow;
  /** the machine does not answer: the row is the last it listed */
  offline: boolean;
}) {
  const showHarness = useStore((s) => s.prefs.showChatHarness ?? false);
  const active = useStore((s) => s.route.name === 'native' && s.route.machineId === machineId && s.route.chatId === row.chatId);
  const family = nativeFamily(row.chatId);
  const title = row.title || 'Untitled session';
  const open = () => {
    if (offline) return void toast(`${machineName} is offline.`, 'info');
    navigate({ name: 'native', machineId, chatId: row.chatId, title });
  };
  return (
    <div
      className={`side-row thread-row native-session-row${offline ? ' not-live' : ''}${active ? ' selected' : ''}`}
      data-native-session={row.chatId}
      role="button"
      aria-label={offline ? `${title}, ${machineName} is offline` : title}
      aria-current={active ? 'page' : undefined}
      tabIndex={0}
      onClick={open}
      onKeyDown={onActivate(open)}
    >
      <span className="thread-row-content">
        {showHarness && family && (
          <span className="thread-harness">
            <HarnessIcon h={family} size={12} />
          </span>
        )}
        <span className="side-row-name">
          {/* a title the machine's Host supplied may be in any direction: it never reorders the row around it */}
          <span className="side-row-label">
            <bdi>{title}</bdi>
          </span>
        </span>
      </span>
    </div>
  );
}
