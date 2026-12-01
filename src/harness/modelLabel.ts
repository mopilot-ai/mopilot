// How an ACP model's name reads in a menu or chip: the harness's own name in front of it ("OpenCode/Big Pickle") and a
// trailing "Free" are not part of the model, so the name is the model's alone and Free becomes a tag. Another vendor's
// prefix ("Anthropic/Claude Sonnet") names the model's maker and stays.

/** The name to show, and whether the harness marks the model free. */
export function modelLabel(name: string, harness: string, free?: boolean): { name: string; free: boolean } {
  let text = name.trim();
  const slash = text.indexOf('/');
  // the prefix is the harness's own when it starts with the harness's name ("OpenCode", "OpenCode Zen", "Kilo Gateway")
  if (slash > 0 && slash < text.length - 1 && harness && text.slice(0, slash).toLowerCase().startsWith(harness.toLowerCase()))
    text = text.slice(slash + 1).trim();
  const named = /\s+free$/i.test(text);
  if (named) text = text.replace(/\s+free$/i, '');
  // the harness's own data, when it has some, says whether a model is free; its name only when it has none
  return { name: text || name, free: free ?? named };
}

/** The same name as one line of text (a row's detail, a chip, a switch's label), Free as a suffix; the name alone when it is not free. */
export function modelText(name: string, harness: string): string;
export function modelText(name: string | null, harness: string): string | null;
export function modelText(name: string | null, harness: string): string | null {
  if (name === null) return null;
  const m = modelLabel(name, harness);
  return m.free ? `${m.name} · Free` : m.name;
}
