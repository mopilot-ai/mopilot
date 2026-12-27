// The New chat screen mounted alone for component tests, and the taps its tests share: chips, sheet rows and +.
import { useState } from 'react';
import assert from 'node:assert/strict';
import { act, createElement, createRoot, flush, click, inputText } from './component-kit';
import { fakeDraft } from './drafts';
const modulePath = '../../../mobile/src/screens/NewChat';
const linkPath = '../../../mobile/src/macLink';
const { NewChat } = await import(modulePath);
const { MacLinkProvider } = await import(linkPath);

export const PROMPT = 'Describe a task';
const mounted: any[] = [];
export async function mount(runtime: any, media: any, extra: any = {}, snap?: any) {
  // one screen at a time: the click helpers search the whole document
  for (const old of mounted.splice(0)) await act(async () => old.root.unmount()), old.host.remove();
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  const opened: string[] = [];
  const sents: { text: string; warning?: string }[] = [];
  // what the app is told when Start is tapped (the text) and when the Mac refuses it (null)
  const sendings: (string | null)[] = [];
  let backs = 0;
  // the app owns the first message; this stands in for it
  const Owner = () => {
    const [drafts] = useState(() => fakeDraft(''));
    const screen = createElement(NewChat, {
      runtime,
      media,
      open: (id: string, sent: { text: string; warning?: string }) => (opened.push(id), sents.push(sent)),
      sending: (text: string | null) => sendings.push(text),
      back: () => backs++,
      drafts,
      ...extra,
    });
    return snap ? createElement(MacLinkProvider, { state: snap, runtime }, screen) : screen;
  };
  await act(async () => root.render(createElement(Owner)));
  await flush();
  return { host, root, opened, sents, sendings, backs: () => backs };
}
export const has = (host: HTMLElement, re: RegExp, message = `the screen shows ${re}`) => assert.match(host.textContent!, re, message);
export const button = (host: HTMLElement, title: string) =>
  [...host.querySelectorAll('button')].find((b) => b.textContent === title || b.getAttribute('aria-label') === title) as
    | HTMLButtonElement
    | undefined;
const buttons = () => [...document.querySelectorAll('button')];
const labelOf = (b: Element) => b.getAttribute('aria-label') ?? '';
/** New chat's one chip, which opens the setup sheet. */
export const setupChip = () => buttons().find((b) => labelOf(b).startsWith('New chat, ')) as HTMLButtonElement | undefined;
/**
 * A choice of the new chat (Agent, Computer, Project, Folder, Account): its row in the setup sheet. While the sheet is shut the
 * result is a stand-in whose tap opens the sheet and then presses the row, as a person would, and whose text is the chip's.
 */
export const chip = (host: HTMLElement, label: string): HTMLButtonElement => {
  const sought = label === 'Sign-in' ? 'Account' : label;
  const found = buttons()
    .filter((b) => labelOf(b).startsWith(`${sought}, `))
    .at(-1);
  if (found) return found as HTMLButtonElement;
  const open = setupChip();
  if (!open) return undefined as never;
  return {
    textContent: open.textContent,
    getAttribute: (name: string) => open.getAttribute(name),
    sought,
  } as unknown as HTMLButtonElement;
};
/** Whether the setup sheet has a row for the choice (opened for a look when it is shut, and closed again). */
export const offers = async (label: string) => {
  const sought = label === 'Sign-in' ? 'Account' : label;
  const shut = !document.body.textContent!.includes('Your draft stays');
  if (shut) {
    await act(async () => setupChip()!.click());
    await flush();
  }
  const found = buttons().some((b) => labelOf(b).startsWith(`${sought}, `));
  if (shut) {
    const close = buttons()
      .filter((b) => labelOf(b) === 'Close')
      .at(-1)!;
    await act(async () => close.click());
    await flush();
  }
  return found;
};
export const tap = async (el: HTMLElement) => {
  // the stand-in of a choice that lives in the setup sheet: open the sheet, then press the row
  const sought = (el as any).sought as string | undefined;
  if (sought) {
    await act(async () => setupChip()!.click());
    await flush();
    el = buttons()
      .filter((b) => labelOf(b).startsWith(`${sought}, `) || labelOf(b) === sought)
      .at(-1) as HTMLElement;
    assert.ok(el, `row ${sought}`);
  }
  await act(async () => el.click());
  await flush();
};
export const typeIn = (text: string) => inputText(PROMPT, text);
/** A sheet's row, named exactly; the sheet is drawn after the page, so the last match is the row and not a chip or the pill. */
export const row = async (title: string) => {
  const el = [...document.querySelectorAll('button')].filter((b) => b.getAttribute('aria-label') === title).at(-1);
  assert.ok(el, `row ${title}`);
  await tap(el as HTMLElement);
};
/** The + menu, then one of its rows ('Photo library' names the full picker). */
export const attach = async (row: string) => {
  await click('Add to session');
  await click(row === 'Photo library' ? 'Photos' : row);
};
/** The thumbnail of an attached file in the composer, by its name and what the strip says of it ('attached', 'sending 0%', 'failed: …'). */
export const tile = (host: HTMLElement, name: string, state: string) => host.querySelector(`[aria-label="${name}, ${state}"]`);
