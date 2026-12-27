// The sidebar's project sections (grouping and the Section submenu) and the Projects header options menu.
import { useHiddenMachines, useMachineMenu } from '../../session/listedChats';
import { useStore, setPrefs } from '../../store/core';
import { createSection, renameSectionNow } from '../../session/sectionActions';
import { useHostAccess } from '../../lib/host';
import { Menu, MenuItem, MenuSeparator, SubMenu, Tooltip, useAnchor } from '../ui/Popover';
import { ArrowUpDown, LayoutList, Monitor, Rows3, Ellipsis } from '../ui/icons';
import { DEFAULT_PREFS } from '../../store/types';
import { useHostMachines } from '../../lib/hostMachines';
import { machineEntry, toggledMachine } from '../../lib/machineFilter';

export const EMPTY_SECTIONS: { id: string; name: string }[] = [];
export const EMPTY_MAP: Record<string, string> = {};
export { sectionedGroups } from '../../lib/chatSections';
/** "Section ›" submenu of a project: move it into a sidebar section or create one. */
export function SectionSubmenu({ projectId }: { projectId: string }) {
  const sections = useStore((s) => s.prefs.sidebarSections ?? EMPTY_SECTIONS);
  const map = useStore((s) => s.prefs.projectSection ?? EMPTY_MAP);
  const assign = (id: string | null) => {
    const next = { ...map };
    if (id) next[projectId] = id;
    else delete next[projectId];
    setPrefs({ projectSection: next });
  };
  return (
    <SubMenu icon={<Rows3 size={15} />} label="Section">
      {sections.map((sec) => (
        <MenuItem key={sec.id} checked={map[projectId] === sec.id} onSelect={() => assign(map[projectId] === sec.id ? null : sec.id)}>
          {sec.name}
        </MenuItem>
      ))}
      {sections.length > 0 && <MenuSeparator />}
      <MenuItem
        onSelect={() => {
          // Electron has no window.prompt; name the section inline in the sidebar instead.
          const id = Math.random().toString(36).slice(2, 8);
          setPrefs({ sidebarSections: [...sections, { id, name: 'New section' }], projectSection: { ...map, [projectId]: id } });
          renameSectionNow(id);
        }}
      >
        New section…
      </MenuItem>
    </SubMenu>
  );
}

/** Projects header: independent controls for stable project placement and chat recency. */
export function SidebarOptions() {
  const m = useAnchor();
  const organize = useStore((s) => s.prefs.sidebarOrganize ?? 'project');
  // the machine view needs Host: without it the item is not offered
  const hostOn = useHostAccess();
  const sort = useStore((s) => s.prefs.chatSort ?? DEFAULT_PREFS.chatSort);
  const projectSort = useStore((s) => s.prefs.projectSort ?? DEFAULT_PREFS.projectSort);
  const showHarness = useStore((s) => s.prefs.showChatHarness ?? false);
  const hiddenMachines = useHiddenMachines();
  const { machines } = useHostMachines();
  const machineMenu = useMachineMenu();
  const places = [{ id: '', name: 'This Mac' }, ...machines];
  // the last machine still ticked cannot be unticked
  const onlyOne = places.filter((p) => !hiddenMachines.includes(machineEntry(p.id))).length === 1;
  return (
    <>
      <Tooltip label={hiddenMachines.length ? 'Some machines are hidden' : 'Project sidebar options'}>
        <button
          ref={m.ref}
          className={`icon-btn sm ${hiddenMachines.length ? 'on' : ''}`}
          onClick={m.toggle}
          aria-label="Project sidebar options"
          aria-description={hiddenMachines.length ? 'Some machines are hidden' : undefined}
        >
          <Ellipsis size={14} strokeWidth={1.7} />
        </button>
      </Tooltip>
      <Menu anchor={m.anchor} open={m.open} onClose={m.close} placement="bottom-start" width={220}>
        <SubMenu icon={<LayoutList size={15} />} label="Organize sidebar">
          <MenuItem checked={organize === 'project'} onSelect={() => setPrefs({ sidebarOrganize: 'project' })}>
            By project
          </MenuItem>
          <MenuItem checked={organize === 'list'} onSelect={() => setPrefs({ sidebarOrganize: 'list' })}>
            In one list
          </MenuItem>
          {hostOn && (
            <MenuItem checked={organize === 'machine'} onSelect={() => setPrefs({ sidebarOrganize: 'machine' })}>
              By machine
            </MenuItem>
          )}
        </SubMenu>
        <SubMenu icon={<ArrowUpDown size={15} />} label="Project order">
          <MenuItem checked={projectSort === 'custom'} onSelect={() => setPrefs({ projectSort: 'custom' })}>
            Custom
          </MenuItem>
          <MenuItem checked={projectSort === 'updated'} onSelect={() => setPrefs({ projectSort: 'updated' })}>
            Recent activity
          </MenuItem>
          <MenuItem checked={projectSort === 'name'} onSelect={() => setPrefs({ projectSort: 'name' })}>
            Name
          </MenuItem>
        </SubMenu>
        <SubMenu icon={<ArrowUpDown size={15} />} label="Chat order">
          <MenuItem checked={sort === 'updated'} onSelect={() => setPrefs({ chatSort: 'updated' })}>
            Last updated
          </MenuItem>
          <MenuItem checked={sort === 'created'} onSelect={() => setPrefs({ chatSort: 'created' })}>
            Date created
          </MenuItem>
          <MenuItem checked={sort === 'manual'} onSelect={() => setPrefs({ chatSort: 'manual' })}>
            Manual order
          </MenuItem>
        </SubMenu>
        {machineMenu && (
          <SubMenu icon={<Monitor size={15} />} label="Show machines">
            {places.map((m) => (
              <MenuItem
                key={machineEntry(m.id)}
                checked={!hiddenMachines.includes(machineEntry(m.id))}
                disabled={onlyOne && !hiddenMachines.includes(machineEntry(m.id))}
                onSelect={() => setPrefs({ hiddenMachines: toggledMachine(hiddenMachines, m.id) })}
              >
                {m.name}
              </MenuItem>
            ))}
            {hiddenMachines.length > 0 && (
              <>
                <MenuSeparator />
                <MenuItem onSelect={() => setPrefs({ hiddenMachines: [] })}>Show all machines</MenuItem>
              </>
            )}
          </SubMenu>
        )}
        <MenuSeparator />
        <MenuItem icon={<Rows3 size={15} />} onSelect={() => createSection()}>
          New section…
        </MenuItem>
        <MenuSeparator />
        <MenuItem checked={showHarness} onSelect={() => setPrefs({ showChatHarness: !showHarness })}>
          Show harness icons
        </MenuItem>
      </Menu>
    </>
  );
}
