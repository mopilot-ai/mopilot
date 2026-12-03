// The permission menu of an ACP chat on a machine: the anchors that machine's Host says it can set on the agent, translated by
// the Host onto the agent's own modes and kept with the chat (or the draft), never in this Mac's defaults; and, once the chat's
// lane says them (`state.acp`), the agent's other modes in a Mode group, set on the machine at once.
import { useEffect } from 'react';
import { ownsComposerCommand } from '../../lib/shortcutFocus';
import { PERMISSION_LABEL, PERMISSION_ORDER } from '../../harness/permissionsMenu';
import { splitModes, type ModeRow } from '../../harness/modeRows';
import { chooseHostMode } from '../../session/hostChatMode';
import { useHostOwnMode, useHostPermission } from './useHostPermission';
import { permissionIcon } from '../harnessPicker/permissionIcon';
import { set, useStore } from '../../store/core';
import { setChatConfig } from '../../store/projects';
import { useSessionField } from '../../store/session/useSession';
import { acpCurrentMode, acpModeControl, permissionOf } from '../../../shared/acpMode.mjs';
import { configPlanOf } from '../../../shared/host/chatAcpView.mjs';
import { nativeModeOf } from '../../../shared/host/permissions.mjs';
import { Bot, Check } from '../ui/icons';
import { MenuList, MenuRow } from '../ui/MenuList';
import { Popover, Tooltip, useAnchor } from '../ui/Popover';
import type { PermissionMode } from '../../../shared/model/store';

export function HostAcpPermissionPicker({
  threadId,
  hostId,
  agent,
  label,
  permissions,
}: {
  threadId: string | null;
  hostId: string;
  /** the agent's id on the machine (its harness name) */
  agent: string;
  /** the agent as the machine's row names it */
  label: string;
  /** the permission anchors its Host takes for it, in the order the composer shows them */
  permissions: PermissionMode[];
}) {
  const a = useAnchor();
  useEffect(() => {
    const h = (event: Event) => {
      if (ownsComposerCommand(event, a.anchor)) a.setOpen(true);
    };
    window.addEventListener('open-permission-picker', h);
    return () => window.removeEventListener('open-permission-picker', h);
  }, [a]);
  const mode = useHostPermission(threadId, agent, hostId);
  const own = useHostOwnMode(threadId, agent, hostId);
  const acp = useSessionField(threadId, (s) => ({
    acp: s.hostAcp ?? null,
  })).acp;
  const quirks = useStore((s) => s.basicHarnesses.find((h) => h.id === agent));
  const control = acpModeControl(acp);
  // the agent's modes no permission row stands for; without its quirks none can be told apart, so none are listed
  const split = control && quirks ? splitModes(control, quirks.permissionModes, quirks.agentModes) : null;
  const modes = split ? [...split.permission.filter((r) => !r.permission), ...split.agent] : [];
  const rows = PERMISSION_ORDER.filter((p) => permissions.includes(p));
  const current = acpCurrentMode(acp);
  // a mode the machine no longer offers (a saved pick from before its Host changed) reads as the one it would run with
  const cur = own ? null : mode && rows.includes(mode) ? mode : rows.includes('default') ? 'default' : (rows[0] ?? null);
  if (!rows.length && !modes.length) return null;
  const anchor = permissionOf(quirks?.permissionModes, current ?? '') as PermissionMode | null;
  const named = modes.find((r) => r.id === current)?.label ?? (anchor ? PERMISSION_LABEL[anchor] : current);
  const name = cur ? PERMISSION_LABEL[cur] : (named ?? 'Agent mode');
  const plan = threadId ? configPlanOf(acp) : null;
  const choose = (row: ModeRow) => {
    a.close();
    const what = control!.via === 'config' ? { configId: control!.configId!, value: row.id } : { modeId: row.id };
    void chooseHostMode(threadId!, what, { hostId, agent, permissions });
  };
  const pick = (p: PermissionMode) => {
    // Plan that is a setting is on at the machine: a message cannot both keep it and carry another permission, so the row changes the setting now
    if (plan?.on) {
      a.close();
      const value = nativeModeOf(quirks?.permissionModes, p);
      if (value !== 'plan') void chooseHostMode(threadId!, { configId: plan.configId, value }, { hostId, agent, permissions });
      return;
    }
    if (threadId)
      setChatConfig(threadId, {
        hostPermission: { hostId, harness: agent, value: p },
      });
    else
      set((s) =>
        s.newChatHost?.id === hostId
          ? {
              newChatHost: {
                ...s.newChatHost,
                permission: { hostId, harness: agent, value: p },
              },
            }
          : {},
      );
    a.close();
  };
  const title = `What ${label} can do`;
  return (
    <>
      <Tooltip label="Change permissions">
        <button
          ref={a.ref}
          className={`perm-btn ${cur ?? 'acp-mode-trigger'} ${a.open ? 'active' : ''}`}
          onClick={a.toggle}
          aria-label="Change permissions"
        >
          {cur ? permissionIcon(cur, 15) : <Bot size={15} strokeWidth={1.7} />}
          <span>{name}</span>
        </button>
      </Tooltip>
      <Popover anchor={a.anchor} open={a.open} onClose={a.close} placement="top-start">
        <div className={`menu perm-menu${modes.length ? ' acp-mode-menu acp-perm-menu' : ''}`} style={{ width: 360 }}>
          <div className="perm-menu-head">
            <span>{title}</span>
          </div>
          <MenuList className="perm-list" label={title}>
            {rows.length > 0 && (
              <div role="group" aria-label="Permissions">
                {modes.length > 0 && <div className="hp-head acp-mode-section">Permissions</div>}
                {rows.map((p) => (
                  <MenuRow key={p} className={`perm-item ${p}`} role="menuitemradio" aria-checked={p === cur} onClick={() => pick(p)}>
                    <span className="menu-icon">{permissionIcon(p, 18)}</span>
                    <span className="menu-label">
                      <span className="menu-title">{PERMISSION_LABEL[p]}</span>
                    </span>
                    <span className="menu-check">{p === cur ? <Check size={16} strokeWidth={2} /> : null}</span>
                  </MenuRow>
                ))}
              </div>
            )}
            {modes.length > 0 && (
              <div role="group" aria-label="Mode">
                <div className="hp-head acp-mode-section">Mode</div>
                {modes.map((r) => {
                  const on = own && r.id === current;
                  return (
                    <MenuRow key={r.id} className="has-desc perm-item" role="menuitemradio" aria-checked={on} onClick={() => choose(r)}>
                      <span className="menu-icon">
                        <Bot size={18} strokeWidth={1.7} />
                      </span>
                      <span className="menu-label">
                        <span className="menu-title">{r.label}</span>
                        {r.detail && <span className="menu-desc">{r.detail}</span>}
                      </span>
                      <span className="menu-check">{on ? <Check size={16} strokeWidth={2} /> : null}</span>
                    </MenuRow>
                  );
                })}
              </div>
            )}
          </MenuList>
          {rows.length > 0 && (
            <p className="perm-mode-note">Applies from the next message. The message waits if the Host cannot set this mode.</p>
          )}
        </div>
      </Popover>
    </>
  );
}
