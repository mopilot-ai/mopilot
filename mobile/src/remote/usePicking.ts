// Getting files into a message: the camera, the system's photo picker and its file picker, one at a time, with what is being got ready, why something was left out, and a way to stop a video that is still being made smaller.
import { useEffect, useMemo, useRef, useState } from 'react';
import { AccessDenied } from '../platform/accessDenied';
import type { Media, Prep } from '../platform/media';
import { t } from '../ui/i18n';
import { explain } from './client';
import type { Picked } from './upload';
import { MAX_FILES, type useAttachments } from './useAttachments';

/** How long "Getting your selection…" stands alone before it says that a long video takes a while: the picker copies each original itself and has no percentage to give. */
export const hint = { after: 6000 };

export type Picking = {
  camera: () => void;
  photos: () => void;
  files: () => void;
  /** What is being got ready, once the picker has closed. */
  doing: { words: string; progress?: number; stop?: () => void } | null;
  error: string | null;
  /** iOS will not ask again: only its Settings give the camera. */
  denied: boolean;
  clear: () => void;
};

/** What is being done to the video: made smaller, or (after a size did not fit) a smaller size is tried. */
const shrinking = ({ index, count, retry }: Prep) =>
  t(`composer.${retry ? 'retrying' : 'shrinking'}${count > 1 ? 'Of' : ''}`, { index, total: count });

type State = { reading: boolean; videos: boolean; slow: boolean; prep: Prep | null; error: string | null; denied: boolean };
const IDLE: State = { reading: false, videos: false, slow: false, prep: null, error: null, denied: false };

/** Null where the app has no camera or library. The same object until something of it changes, so what holds it is not drawn again for nothing. */
export function usePicking(media: Media | undefined, files: Pick<ReturnType<typeof useAttachments>, 'add' | 'items'>): Picking | null {
  const [state, setState] = useState<State>(IDLE);
  const latest = useRef({ media, files });
  latest.current = { media, files };
  // a read that ends after the page is gone adds nothing, and a video still being made smaller stops with it
  const live = useRef(true);
  const stopper = useRef<AbortController | null>(null);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      stopper.current?.abort();
    };
  }, []);
  // the picker handed over a pick with a video in it, and reading it has run long with nothing to show: say what it is
  const waits = state.reading && state.videos && !state.prep;
  useEffect(() => {
    if (!waits) return;
    const timer = setTimeout(() => setState((old) => ({ ...old, slow: true })), hint.after);
    return () => clearTimeout(timer);
  }, [waits]);
  const calls = useMemo(() => {
    let open = false;
    const put = (change: Partial<State>) => {
      if (live.current) setState((old) => ({ ...old, ...change }));
    };
    const room = () => MAX_FILES - latest.current.files.items.length;
    /** iOS shows one picker at a time: a tap while one is on its way is dropped. */
    const one = async (work: (media: Media) => Promise<string>) => {
      const from = latest.current.media;
      if (open || !from) return;
      open = true;
      setState(IDLE);
      let end: Partial<State> = {};
      try {
        end = { error: (await work(from)) || null };
      } catch (e) {
        end = { error: explain(e), denied: e instanceof AccessDenied };
      }
      open = false;
      stopper.current = null;
      put({ ...IDLE, ...end });
    };
    /** Adds as many as the message has room for; says so when some were left out. */
    const addAll = (picked: Picked[]) => {
      if (!live.current) return '';
      const left = room();
      for (const file of picked.slice(0, left)) latest.current.files.add(file);
      return picked.length > left ? t('composer.tooMany') : '';
    };
    return {
      camera: () =>
        void one(async (from) => {
          const photo = await from.camera();
          return addAll(photo ? [photo] : []);
        }),
      photos: () =>
        void one(async (from) => {
          const control = new AbortController();
          stopper.current = control;
          // said from the tap on: the picker covers it while it is open and gives no signal when it closes, only when the choice has been read
          put({ reading: true });
          const { picked, refused, cancelled } = await from.library(room(), {
            signal: control.signal,
            progress: (prep) => put({ prep }),
            handed: ({ videos }) => put({ videos: videos > 0 }),
          });
          const cut = addAll(picked);
          // the person stopped it: what was ready is in the message
          if (cancelled) return '';
          const lost = refused.length > 1 ? t('composer.unreadable', { total: refused.length }) : (refused[0] ?? '');
          // both are told when both happened: one left out for want of room and one that could not be read
          return [cut, lost].filter(Boolean).join(' ');
        }),
      files: () => void one(async (from) => addAll(await from.files())),
      clear: () => setState(IDLE),
    };
  }, []);
  const offered = !!media;
  return useMemo(() => {
    if (!offered) return null;
    const { reading, slow, prep, error, denied } = state;
    const words = prep ? shrinking(prep) : t(slow ? 'composer.gettingLong' : 'composer.getting');
    return {
      ...calls,
      doing: reading ? { words, progress: prep?.fraction, stop: prep ? () => stopper.current?.abort() : undefined } : null,
      error,
      denied,
    };
  }, [offered, state, calls]);
}
