// Model search for the picker: the searchable entry of a model, typo-tolerant ranking, favorite keys and the capped slice a long list renders.

/** One model of one agent, as the picker's search lists it (every agent, on This Mac or on a machine, gives the same shape). */
export interface SearchModel {
  /** the agent's id without its `acp:` prefix, so a favorite is shared by This Mac and a machine */
  agent: string;
  agentLabel: string;
  /** the model's id as its agent knows it */
  id: string;
  label: string;
  /** the provider the agent groups it under (opencode lists many), when it says one */
  provider?: string;
  /** an older version the agent marks as such: folded behind Show more */
  more?: boolean;
}

/** Lowercase, accents removed ("Café" and "cafe\u0301" both read "cafe"), so decomposed and composed names match. */
export const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase();

/** The key a favorite is saved under: shared by every chat, This Mac or a machine. */
export const favoriteKey = (agent: string, id: string) => `${agent.replace(/^acp:/, '')}\u0000${id}`;
export const modelKey = (m: Pick<SearchModel, 'agent' | 'id'>) => favoriteKey(m.agent, m.id);

/** Saved favorites, keeping only well-formed distinct keys (a hand-edited or older file loses the rest). */
export function favoritesOf(saved: unknown): string[] {
  if (!Array.isArray(saved)) return [];
  return [...new Set(saved.filter((k): k is string => typeof k === 'string' && k.includes('\u0000')))].slice(0, 200);
}

/** Whether `a` is within one edit of `b`: a letter changed, dropped, added, or two neighbours swapped. */
function nearby(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  const restA = a.slice(i);
  const restB = b.slice(i);
  if (restA.length === restB.length)
    return restA.slice(1) === restB.slice(1) || (restA[0] === restB[1] && restA[1] === restB[0] && restA.slice(2) === restB.slice(2));
  return restA.length > restB.length ? restA.slice(1) === restB : restB.slice(1) === restA;
}

/** Whether the letters of `q` all appear in `w`, in order. */
function inOrder(q: string, w: string): boolean {
  let at = 0;
  for (const c of q) {
    at = w.indexOf(c, at) + 1;
    if (!at) return false;
  }
  return true;
}

/** How well one query word fits a model's words: 0 a word starts with it, 1 it is inside one, 2 it is typed with a typo or letters left out; null no fit. */
function wordScore(q: string, words: string[], whole: string): number | null {
  if (words.some((w) => w.startsWith(q))) return 0;
  if (whole.includes(q)) return 1;
  // a typo is only forgiven in a word long enough that one wrong letter does not make it another word
  if (q.length < 4) return null;
  if (words.some((w) => nearby(q, w) || nearby(q, w.slice(0, q.length)) || nearby(q, w.slice(0, q.length + 1)))) return 2;
  // letters left out of one word ("mnshot" for "moonshot"), in a longer query only
  return q.length >= 5 && words.some((w) => inOrder(q, w)) ? 3 : null;
}

/** The models that fit `query` (every word of it fits the name, id, provider or agent), best first; the agent's own order breaks ties. */
export function searchModels<T extends SearchModel>(models: readonly T[], query: string): T[] {
  const q = fold(query).split(/\s+/).filter(Boolean);
  if (!q.length) return [...models];
  const scored: { m: T; score: number; i: number }[] = [];
  models.forEach((m, i) => {
    const whole = fold([m.label, m.id, m.provider ?? '', m.agentLabel].join(' '));
    const words = whole.split(/[^\p{L}\p{N}.]+/u).filter(Boolean);
    let score = 0;
    for (const w of q) {
      const s = wordScore(w, words, whole);
      if (s === null) return;
      score += s;
    }
    // a name that starts with the query leads the ones that only mention it
    if (fold(m.label).startsWith(q.join(' '))) score -= 1;
    scored.push({ m, score, i });
  });
  return scored.sort((a, b) => a.score - b.score || a.i - b.i).map((x) => x.m);
}

/** How many rows one page of a long list renders. */
export const PAGE = 40;
