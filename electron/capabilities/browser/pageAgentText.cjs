// The page agent's reads of a page's visible text: get_page_text's text, and whether the text holds a phrase (browser_computer's wait until_text).
//
// textKit is serialized with Function.prototype.toString into the page agent (pageAgent.cjs), so it must not close
// over anything: the page agent hands it the helpers it needs.

/* eslint-disable no-restricted-globals */
/**
 * @param {{ clean: (s: unknown) => string, under: (roots: any[], sel?: string) => Element[], frameDoc: (el: Element) => Document | null,
 *           refAny: (el: Element) => string, isPasswordLike: (el: Element) => boolean, visible: (el: Element) => boolean,
 *           styleOf: (el: Element) => CSSStyleDeclaration | null }} h
 */
function textKit(h) {
  /** Visible text, the main content first when the page marks one. */
  function text({ maxChars = 50000 } = {}) {
    const main = /** @type {HTMLElement | null} */ (document.querySelector('main, [role="main"], article'));
    const mainText = main ? String(main.innerText || '').trim() : '';
    const body = document.body ? String(document.body.innerText || '') : '';
    const t = mainText.length > 200 ? mainText : body;
    const truncated = t.length > maxChars;
    // never half of an emoji at the cut: the result goes on to the model as JSON (prefixUnits, inlined: this runs in the page)
    const cut = truncated ? t.slice(0, maxChars).replace(/[\uD800-\uDBFF]$/, '') : t;
    return { text: cut, truncated, title: document.title, url: location.href };
  }

  /**
   * Whether the visible text of this document and its same-origin frames holds `text` (ignoring case and spacing); the refs of cross-origin
   * frames come back for main to ask in their own process.
   * @param {{ text?: string }} [o]
   */
  function hasText({ text: wanted } = {}) {
    const want = h.clean(wanted).toLowerCase();
    const frames = [];
    let found = false;
    const scan = (doc) => {
      if (!doc.body) return;
      if (h.clean(doc.body.innerText).toLowerCase().includes(want)) found = true;
      for (const f of found ? [] : h.under([doc], 'iframe, frame')) {
        // a frame nobody sees has no visible text
        if (!f.getClientRects().length) continue;
        const inner = h.frameDoc(f);
        if (inner) scan(inner);
        else frames.push(h.refAny(f));
      }
    };
    scan(document);
    return { found, frames };
  }

  /** Whether `el` or something around it is fully transparent: a dialog that is closed, a decoy for autofill. */
  function transparent(el) {
    for (let n = el; n; n = n.parentElement || n.getRootNode().host || null) if (h.styleOf(n)?.opacity === '0') return true;
    return false;
  }

  /** Whether the page shows a password or one-time-code field: the page asks for a sign-in (pageNotes.cjs). */
  function asksSignin() {
    return h
      .under([document], 'input')
      .some(
        (el) =>
          (h.isPasswordLike(el) || /\bone-time-code\b/i.test(el.getAttribute('autocomplete') || '')) && h.visible(el) && !transparent(el),
      );
  }

  return { text, hasText, asksSignin };
}

module.exports = { textKit };
