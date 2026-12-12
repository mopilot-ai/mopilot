// The popover and menu stand-ins of the Settings tests (settings-harness.ts): everything inline, open or not at all.
export function popoverStubs(React: typeof import('react')) {
  const h = React.createElement;
  return {
    Popover: ({ open, children }: any) => (open ? h('div', { className: 'popover' }, children) : null),
    Menu: ({ open, children }: any) => (open ? h('div', { className: 'menu' }, children) : null),
    MenuItem: ({ children, checked, onSelect, icon, description, right, disabled, title }: any) =>
      h(
        'button',
        { className: 'menu-item', 'aria-checked': checked == null ? undefined : String(!!checked), disabled, title, onClick: onSelect },
        icon,
        children,
        description,
        right,
      ),
    SubMenu: ({ label, description, shortcut, icon, children }: any) =>
      h('div', { className: 'submenu' }, h('div', { className: 'submenu-label' }, icon, label, description, shortcut), children),
    MenuSeparator: () => h('hr'),
    MenuLabel: ({ children }: any) => h('header', null, children),
    useAnchor: () => {
      const [open, setOpen] = React.useState(false);
      return { ref: () => {}, anchor: null, open, setOpen, toggle: () => setOpen((o: boolean) => !o), close: () => setOpen(false) };
    },
    Tooltip: ({ children }: any) => children,
  };
}
