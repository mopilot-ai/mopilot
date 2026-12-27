// The chat menu's "Move to section" submenu, and the menu several selected chats share.
import { useStore } from '../../store/core';
import { sectionOfChat } from '../../lib/chatSections';
import { createSection, fileChats, fileable } from '../../session/sectionActions';
import { Menu, MenuItem, MenuSeparator, SubMenu } from '../ui/Popover';
import { Rows3 } from '../ui/icons';
import { EMPTY_MAP, EMPTY_SECTIONS } from './SidebarSections';

function useSectionsOf(ids: readonly string[]) {
  const sections = useStore((s) => s.prefs.sidebarSections ?? EMPTY_SECTIONS);
  const map = useStore((s) => s.chatSection ?? EMPTY_MAP);
  return { sections, of: ids.map((id) => sectionOfChat(sections, map, id)) };
}

/** The sections `ids` can go to, the one they are all in ticked. */
function MoveToSection({ ids, remove }: { ids: readonly string[]; remove?: boolean }) {
  const { sections, of } = useSectionsOf(ids);
  return (
    <SubMenu icon={<Rows3 size={15} />} label="Move to section">
      {sections.map((section) => (
        <MenuItem key={section.id} checked={of.every((id) => id === section.id)} onSelect={() => fileChats(ids, section.id)}>
          {section.name}
        </MenuItem>
      ))}
      {sections.length > 0 && <MenuSeparator />}
      <MenuItem onSelect={() => createSection(ids)}>New section…</MenuItem>
      {remove && of.some(Boolean) && <MenuItem onSelect={() => fileChats(ids, null)}>Remove from section</MenuItem>}
    </SubMenu>
  );
}

/** The entry in a chat's "Open in"; a session another chat started follows that chat, so it has none. */
export function ChatSectionItem({ threadId, separated }: { threadId: string; separated: boolean }) {
  // read while the submenu is open
  const can = useStore((s) => fileable([threadId], s).length > 0);
  if (!can) return null;
  return (
    <>
      {!separated && <MenuSeparator />}
      <MoveToSection ids={[threadId]} remove />
    </>
  );
}

export function SelectionMenu({
  ids,
  anchor,
  onClose,
}: {
  ids: readonly string[];
  anchor: HTMLElement | null | { x: number; y: number };
  onClose: () => void;
}) {
  const { of } = useSectionsOf(ids);
  return (
    <Menu anchor={anchor} open onClose={onClose} placement="bottom-start" width={220}>
      <div className="menu-section-label">{`${ids.length} chats selected`}</div>
      <MoveToSection ids={ids} />
      {of.some(Boolean) && <MenuItem onSelect={() => fileChats(ids, null)}>Remove from section</MenuItem>}
    </Menu>
  );
}
