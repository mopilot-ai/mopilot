// How an ACP model's name reads in a menu or chip: the harness's own base prefix ("OpenCode/Big Pickle",
// "OpenCode Zen/Big Pickle", "Kilo Gateway/Claude Sonnet 4") and a trailing "Free" drop off the model name, while a
// distinct plan sub-provider under the harness ("opencode-go/DeepSeek V4.1 Flash", "OpenCode Go/...") becomes a tag
// ("Go") so it never collides with the base provider. Another vendor's prefix ("Anthropic/Claude Sonnet") stays.

/** Generic gateway/base-provider words that repeat the harness's default provider rather than a separate plan. */
const BASE_SUFFIX = /^(?:gateway|zen)$/i;

/** Format an all-lowercase slug ("go", "pro-max") as readable words ("Go", "Pro Max"); mixed-case text stays as given. */
const titleWords = (s: string) => (s === s.toLowerCase() ? s.replace(/[-_]+/g, ' ').replace(/\b[a-z]/g, (c) => c.toUpperCase()) : s);

/** Split a trimmed string on its first `/` when both sides are non-empty. */
function splitPrefix(text: string): { prefix: string; rest: string } | null {
  const slash = text.indexOf('/');
  if (slash <= 0 || slash >= text.length - 1) return null;
  return { prefix: text.slice(0, slash).trim(), rest: text.slice(slash + 1).trim() };
}

/** Classify a leading provider prefix against `harness`: base harness (strip), sub-provider plan (`tag`), or external vendor. */
function classifyPrefix(prefix: string, harness: string): { kind: 'base' } | { kind: 'plan'; tag: string } | { kind: 'vendor' } {
  const h = harness.trim().toLowerCase();
  const p = prefix.toLowerCase();
  if (!h) return { kind: 'vendor' };
  if (p === h) return { kind: 'base' };
  if (!p.startsWith(`${h} `) && !p.startsWith(`${h}-`)) return { kind: 'vendor' };
  const suffix = prefix
    .slice(h.length)
    .replace(/^[\s-]+/, '')
    .trim();
  if (!suffix || BASE_SUFFIX.test(suffix)) return { kind: 'base' };
  return { kind: 'plan', tag: titleWords(suffix) };
}

/** The name to show, whether the harness marks the model free, and an optional plan sub-provider tag (such as "Go"). */
export function modelLabel(name: string, harness: string, free?: boolean): { name: string; free: boolean; tag?: string } {
  let text = name.trim();
  let tag: string | undefined;
  const split = splitPrefix(text);
  if (split) {
    const cls = classifyPrefix(split.prefix, harness);
    if (cls.kind === 'base') text = split.rest;
    else if (cls.kind === 'plan') {
      text = split.rest;
      tag = cls.tag;
    }
  }
  const named = /\s+free$/i.test(text);
  if (named) text = text.replace(/\s+free$/i, '');
  // the harness's own data, when it has some, says whether a model is free; its name only when it has none
  return { name: text || name, free: free ?? named, ...(tag ? { tag } : {}) };
}

/** The same name as one line of text (a row's detail, a chip, a switch's label, a select option), with plan tag and Free suffixes. */
export function modelText(name: string, harness: string, free?: boolean): string;
export function modelText(name: string | null, harness: string, free?: boolean): string | null;
export function modelText(name: string | null, harness: string, free?: boolean): string | null {
  if (name === null) return null;
  const m = modelLabel(name, harness, free);
  return [m.name, m.tag, m.free ? 'Free' : null].filter(Boolean).join(' · ');
}

export interface ModelOptionGroup<T> {
  key: string;
  label: string | null;
  items: T[];
}

/**
 * Group a flat model option list by provider when it spans two or more providers (such as OpenCode Go and OpenCode),
 * putting plan sub-providers first and keeping other providers in their reported order. A list with zero or one
 * provider prefix stays flat and untouched.
 */
export function groupModelOptions<T extends { value: unknown; name?: string | null }>(
  values: readonly T[],
  harness: string,
  known?: ReadonlyMap<string, { providerName?: string }>,
): ModelOptionGroup<T>[] {
  type Bucket = { key: string; rank: number; label: string; items: T[] };
  const buckets = new Map<string, Bucket>();
  const namedKeys = new Set<string>();
  const harnessTitle = harness.trim();
  for (const item of values) {
    const raw = (item.name ?? '').trim() || (typeof item.value === 'string' ? item.value.trim() : '');
    const split = splitPrefix(raw);
    const cls = split ? classifyPrefix(split.prefix, harness) : null;
    const key = !cls
      ? 'other'
      : cls.kind === 'plan'
        ? `plan:${cls.tag.toLowerCase()}`
        : cls.kind === 'base'
          ? 'base'
          : `vendor:${split!.prefix.toLowerCase()}`;
    if (cls) namedKeys.add(key);
    let bucket = buckets.get(key);
    if (!bucket) {
      let rank = 2;
      let label = 'Other';
      if (split && cls) {
        const rawKnown = known?.get(String(item.value))?.providerName?.trim();
        const niceKnown = rawKnown && rawKnown !== rawKnown.toLowerCase() ? rawKnown : null;
        if (cls.kind === 'plan') {
          rank = 0;
          label = niceKnown ?? (split.prefix !== split.prefix.toLowerCase() ? split.prefix : `${harnessTitle} ${cls.tag}`);
        } else if (cls.kind === 'vendor') {
          rank = 1;
          label = niceKnown ?? titleWords(split.prefix);
        } else {
          rank = 1;
          label = niceKnown ?? (split.prefix !== split.prefix.toLowerCase() ? split.prefix : harnessTitle);
        }
      }
      bucket = { key, rank, label, items: [] };
      buckets.set(key, bucket);
    }
    bucket.items.push(item);
  }
  if (namedKeys.size < 2) return [{ key: 'all', label: null, items: [...values] }];
  return [...buckets.values()].sort((a, b) => a.rank - b.rank).map(({ key, label, items }) => ({ key, label, items }));
}
