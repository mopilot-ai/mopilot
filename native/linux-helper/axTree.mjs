// The runtime's flat element list of one window as the helper protocol's accessibility tree (roles as AX names, ids as
// child-index paths from the app). Nothing secure carries a value, a secure field also loses everything below it, and
// frames are given only where the window's place on the screen is known.

const ROLES = new Map(
  Object.entries({
    frame: 'AXWindow',
    window: 'AXWindow',
    dialog: 'AXWindow',
    alert: 'AXWindow',
    'push button': 'AXButton',
    button: 'AXButton',
    'toggle button': 'AXButton',
    'check box': 'AXCheckBox',
    'radio button': 'AXRadioButton',
    entry: 'AXTextField',
    'password text': 'AXTextField',
    text: 'AXTextArea',
    'combo box': 'AXComboBox',
    link: 'AXLink',
    'menu item': 'AXMenuItem',
    'check menu item': 'AXMenuItem',
    'radio menu item': 'AXMenuItem',
    menu: 'AXMenu',
    'menu bar': 'AXMenuBar',
    slider: 'AXSlider',
    'page tab': 'AXTab',
    'table cell': 'AXCell',
    'table row': 'AXRow',
    'list item': 'AXRow',
    label: 'AXStaticText',
    static: 'AXStaticText',
    heading: 'AXHeading',
    image: 'AXImage',
    'document web': 'AXWebArea',
    'document frame': 'AXWebArea',
  }),
);
const SECURE_NAME = /password|passcode|secret|one-time code|verification code|(^|[^a-z0-9])pin([^a-z0-9]|$)/;

/** Roles a person types into. */
const INPUTS = new Set(['entry', 'text', 'text entry', 'text box', 'search box', 'combo box', 'spin button', 'autocomplete', 'editbar']);

/**
 * `secret`: the element's value is never passed on. `field`: a secure field, whose subtree goes too: a password box,
 * an input that names a secret, or one the toolkit protects (the runtime redacted it though nothing names it). Any
 * other element that only names a secret (a "Reset your password" window) keeps what is below it.
 */
function secrecy(element) {
  const role = String(element.controlType).toLowerCase();
  const named = SECURE_NAME.test(`${role} ${element.name} ${element.automationId}`.toLowerCase());
  // the runtime already hides a secure value
  const hidden = element.value === '[redacted]';
  const secret = named || hidden;
  return { secret, field: role === 'password text' || (secret && (INPUTS.has(role) || !named)) };
}

/** One element as a protocol node, its frame moved to screen points by `origin` (null: the window's place is unknown). */
function node(element, origin) {
  const { secret, field } = secrecy(element);
  const out = { id: `0.${element.runtimeId.join('.')}`, role: ROLES.get(String(element.controlType).toLowerCase()) ?? 'AXGroup' };
  if (element.name) out.title = element.name;
  if (field) out.subrole = 'AXSecureTextField';
  if (!secret && element.value) out.value = element.value;
  if (element.isDisabled) out.enabled = false;
  if (element.isSelected) out.selected = true;
  const f = element.frame;
  if (origin && f) out.frame = { x: origin.x + f.x, y: origin.y + f.y, w: f.width, h: f.height };
  return out;
}

/**
 * @param {any} snapshot the runtime's get_app_state snapshot
 * @param {{ name: string, positions: boolean, maxNodes: number, maxDepth: number }} o
 *   positions: window positions can be trusted (X11)
 */
export function accessibilityTree(snapshot, { name, positions, maxNodes, maxDepth }) {
  const origin = positions && snapshot.windowBounds ? snapshot.windowBounds : null;
  const root = { id: '0', role: 'AXApplication', title: name };
  /** @type {Map<string, { node: any, depth: number }>} */
  const placed = new Map([['', { node: root, depth: 0 }]]);
  let truncated = snapshot.truncation?.truncated === true;
  /** the paths of secure fields: whatever hangs below one (a code shown as its text) is dropped with it */
  const secure = new Set();
  // the list is in tree order, and elements that carry nothing are left out of it: a node hangs from its nearest listed ancestor
  for (const element of snapshot.elements ?? []) {
    const steps = element.runtimeId;
    if (steps.some((_, i) => secure.has(steps.slice(0, i).join('.')))) continue;
    if (secrecy(element).field) secure.add(steps.join('.'));
    let above = steps.length - 1;
    while (above > 0 && !placed.has(steps.slice(0, above).join('.'))) above--;
    // the root is placed under the empty path, so the walk up always ends on a listed node
    const parent = /** @type {{ node: any, depth: number }} */ (placed.get(steps.slice(0, above).join('.')));
    if (placed.size > maxNodes || parent.depth >= maxDepth) {
      truncated = true;
      continue;
    }
    const child = node(element, origin);
    (parent.node.children ??= []).push(child);
    placed.set(steps.join('.'), { node: child, depth: parent.depth + 1 });
  }
  return { root, truncated };
}
