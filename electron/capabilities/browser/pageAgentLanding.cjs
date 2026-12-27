// The page agent's hit test: which element a click at a point reaches, and what keeps a click on a control from it.
//
// landingKit is serialized with Function.prototype.toString into the page agent (pageAgent.cjs), so it must not close
// over anything: the page agent hands it the helpers it needs.

/** @param {{ shadowOf: (n: any) => any, describe: (el: any) => string, enabled: (el: any) => boolean }} h */
function landingKit(h) {
  /** The element at a point of `doc`'s own viewport, through shadow roots. */
  function topAt(doc, x, y) {
    let el = doc.elementFromPoint(x, y);
    while (el && h.shadowOf(el) && typeof h.shadowOf(el).elementFromPoint === 'function') {
      const inner = h.shadowOf(el).elementFromPoint(x, y);
      if (!inner || inner === el) break;
      el = inner;
    }
    return el;
  }

  /** Whether `a` is `b` or inside it, shadow roots included. */
  function within(a, b) {
    for (let n = a; n; n = n.parentNode || n.host) if (n === b) return true;
    return false;
  }

  /** Whether a click on `t` reaches the control `el`: `t` is in it, or in its label with no link or other control there to take the click. */
  function reaches(t, el) {
    if (within(t, el)) return true;
    const own = t.closest('label, a[href], button, input, select, textarea');
    return own?.localName === 'label' && own.control === el;
  }

  /**
   * A click on the control `el` at a point of its own frame's viewport. `cover`: what is there instead of the control, or null (a script's
   * click waits until nothing is). `bar`: why a click on its ref would not land ('hidden', 'disabled', 'covered'; clickLanding.cjs), or
   * null; a container that takes the click for its control (a card around a hidden radio) is not in front of it.
   */
  function landing(el, x, y) {
    const t = topAt(el.ownerDocument, x, y);
    const cover = t && !reaches(t, el) ? h.describe(t) : null;
    const covered = cover && !within(el, t) ? 'covered' : null;
    return { cover, bar: !el.getClientRects().length ? 'hidden' : h.enabled(el) ? covered : 'disabled' };
  }

  return { topAt, landing };
}

module.exports = { landingKit };
