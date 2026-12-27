// Audio and video use local range-capable transport and retire playback on path change or retry.
import { useEffect, useRef, useState } from 'react';
import { assetUrl, fileName } from '../../lib/paths';
import { toast } from '../../store/core';
import { PictureNotes } from '../ui/notes/PictureNotes';
import { videoFrame } from '../ui/notes/addNotes';
import { frameSlot, keptFrames } from '../ui/notes/keptNotes';
import { useNotesTarget, type NotesTarget } from '../ui/notes/notesTarget';
import { PreviewError, PreviewLoading } from './PreviewStatus';
import type { PreviewLifecycle } from './PreviewSwap';

export function FileMediaPreview({
  path,
  kind,
  revision,
  onRetry,
  onReady,
  onFailure,
}: { path: string; kind: 'audio' | 'video'; revision?: string; onRetry: () => void } & PreviewLifecycle) {
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const media = useRef<HTMLVideoElement & HTMLAudioElement>(null);
  const src = assetUrl(path) + (revision ? `?preview=${encodeURIComponent(revision)}` : '');
  const target = useNotesTarget();
  const [frame, setFrame] = useState<{ url: string; at: number; video: string; target: NotesTarget } | null>(null);
  const grabbing = useRef(false);
  const notesOnFrame = async (to: NotesTarget) => {
    if (grabbing.current) return;
    grabbing.current = true;
    const video = media.current!;
    video.pause();
    const paused = video.currentTime;
    const kept = keptFrames.get(frameSlot(to.chatId, path, paused));
    try {
      let at = kept?.at ?? paused;
      let url = await videoFrame(src, at);
      // recorded anew since: the frame on screen, not the one the notes were on
      if (kept && url !== kept.url) url = await videoFrame(src, (at = paused));
      setFrame({ url, at, video: path, target: to });
    } catch {
      toast("Couldn't read this frame.", 'error');
    }
    grabbing.current = false;
  };
  useEffect(() => {
    const element = media.current!;
    element.src = src;
    return () => {
      element.pause();
      element.removeAttribute('src');
      element.load();
    };
  }, [src]);
  if (state === 'error')
    return <PreviewError message="Could not play this file. The file or its audio/video encoding may be unsupported." onRetry={onRetry} />;
  const props = {
    ref: media,
    src,
    controls: true,
    preload: 'auto',
    onLoadedData: () => {
      setState('ready');
      onReady();
    },
    onError: () => {
      setState('error');
      onFailure();
    },
    'aria-label': kind === 'video' ? 'Video preview' : 'Audio preview',
  };
  return (
    <div className="file-media-preview">
      {state === 'loading' && <PreviewLoading />}
      {kind === 'video' ? <video {...props} /> : <audio {...props} />}
      {kind === 'video' && state === 'ready' && target && (
        <button type="button" className="btn-pill file-media-notes" onClick={() => notesOnFrame(target)}>
          Add notes
        </button>
      )}
      {frame && (
        <PictureNotes
          target={frame.target}
          src={frame.url}
          name={fileName(frame.video)}
          video={frame.video}
          at={frame.at}
          onClose={() => setFrame(null)}
          onAdded={() => setFrame(null)}
        />
      )}
    </div>
  );
}
