// The app's small modal: a titled box over a backdrop that Escape, a click outside or its close button dismisses. It takes the keyboard while open and gives it back.
import { useEffect, useRef } from 'react';
import { useFocusWhileOpen } from './MenuList';
import { X } from './icons';
import { imeComposing } from '../../lib/focus';

export function Modal({
  title,
  onClose,
  locked,
  children,
}: {
  title: string;
  onClose: () => void;
  /** nothing dismisses it for now: the close button shows so */
  locked?: boolean;
  children: React.ReactNode;
}) {
  // without it a key stays with the box that opened the modal: Escape would stop its turn and Enter send from behind
  const box = useRef<HTMLDivElement>(null);
  useFocusWhileOpen(box);
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === 'Escape' && !imeComposing(e) && onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);
  return (
    <div className="sketch-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={box} className="dialog" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}>
        <div className="dialog-head">
          <span>{title}</span>
          <button className="icon-btn xs" onClick={onClose} disabled={locked} aria-label="Close">
            <X size={14} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
