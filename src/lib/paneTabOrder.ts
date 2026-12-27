// The order of the side pane's tabs as a person arranges it: pinned ones first, a tab put beside another by a drag.

type Pinnable = { id: string; pinned?: boolean };

/** Pinned tabs first, each group as it was. */
export function pinnedFirst<T>(items: readonly T[], pinned: (item: T) => boolean | undefined): T[] {
  return [...items.filter((t) => pinned(t)), ...items.filter((t) => !pinned(t))];
}

/** The tabs with `id` pinned or not, standing where the pinned ones end. */
export function withPin<T extends Pinnable>(tabs: readonly T[], id: string, pinned: boolean): T[] {
  const tab = tabs.find((t) => t.id === id);
  if (!tab) return [...tabs];
  const rest = tabs.filter((t) => t !== tab);
  const end = rest.findIndex((t) => !t.pinned);
  rest.splice(end < 0 ? rest.length : end, 0, { ...tab, pinned });
  return rest;
}

/** The tabs with `id` moved just before or after `anchor`; the same array when that changes nothing. */
export function placeTab<T extends Pinnable>(tabs: T[], id: string, anchor: string, after: boolean): T[] {
  const tab = tabs.find((t) => t.id === id);
  const rest = tabs.filter((t) => t !== tab);
  const at = rest.findIndex((t) => t.id === anchor);
  if (!tab || at < 0) return tabs;
  const out = [...rest.slice(0, at + Number(after)), tab, ...rest.slice(at + Number(after))];
  return out.every((t, i) => t === tabs[i]) ? tabs : out.map((t) => (t === tab ? { ...t, arranged: true } : t));
}
