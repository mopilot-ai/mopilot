// A bot's permission as the composer's own permission control: the same button, icons, rows and words, saved to the bot (its chats start there) rather than to a chat. Seen on the New bot screen beside the agent, and on the first bot's greeting.
import { useFittedMenuWidth } from '../composer/menuFit';
import { permissionIcon } from '../harnessPicker/permissionIcon';
import { PERMISSION_LABEL, PERMISSION_ORDER, PERMISSION_STANDARD, permissionMenu } from '../../harness/permissionsMenu';
import { nativeFamily } from '../../harness/nativeFamily';
import { Popover, Tooltip, useAnchor } from '../ui/Popover';
import { MenuList, MenuRow } from '../ui/MenuList';
import { Check, ChevronDown } from '../ui/icons';
import type { PermissionMode } from '../../store/types';
import s from './bots.module.css';

/** The rows follow the words the composer uses for the agent: Codex's and Claude Code's own; any other agent gets MoPilot's, which name no other agent. */
function menuFor(harness: string) {
  const family = nativeFamily(harness);
  if (family) return permissionMenu(family);
  return {
    title: 'What this agent can do',
    rows: PERMISSION_ORDER.map((id) => ({ id, label: PERMISSION_LABEL[id], detail: PERMISSION_STANDARD[id] })),
  };
}

export function BotPermission({
  value,
  harness,
  onChange,
  disabled,
}: {
  value: string;
  harness: string;
  onChange: (mode: PermissionMode) => void;
  disabled?: boolean;
}) {
  const menu = menuFor(harness);
  const a = useAnchor();
  const { width, narrow } = useFittedMenuWidth(a.anchor, a.open);
  const cur = menu.rows.find((p) => p.id === value) ?? menu.rows[1];
  return (
    <>
      <Tooltip label="Change permissions">
        <button
          ref={a.ref}
          type="button"
          className={`perm-btn ${s.choice} ${cur.id} ${a.open ? 'active' : ''}`}
          aria-label="Change permissions"
          disabled={disabled}
          onClick={a.toggle}
        >
          {permissionIcon(cur.id as PermissionMode, 15)}
          <span>{cur.label}</span>
          <ChevronDown size={14} strokeWidth={2} />
        </button>
      </Tooltip>
      <Popover anchor={a.anchor} open={a.open} onClose={a.close} placement="bottom-start">
        <div className="menu perm-menu" style={{ width }} data-narrow={narrow || undefined}>
          <div className="perm-menu-head">
            <span>{menu.title}</span>
          </div>
          <MenuList className="perm-list" label={menu.title}>
            {menu.rows.map((p) => (
              <MenuRow
                key={p.id}
                className={`has-desc perm-item ${p.id}`}
                role="menuitemradio"
                aria-checked={p.id === cur.id}
                onClick={() => {
                  a.close();
                  if (p.id !== cur.id) onChange(p.id as PermissionMode);
                }}
              >
                <span className="menu-icon">{permissionIcon(p.id as PermissionMode, 18)}</span>
                <span className="menu-label">
                  <span className="menu-title">{p.label}</span>
                  <span className="menu-desc">{p.detail}</span>
                </span>
                <span className="menu-check">{p.id === cur.id ? <Check size={16} strokeWidth={2} /> : null}</span>
              </MenuRow>
            ))}
          </MenuList>
        </div>
      </Popover>
    </>
  );
}
