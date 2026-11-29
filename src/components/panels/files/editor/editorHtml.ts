// What a language server's hover and completion docs may draw: its Markdown's HTML cut down to plain formatting, code and web links, with no scripts, handlers, styles, images or frames.

/** Tags kept, with their text; any other element is replaced by its text. */
const KEEP = new Set([
  'p',
  'br',
  'hr',
  'pre',
  'code',
  'span',
  'div',
  'em',
  'strong',
  'b',
  'i',
  's',
  'del',
  'blockquote',
  'ul',
  'ol',
  'li',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
  'a',
]);
/** Tags dropped with everything in them. */
const DROP = new Set(['script', 'style', 'iframe', 'object', 'embed', 'template', 'svg', 'math', 'noscript', 'link', 'meta']);

/** `node`'s copy as it may be drawn, into `doc` (null: dropped). */
function clean(node: Node, doc: Document): Node | null {
  if (node.nodeType === 3) return doc.createTextNode((node as Text).data);
  if (node.nodeType !== 1) return null;
  const el = node as Element;
  const tag = el.tagName.toLowerCase();
  if (DROP.has(tag)) return null;
  const out = KEEP.has(tag) ? doc.createElement(tag) : doc.createDocumentFragment();
  if (out instanceof Element) {
    // the highlighter's token classes on code, and a web link's target, are all that is kept
    const cls = el.getAttribute('class');
    if (cls && /^[\w\s-]+$/.test(cls)) out.setAttribute('class', cls);
    const href = el.getAttribute('href');
    if (tag === 'a' && href && /^https?:\/\//i.test(href)) {
      out.setAttribute('href', href);
      out.setAttribute('target', '_blank');
      out.setAttribute('rel', 'noreferrer noopener');
    }
  }
  for (const child of [...el.childNodes]) {
    const kept = clean(child, doc);
    if (kept) out.appendChild(kept);
  }
  return out;
}

/** `html` with only plain formatting, code and web links left. */
export function sanitizeDocHtml(html: string): string {
  const parsed = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  const holder = parsed.createElement('div');
  for (const child of [...parsed.body.childNodes]) {
    const kept = clean(child, parsed);
    if (kept) holder.appendChild(kept);
  }
  return holder.innerHTML;
}
