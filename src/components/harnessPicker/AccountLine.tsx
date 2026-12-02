// The divider and the account row under the effort slider, free of the store so a machine's picker can use it too.
import { ChevronRight } from '../ui/icons';
import type { ReactNode } from 'react';

/** The divider and the account row under the effort slider: avatar, name (and a note), › to the harness list. */
export function AccountLine({
  avatar,
  name,
  note,
  label,
  onOpen,
}: {
  avatar: ReactNode;
  name: string;
  note?: string | null;
  label: string;
  onOpen: () => void;
}) {
  return (
    <>
      <div className="menu-sep" role="separator" />
      <button
        type="button"
        className="menu-item hp-account"
        onClick={onOpen}
        // → opens the list as a submenu row does, instead of stepping the effort around it
        onKeyDown={(e) => {
          if (e.key !== 'ArrowRight') return;
          e.stopPropagation();
          onOpen();
        }}
        aria-haspopup="menu"
        aria-label={`Account: ${label}`}
        title={label}
      >
        {avatar}
        <span className="hp-account-name">{name}</span>
        {note && <span className="hp-account-note">{note}</span>}
        <ChevronRight size={12} className="hp-account-chevron" />
      </button>
    </>
  );
}
