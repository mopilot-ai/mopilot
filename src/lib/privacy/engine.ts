// Draws every private detail of the page as a grey bar: CSS highlight ranges over its text, masked title attributes and covered fields, kept up as the page changes. What is stored, copied or sent never changes.
import { findPrivate, maskPrivate } from '../../../shared/privateDetails.mjs';
import { terminalRows } from './terminals';

export const HIGHLIGHT = 'mp-private';
const FIELD = 'data-mp-private';
const CSS_TEXT = `::highlight(${HIGHLIGHT}){color:transparent;background-color:#808080}
[${FIELD}]:not(:focus){color:transparent!important;-webkit-text-fill-color:transparent;background:#808080!important}
@media (forced-colors:active){::highlight(${HIGHLIGHT}){color:transparent;background-color:CanvasText}}`;
/** Elements whose text reads on its own: a value may run across the spans inside one, never from one into the next. */
const BLOCK =
  /^(ADDRESS|ARTICLE|ASIDE|BLOCKQUOTE|BODY|BUTTON|DD|DIV|DT|FIGCAPTION|FOOTER|H[1-6]|HEADER|LI|MAIN|NAV|OL|P|PRE|SECTION|SUMMARY|TABLE|TBODY|TD|TH|THEAD|TR|UL)$/;
const UNREAD = /^(SCRIPT|STYLE|TEXTAREA|NOSCRIPT)$/i;
/** How long one pass may hold the main thread before the rest waits for an idle moment. */
export const SLICE_MS = 8;

function blockOf(node: Node): Element {
  let el = (node.nodeType === 1 ? node : node.parentNode) as Element;
  while (!BLOCK.test(el.tagName) && el.parentElement) el = el.parentElement;
  // a terminal's rows are read together: a long key wraps from one into the next
  return el.parentElement?.classList.contains('xterm-rows') ? el.parentElement : el;
}

type Piece = [text: Node, at: number];

/** The block's own text, with a break where a block inside it, or a line break, parts it. */
function read(block: Element): { text: string; pieces: Piece[] } {
  let text = '';
  const pieces: Piece[] = [];
  const walk = (el: Node) => {
    for (const child of el.childNodes) {
      if (child.nodeType === 3) {
        pieces.push([child, text.length]);
        text += child.nodeValue;
      } else if (child.nodeType === 1) {
        const tag = (child as Element).tagName;
        if (BLOCK.test(tag) || tag === 'BR') text += '\n';
        else if (!UNREAD.test(tag)) walk(child);
      }
    }
  };
  if (block.classList.contains('xterm-rows')) {
    const wrapped = terminalRows(block);
    Array.from(block.children).forEach((row, i) => {
      if (i && !wrapped(i)) text += '\n';
      walk(row);
    });
  } else walk(block);
  return { text, pieces };
}

/** Starts hiding in `doc` and returns what puts everything back. `names` are the signed-in accounts' names. */
export function startPrivacyMask(doc: Document, names: readonly string[]): () => void {
  const win = doc.defaultView!;
  const highlight = new win.Highlight();
  win.CSS.highlights.set(HIGHLIGHT, highlight);
  const style = doc.createElement('style');
  style.textContent = CSS_TEXT;
  doc.head.append(style);

  const found = new Map<Element, AbstractRange[]>();
  const titles = new WeakMap<Element, { real: string; shown: string }>();
  const dirty = new Set<Element>();
  const unvisited: Element[] = [];
  let idle = 0;

  const forget = (block: Element) => {
    for (const range of found.get(block) ?? []) highlight.delete(range);
    found.delete(block);
  };

  const scan = (block: Element) => {
    forget(block);
    const { text, pieces } = read(block);
    const ranges: AbstractRange[] = [];
    let p = 0;
    // hits come in order, so the piece that holds each is found walking forward once
    const place = (at: number) => {
      while (p + 1 < pieces.length && pieces[p + 1][1] <= at) p++;
      const [node, from] = pieces[p];
      return [node, Math.min(at - from, node.nodeValue!.length)] as const;
    };
    const cuts = pieces.length > 1 ? pieces.map((piece) => piece[1]) : [];
    for (const [start, end] of findPrivate(text, names, cuts)) {
      const [startContainer, startOffset] = place(start);
      const [endContainer, last] = place(end - 1);
      // static, not live: a changed block is read again anyway, and thousands of live ranges slow every change
      const range = new win.StaticRange({ startContainer, startOffset, endContainer, endOffset: last + 1 });
      highlight.add(range);
      ranges.push(range);
    }
    if (ranges.length) found.set(block, ranges);
  };

  const maskTitle = (el: Element) => {
    const title = el.getAttribute('title');
    if (title === null || titles.get(el)?.shown === title) return;
    const shown = maskPrivate(title, names);
    if (shown === title) return void titles.delete(el);
    titles.set(el, { real: title, shown });
    el.setAttribute('title', shown);
  };

  const cover = (el: Element) => {
    if (el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA') return;
    // a terminal's own hidden input, and a password that shows dots already, hold nothing to read
    const { value, type } = el as HTMLInputElement;
    el.toggleAttribute(FIELD, type !== 'password' && findPrivate(value, names).length > 0);
  };

  const visit = (el: Element) => {
    maskTitle(el);
    cover(el);
    if (UNREAD.test(el.tagName)) return;
    dirty.add(blockOf(el));
    // last first, so they are taken in page order; by sibling, as an indexed list is walked again on every read in some DOMs
    for (let child = el.lastElementChild; child; child = child.previousElementSibling) unvisited.push(child);
  };

  const pump = () => {
    idle = 0;
    const until = win.performance.now() + SLICE_MS;
    while (unvisited.length || dirty.size) {
      // elements first: a block is then read once, after all of it was seen
      const next = unvisited.pop();
      if (next) visit(next);
      else {
        const block = dirty.values().next().value!;
        dirty.delete(block);
        scan(block);
      }
      if (win.performance.now() >= until) {
        idle = win.requestIdleCallback(pump, { timeout: 100 });
        return;
      }
    }
  };
  const schedule = () => {
    // at once, before the frame is painted; what does not fit in a slice waits
    if (!idle) pump();
  };

  const observer = new win.MutationObserver((records) => {
    let removed = false;
    for (const record of records) {
      const target = record.target;
      if (record.type === 'attributes') {
        maskTitle(target as Element);
        cover(target as Element);
        continue;
      }
      if (record.type === 'childList') {
        removed ||= record.removedNodes.length > 0;
        cover(target as Element);
        for (const node of record.addedNodes) if (node.nodeType === 1) unvisited.push(node as Element);
      }
      dirty.add(blockOf(target));
    }
    if (removed) for (const block of found.keys()) if (!block.isConnected) forget(block);
    schedule();
  });
  const changed = (e: Event) => cover(e.target as Element);

  observer.observe(doc.body, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['title', 'value'],
  });
  doc.addEventListener('input', changed, true);
  doc.addEventListener('focusout', changed, true);
  unvisited.push(doc.body);
  pump();

  return () => {
    observer.disconnect();
    doc.removeEventListener('input', changed, true);
    doc.removeEventListener('focusout', changed, true);
    if (idle) win.cancelIdleCallback(idle);
    win.CSS.highlights.delete(HIGHLIGHT);
    style.remove();
    for (const el of doc.querySelectorAll('[title]')) {
      const kept = titles.get(el);
      if (kept && el.getAttribute('title') === kept.shown) el.setAttribute('title', kept.real);
    }
    for (const el of doc.querySelectorAll(`[${FIELD}]`)) el.removeAttribute(FIELD);
  };
}
