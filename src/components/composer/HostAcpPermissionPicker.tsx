// The permission menu of a chat that runs an agent other than Claude Code or Codex (opencode, …) on a machine, in place of the locked "Set on <machine>" chip. It offers the permission rows the agent's own modes map onto (its quirks' `permissionModes`); the pick is kept per chat and sent with the chat's next message, and the machine's Host gives the agent its own mode for the row (host/src/sessions.mjs setMode).
import { useEffect } from 'react';
import { ownsComposerCommand } from '../../lib/shortcutFocus';
import { permissionIcon } from '../harnessPicker/permissionIcon';
import { set, useStore } from '../../store/core';
import { useSessionField } from '../../store/session/useSession';
import { setChatConfig } from '../../store/projects';
import { basicLabel } from '../../session/harness/acp';
import { hostAcpPermission, type HostAcpPermissionRow } from '../../lib/hostAcpPermission';
import type { PermissionMode } from '../../../shared/model/store';
import { Check } from '../ui/icons';
import { MenuList, MenuRow } from '../ui/MenuList';
import { Popover, Tooltip, useAnchor } from '../ui/Popover';
import { useFittedMenuWidth } from './menuFit';

/** That row for a chat, or for the new chat being written (`threadId` null: the pick kept with the machine picked for it), read from the store. */
export function useHostAcpPermission(
  threadId: string | null,
  hostId: string,
  basic: string,
  rows: readonly HostAcpPermissionRow[],
): PermissionMode {
  const saved = useStore((s) =>
    threadId ? s.chatConfig[threadId]?.hostPermission : s.newChatHost?.id === hostId ? s.newChatHost.permission : null,
  );
  const told = useSessionField(threadId, (s) => s.permission);
  return hostAcpPermission(saved, told, hostId, basic, rows);
}

export function HostAcpPermissionPicker({
  threadId,
  basic,
  hostId,
  rows,
}: {
  threadId: string | null;
  basic: string;
  hostId: string;
  rows: HostAcpPermissionRow[];
}) {
  const mode = useHostAcpPermission(threadId, hostId, basic, rows);
  // a pick that names no row of this agent reads as Ask for approval (hostAcpPermission); an agent with no such row shows the first it has
  const cur = rows.find((r) => r.id === mode) ?? rows[0];
  const a = useAnchor();
  useEffect(() => {
    const open = (event: Event) => {
      if (ownsComposerCommand(event, a.anchor)) a.setOpen(true);
    };
    window.addEventListener('open-permission-picker', open);
    return () => window.removeEventListener('open-permission-picker', open);
  }, [a]);
  const { width, narrow } = useFittedMenuWidth(a.anchor, a.open);
  const title = `What ${basicLabel(basic)} can do`;
  return (
    <>
      <Tooltip label="Change permissions">
        <button ref={a.ref} className={`perm-btn ${cur.id} ${a.open ? 'active' : ''}`} onClick={a.toggle} aria-label="Change permissions">
          {permissionIcon(cur.id, 15)}
          <span>{cur.label}</span>
        </button>
      </Tooltip>
      <Popover anchor={a.anchor} open={a.open} onClose={a.close} placement="top-start">
        <div className="menu perm-menu" style={{ width }} data-narrow={narrow || undefined}>
          <div className="perm-menu-head">
            <span>{title}</span>
          </div>
          <MenuList className="perm-list" label={title}>
            {rows.map((p) => (
              <MenuRow
                key={p.id}
                className={`has-desc perm-item ${p.id}`}
                role="menuitemradio"
                aria-checked={p.id === cur.id}
                onClick={() => {
                  const hostPermission = { hostId, harness: basic, value: p.id };
                  if (threadId) setChatConfig(threadId, { hostPermission });
                  // a new chat: the pick goes with the machine picked for it, and with the chat when its first message starts it (store/chatCreation.ts)
                  else set((s) => (s.newChatHost?.id === hostId ? { newChatHost: { ...s.newChatHost, permission: hostPermission } } : {}));
                  a.close();
                }}
              >
                <span className="menu-icon">{permissionIcon(p.id, 18)}</span>
                <span className="menu-label">
                  <span className="menu-title">{p.label}</span>
                  <span className="menu-desc">{p.detail}</span>
                </span>
                <span className="menu-check">{p.id === cur.id ? <Check size={16} strokeWidth={2} /> : null}</span>
              </MenuRow>
            ))}
          </MenuList>
          <p className="perm-mode-note">
            {threadId
              ? 'Applies from the next message. The message waits if the machine cannot set this mode.'
              : 'The chat starts in this mode.'}
          </p>
        </div>
      </Popover>
    </>
  );
}
