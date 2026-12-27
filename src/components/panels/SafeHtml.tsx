// Untrusted HTML from a file, drawn as React elements from a whitelist: no script, style, address or link survives.
import { createElement, isValidElement, useMemo, type ReactNode } from 'react';
import { prefixUnits } from '../../../shared/textPrefix.mjs';
import { htmlBody } from '../../lib/htmlBody';

/** Elements kept; anything else is unwrapped to its children. */
const KEPT = new Set(
  'h1 h2 h3 h4 h5 h6 p div section article figure figcaption ul ol li dl dt dd table caption thead tbody tfoot tr th td pre code em strong b i u s del ins mark small kbd samp var q cite blockquote sup sub'.split(
    ' ',
  ),
);
/** Elements dropped with everything inside them. */
const DROPPED = new Set(
  'script style iframe frame frameset object embed applet form input select textarea button template noscript head title meta link base video audio source track canvas math portal'.split(
    ' ',
  ),
);
/** Where the parser leaves whitespace that React may not draw. */
const NO_TEXT = new Set(['table', 'thead', 'tbody', 'tfoot', 'tr']);
export const SAFE_HTML_DEPTH = 50;
export const SAFE_HTML_NODES = 20_000;

/** A picture's address in the file, to a data: URL; null when it can't be shown. */
export type ImageResolver = (src: string) => string | null;

/** `left` nodes and `room` characters of text may still be drawn. */
type Walk = { left: number; room: number; cut: boolean; resolve: ImageResolver };

function picture(src: string, alt: string, walk: Walk, key: string) {
  const url = walk.resolve(src);
  return url?.startsWith('data:image/') ? (
    <img key={key} src={url} alt={alt} />
  ) : (
    <span key={key} className="preview-missing-picture">
      Picture not loaded
    </span>
  );
}

function spanOf(element: Element, name: string) {
  const n = Number(element.getAttribute(name));
  return Number.isInteger(n) && n > 1 && n <= 1000 ? n : undefined;
}

function children(node: Node, depth: number, walk: Walk): ReactNode[] {
  const out: ReactNode[] = [];
  const bare = NO_TEXT.has(node.nodeName.toLowerCase());
  for (const [index, child] of Array.from(node.childNodes).entries()) {
    if (walk.left <= 0 || walk.room <= 0) {
      walk.cut = true;
      break;
    }
    walk.left--;
    if (child.nodeType === 3) {
      const words = child.textContent!;
      if (bare && !words.trim()) continue;
      if (words.length > walk.room) walk.cut = true;
      out.push(prefixUnits(words, walk.room));
      walk.room -= words.length;
    } else if (child.nodeType === 1) out.push(element(child as Element, depth, walk, `${index}`));
  }
  return out;
}

function drawing(from: Element, walk: Walk, key: string) {
  const out: ReactNode[] = [];
  for (const image of from.querySelectorAll('image')) {
    if (walk.left <= 0) {
      walk.cut = true;
      break;
    }
    walk.left--;
    const src = image.getAttribute('href') ?? image.getAttribute('xlink:href') ?? '';
    out.push(picture(src, '', walk, `${key}-${out.length}`));
  }
  return out;
}

function element(from: Element, depth: number, walk: Walk, key: string): ReactNode {
  const tag = from.localName;
  if (DROPPED.has(tag)) return null;
  if (tag === 'img') return picture(from.getAttribute('src') ?? '', from.getAttribute('alt') ?? '', walk, key);
  // a drawing is not drawn: only the pictures it places (an EPUB cover is usually one)
  if (tag === 'svg') return drawing(from, walk, key);
  if (tag === 'br' || tag === 'hr') return createElement(tag, { key });
  if (depth >= SAFE_HTML_DEPTH) {
    walk.cut = true;
    return null;
  }
  const inside = children(from, depth + 1, walk);
  if (!KEPT.has(tag)) return <span key={key}>{inside}</span>;
  if (tag === 'table')
    return (
      <div key={key} className="md-table-wrap">
        <table>{inside}</table>
      </div>
    );
  const span = tag === 'td' || tag === 'th' ? { colSpan: spanOf(from, 'colspan'), rowSpan: spanOf(from, 'rowspan') } : undefined;
  return createElement(tag, { key, ...span }, ...inside);
}

export function safeElements(html: string, resolve: ImageResolver, xhtml?: boolean, maxChars = Number.POSITIVE_INFINITY) {
  const walk: Walk = { left: SAFE_HTML_NODES, room: maxChars, cut: false, resolve };
  const nodes = children(htmlBody(html, xhtml), 0, walk);
  return { nodes, cut: walk.cut };
}

/** Whether any words or picture came through. */
function shows(node: ReactNode): boolean {
  if (typeof node === 'string') return !!node.trim();
  if (Array.isArray(node)) return node.some(shows);
  return isValidElement<{ children?: ReactNode }>(node) && (node.type === 'img' || shows(node.props.children));
}

const dataOnly: ImageResolver = (src) => src;

export function SafeHtml({
  html,
  resolveImage = dataOnly,
  xhtml,
  maxChars,
  otherwise,
}: {
  html: string;
  resolveImage?: ImageResolver;
  xhtml?: boolean;
  maxChars?: number;
  /** drawn when nothing of the markup can be */
  otherwise?: ReactNode;
}) {
  const { nodes, cut } = useMemo(() => safeElements(html, resolveImage, xhtml, maxChars), [html, resolveImage, xhtml, maxChars]);
  if (otherwise !== undefined && !shows(nodes)) return <>{otherwise}</>;
  return (
    <div className="md safe-html">
      {nodes}
      {cut && (
        <p className="preview-notice" role="status">
          Part of this content is not shown.
        </p>
      )}
    </div>
  );
}
