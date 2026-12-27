// A small preview of the local image a chat's link names, with its size in pixels, while the pointer rests on the link.
import { cloneElement, useEffect, useRef, useState, type AnchorHTMLAttributes, type ReactElement } from 'react';
import { filePreviewKind } from '../../../shared/filePreview.mjs';
import { assetUrl } from '../../lib/paths';
import { Popover } from '../ui/Popover';
import { REST_MS } from './LinkPeek';

/** A picture of more pixels than this is not shown: decoding it for a glance costs too much. */
export const PEEK_MAX_PIXELS = 40_000_000;

type Picture = { src: string; width: number; height: number };

/** Loads through the file viewer's own address, so only what the app may read loads; a missing or broken file shows nothing. */
function ImageCard({ path, anchor, onClose }: { path: string; anchor: HTMLElement; onClose: () => void }) {
  const [picture, setPicture] = useState<Picture | null>(null);
  useEffect(() => {
    let alive = true;
    const image = new Image();
    image.onload = () => {
      const { naturalWidth: width, naturalHeight: height } = image;
      if (alive && width && height && width * height <= PEEK_MAX_PIXELS) setPicture({ src: image.src, width, height });
    };
    image.src = assetUrl(path);
    window.addEventListener('scroll', onClose, true);
    return () => {
      alive = false;
      window.removeEventListener('scroll', onClose, true);
    };
  }, [path, onClose]);
  if (!picture) return null;
  return (
    <Popover anchor={anchor} open onClose={onClose} placement="top-start" className="image-peek" offset={6}>
      <img src={picture.src} alt="" />
      <div className="image-peek-size">
        {picture.width} × {picture.height}
      </div>
    </Popover>
  );
}

/**
 * A link to a file: one naming an image shows it after the pointer rests or the keyboard focuses the link. The link stays
 * the same element whatever its lookup answers, so it keeps its focus, its selection and its words' fade.
 */
export function ImagePeek({ path, children }: { path: string | undefined; children: ReactElement<AnchorHTMLAttributes<HTMLElement>> }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const close = useRef(() => {
    clearTimeout(timer.current);
    setAnchor(null);
  }).current;
  useEffect(() => close, [close]);
  const image = path && filePreviewKind(path) === 'image' ? path : null;
  const rest = (link: HTMLElement) => {
    clearTimeout(timer.current);
    if (image) timer.current = setTimeout(() => setAnchor(link), REST_MS);
  };
  return (
    <>
      {cloneElement(children, {
        onMouseEnter: (e) => rest(e.currentTarget),
        onMouseLeave: close,
        onFocus: (e) => {
          // a click focuses the link too: only focus from the keyboard asks for the preview
          if (e.target.matches(':focus-visible')) rest(e.currentTarget);
        },
        onBlur: close,
        onMouseDown: close,
      })}
      {image && anchor && <ImageCard key={image} path={image} anchor={anchor} onClose={close} />}
    </>
  );
}
