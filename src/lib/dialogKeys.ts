// Escape pressed while nothing has the focus: a click on a dialog's text, or a pressed button that went away, leaves the focus on the page, where the dialog on screen does not hear the key.
import { imeComposing } from './focus';

/** The dialog on top, unless a menu, the command palette or a picture is open over it: each hears its own keys. */
function dialogOnTop() {
  if (document.querySelector('.popover-layer, .palette-backdrop, .lightbox')) return null;
  // the last one in the page is on top: a question is drawn after, or inside, what asked it
  const layer = [...document.querySelectorAll('.sketch-backdrop, [aria-modal="true"]')].at(-1);
  return layer?.matches('[role]') ? layer : (layer?.querySelector('[role="dialog"], [role="alertdialog"]') ?? null);
}

/** Hands such an Escape to the dialog on top, and only to it, as if the focus were still inside. */
export function installDialogKeys() {
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key !== 'Escape' || imeComposing(e) || e.target !== document.body) return;
      const dialog = dialogOnTop();
      if (!dialog) return;
      e.stopImmediatePropagation();
      if (!dialog.dispatchEvent(new KeyboardEvent('keydown', e))) e.preventDefault();
    },
    true,
  );
}
