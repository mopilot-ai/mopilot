// What the Apps rows' tests press: a row's buttons, and the dialog and the question they open on the body.
import { mock } from 'node:test';
import { click, type, flush } from './shell-chrome-kit.ts';

/** The pages the dialog's link opened; a test imports this before the component it renders. */
export const opened: string[] = [];
mock.module('../../src/session/open.ts', { namedExports: { openLink: (url: string) => opened.push(url) } });

export const button = (label: string) => document.body.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
export const dialog = () => document.body.querySelector<HTMLElement>('.dialog');
export const question = () => document.body.querySelector<HTMLElement>('.mk-dialog');
export const field = (label: string) => document.body.querySelector<HTMLInputElement>(`.dialog input[aria-label="${label}"]`)!;
export const inDialog = (text: string) => [...dialog()!.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === text)!;
export const link = () => dialog()!.querySelector('a.connect-link')?.getAttribute('href') ?? null;
export const alert = () => dialog()!.querySelector('[role="alert"]')?.textContent ?? null;

export async function fill(values: Record<string, string>) {
  for (const [label, value] of Object.entries(values)) await type(field(label), value);
}
export async function enter(el: Element) {
  el.dispatchEvent(
    new (window as any).KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
    }),
  );
  await flush();
}
export async function escape() {
  window.dispatchEvent(
    new (window as any).KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
    }),
  );
  await flush();
}
/** Disconnect, then the question's own answer. */
export async function disconnect(name: string, answer: 'Disconnect' | 'Cancel' = 'Disconnect') {
  await click(button(`Disconnect ${name}`));
  await click([...question()!.querySelectorAll('button')].find((b) => b.textContent === answer));
}
