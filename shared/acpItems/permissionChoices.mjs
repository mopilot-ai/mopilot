// An ACP permission request's options as the approval card's buttons, in the window and in the Chrome side panel.

const KIND_LABEL = Object.freeze({
  allow_once: 'Allow once',
  allow_always: 'Allow always',
  reject_once: 'Deny once',
  reject_always: 'Deny always',
});

/** The names agents give the plain choices; any other name ("Approve plan", "Allow in this chat") says something this card keeps. */
const GENERIC =
  /^\s*(|allow|yes|ok|allow once|allow always|always allow|always|reject|deny|no|reject once|reject always|always reject|always deny)\s*$/i;

/**
 * The harness's options, labelled by their ACP kind so every harness's card reads the same ("Allow once", "Allow always");
 * an option of another kind keeps the agent's own name.
 *
 * The harness's options as given: the first allow is the primary button, the first reject is Deny,
 * the rest go in the dropdown. Without a reject option Deny cancels the request.
 */
export function permissionChoices(options) {
  const list = Array.isArray(options) ? options : [];
  const choice = (o) => ({
    label: (GENERIC.test(o.name ?? '') && KIND_LABEL[o.kind]) || o.name || o.optionId,
    result: { optionId: o.optionId },
  });
  const allow = list.find((o) => o.kind === 'allow_once') ?? list.find((o) => String(o.kind).startsWith('allow'));
  const reject = list.find((o) => o.kind === 'reject_once') ?? list.find((o) => String(o.kind).startsWith('reject'));
  const primary = allow
    ? choice(allow)
    : list[0]
      ? choice(list[0])
      : {
          label: 'OK',
          result: { optionId: null },
        };
  const more = list.filter((o) => o !== allow && o !== reject && o.optionId !== primary.result.optionId).map(choice);
  return {
    primary,
    more,
    deny: { optionId: reject?.optionId ?? null },
  };
}
