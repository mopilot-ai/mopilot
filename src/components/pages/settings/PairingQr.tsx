// The pairing QR as Connect your phone shows it: scan it, copy its code, make a new one, or fill the window with it for a camera that is far away; Escape or a click leaves the full view and only that.
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { imeComposing } from '../../../lib/focus';
import { copyText } from '../../../session/clipboard';
import { Maximize2, X } from '../../ui/icons';
import { GetTheApp } from './GetTheApp';

const ALT = 'Pairing QR code';

function FullQr({ image, onClose }: { image: string; onClose: () => void }) {
  const close = useRef<HTMLButtonElement>(null);
  // the keyboard is held here while the view is up, and goes back where it was after
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    close.current?.focus();
    return () => before?.focus();
  }, []);
  useEffect(() => {
    // ahead of the dialog's own Escape: this one leaves the full view and the dialog stays
    const key = (e: KeyboardEvent) => {
      if (imeComposing(e)) return;
      // the close button is the one thing to reach
      if (e.key === 'Tab') return e.preventDefault();
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [onClose]);
  return createPortal(
    // biome-ignore lint/a11y/useKeyWithClickEvents: Escape is handled above, for the window
    <div className="qr-full" role="dialog" aria-modal="true" aria-label={ALT} onClick={onClose}>
      <img src={image} alt={ALT} />
      <button ref={close} type="button" className="icon-btn qr-full-close" aria-label="Close fullscreen QR code">
        <X size={18} />
      </button>
    </div>,
    document.body,
  );
}

export function PairingQr({
  image,
  code,
  account,
  fullView,
  refreshing,
  onRefresh,
}: {
  image: string;
  code: string;
  account?: string;
  /** Whether the full view is open, kept by the dialog: a code that renews takes this view down for a moment. */
  fullView: { current: boolean };
  /** A new code is being made. */
  refreshing: boolean;
  onRefresh: () => void;
}) {
  const [full, setShown] = useState(fullView.current);
  const setFull = useCallback(
    (on: boolean) => {
      fullView.current = on;
      setShown(on);
    },
    [fullView],
  );
  const leave = useCallback(() => setFull(false), [setFull]);
  return (
    <div className="mobile-remote-qr">
      {image && <img src={image} width={200} height={200} alt={ALT} />}
      <div className="settings-row-desc">Scan with MoPilot on your phone. Only connect devices you own.</div>
      {account && <div className="settings-row-desc">Signed in as {account}</div>}
      <div className="qr-actions">
        <button type="button" className="btn-pill soft" onClick={() => copyText(code, 'Code copied')}>
          Copy code
        </button>
        <button type="button" className="btn-pill soft" aria-busy={refreshing} disabled={refreshing} onClick={onRefresh}>
          {refreshing ? 'Refreshing…' : 'Refresh'}
        </button>
        <button type="button" className="icon-btn" disabled={!image} aria-label="Show QR code fullscreen" onClick={() => setFull(true)}>
          <Maximize2 size={15} />
        </button>
      </div>
      <GetTheApp />
      {full && image && <FullQr image={image} onClose={leave} />}
    </div>
  );
}
