// The composer as a chat wires it, over a fake phone and a fake computer: the field, the voice, what + offers and the lines about them.
import assert from 'node:assert/strict';
import { useState } from 'react';
import { act, createElement, createRoot, flush } from './component-kit';
import { chunkReply, fakeMedia } from './m3';

// module paths held in variables, as the phone tests do, so the root type check does not follow into the React Native sources
const at = (path: string) => `../../../mobile/src/${path}`;
const { Composer } = await import(at('components/Composer'));
const { ComposerNotes, hasNotes } = await import(at('components/ComposerNotes'));
const { AddMenu } = await import(at('components/AddMenu'));
const { useComposerVoice } = await import(at('remote/useComposerVoice'));
const { usePicking } = await import(at('remote/usePicking'));

const roots: { root: any; host: HTMLElement }[] = [];
/** Takes away whatever a test left mounted, so a failed one does not make the next one fail. */
export async function unmountComposers() {
  for (const { root, host } of roots.splice(0)) {
    await act(async () => root.unmount());
    host.remove();
  }
}

/** A computer that takes a recording's parts and says what it heard. */
export const hears =
  (said: () => unknown = () => ({ text: 'what was said' })) =>
  async (method: string, params: any) =>
    method === 'chat.attach' ? chunkReply(params) : said();

export type ComposerOptions = {
  /** The phone's camera, library and microphone; `null`: the app has none. */
  media?: any;
  request?: (method: string, params: any) => Promise<unknown>;
  draft?: string;
  /** How many files the message holds already. */
  held?: number;
  /** More for the composer and for the + menu. */
  composer?: Record<string, unknown>;
  menu?: Record<string, unknown>;
};

export async function mountComposer(options: ComposerOptions = {}) {
  const media = options.media === undefined ? fakeMedia().media : (options.media ?? undefined);
  const request = options.request ?? hears();
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const owned = { root, host };
  roots.push(owned);
  const draft = { value: options.draft ?? '', set: (_text: string) => {} };
  const added: any[] = [];
  const files = {
    items: Array.from({ length: options.held ?? 0 }, (_, key) => ({ key })),
    add: (file: any) => {
      added.push(file);
      files.items = [...files.items, { key: 100 + added.length }];
    },
  };
  const sent: string[] = [];
  let voice: any;
  function Owner() {
    const [text, setText] = useState(draft.value);
    const [box, setBox] = useState<unknown>(null);
    draft.value = text;
    draft.set = setText;
    const picking = usePicking(media, files as any);
    voice = useComposerVoice({ media, request: request as any, draft: text, setDraft: setText });
    return [
      createElement(Composer, {
        key: 'composer',
        draft: text,
        setDraft: setText,
        placeholder: 'Message',
        voice,
        onAttach: picking ? setBox : undefined,
        tray: hasNotes(voice, picking) ? createElement(ComposerNotes, { voice, picking }) : null,
        disabled: !text.trim(),
        send: () => {
          sent.push(text);
          setText('');
        },
        ...options.composer,
      }),
      picking &&
        createElement(AddMenu, {
          key: 'menu',
          anchor: box as any,
          onClose: () => setBox(null),
          picking,
          full: files.items.length >= 10,
          ...options.menu,
        }),
    ];
  }
  await act(async () => root.render(createElement(Owner)));
  await flush();
  return {
    host,
    draft,
    added,
    sent,
    voice: () => voice,
    /** The words on the page. */
    text: () => host.textContent ?? '',
    button: (label: string) => host.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement | null,
    /** The controls at the composer's right end, or in its voice bar, in the order they stand. */
    labels: () => [...host.querySelectorAll('button')].map((b) => b.getAttribute('aria-label') ?? b.textContent ?? ''),
    field: () => {
      const input = host.querySelector('input') as any;
      assert.ok(input, 'the message field');
      return input;
    },
    done: async () => {
      const i = roots.indexOf(owned);
      if (i >= 0) roots.splice(i, 1);
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

/** The style a view asked for, as one object. */
export const styleOf = (el: Element | null | undefined): Record<string, any> => JSON.parse(el?.getAttribute('data-style') ?? '{}');
