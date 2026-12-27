// Zoomable image thumbnails and the full-window lightbox they open.

import { useEffect, useRef, useState, type ImgHTMLAttributes, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { X } from './icons';
import { native } from '../../lib/native';
import { ignoring } from '../../lib/ignored';
import { fileName } from '../../lib/paths';
import { PictureNotes } from './notes/PictureNotes';
import { useNotesTarget, type NotesTarget } from './notes/notesTarget';
import { usePinchImage } from '../../lib/usePinchZoom';

/**
 * A right-click on a picture whose file is known: main's menu for it, with Show in Finder (electron/app/contextMenu.cjs).
 * Without a path the press goes on, and main's own context-menu handler offers Copy Image and Save Image As….
 */
function fileImageMenu(src: string, path: string | undefined) {
  if (!path) return undefined;
  return (event: MouseEvent<HTMLImageElement>) => {
    event.preventDefault();
    native.menu.image({ src, path }).catch(ignoring("show a picture's menu"));
  };
}

/**
 * A thumbnail that opens a full-window preview on click, like the official app.
 * `path`: the picture's file, so its right-click menu can show it in Finder.
 */
export function ZoomableImage({
  src,
  alt,
  className,
  path,
  ...rest
}: ImgHTMLAttributes<HTMLImageElement> & { src: string; path?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <img
        {...rest}
        className={`zoomable-image ${className ?? ''}`}
        src={src}
        alt={alt ?? ''}
        draggable={false}
        role="button"
        tabIndex={rest.tabIndex ?? 0}
        aria-label={rest['aria-label'] ?? (alt ? `Open image: ${alt}` : 'Open image')}
        onClick={() => setOpen(true)}
        onContextMenu={fileImageMenu(src, path)}
        onKeyDown={(event) => {
          rest.onKeyDown?.(event);
          if (event.defaultPrevented || event.repeat || event.nativeEvent.isComposing || event.keyCode === 229) return;
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            setOpen(true);
          }
        }}
      />
      {open && <ImageLightbox src={src} alt={alt} path={path} onClose={() => setOpen(false)} />}
    </>
  );
}

type Preview = { src: string; alt?: string; path?: string; onClose: () => void };

/** The preview, and from it the notes editor where the picture's chat can take what it makes. */
export function ImageLightbox(props: Preview) {
  const target = useNotesTarget();
  const [noting, setNoting] = useState<NotesTarget | null>(null);
  // read while rendering: the preview inside takes the focus before an effect here would run
  const [previous] = useState(() => document.activeElement as HTMLElement);
  useEffect(() => () => previous.focus({ preventScroll: true }), [previous]);
  if (!noting) return <LargeImage {...props} onNotes={target && (() => setNoting(target))} />;
  return <PictureNotes target={noting} src={props.src} name={pictureName(props)} onClose={() => setNoting(null)} onAdded={props.onClose} />;
}

/** What the list of notes calls the picture: its file's name where it has one. */
function pictureName({ src, path, alt }: Preview) {
  if (path) return fileName(path);
  if (src.startsWith('codex-asset:')) return fileName(decodeURIComponent(src.split(/[?#]/)[0]));
  return alt || 'picture';
}

function LargeImage({ src, alt, path, onClose, onNotes }: Preview & { onNotes?: () => void }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const notesRef = useRef<HTMLButtonElement>(null);
  const { ref, zoomed, style, fit } = usePinchImage();
  useEffect(() => {
    closeRef.current!.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Tab') {
        e.preventDefault();
        e.stopPropagation();
        const buttons = Array.from(closeRef.current!.parentElement!.querySelectorAll('button'));
        buttons[(buttons.indexOf(document.activeElement as HTMLButtonElement) + 1) % buttons.length].focus({ preventScroll: true });
        return;
      }
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, [onClose]);
  return createPortal(
    <div
      ref={ref}
      className={`lightbox ${zoomed ? 'zoomed' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label={alt ? `Image preview: ${alt}` : 'Image preview'}
      // the second press of the double-click that opened it lands here too: only a fresh press closes it
      onMouseDown={(e) => e.target === e.currentTarget && e.detail <= 1 && onClose()}
    >
      <button ref={closeRef} className="lightbox-close icon-btn" onClick={onClose} aria-label="Close">
        <X size={18} />
      </button>
      {onNotes && (
        <button ref={notesRef} type="button" className="btn-pill lightbox-notes" onClick={onNotes}>
          Add notes
        </button>
      )}
      {zoomed && (
        <button type="button" className="btn-pill lightbox-fit" onClick={fit}>
          Fit
        </button>
      )}
      <img className="lightbox-image" style={style} src={src} alt={alt ?? ''} draggable={false} onContextMenu={fileImageMenu(src, path)} />
    </div>,
    document.body,
  );
}
