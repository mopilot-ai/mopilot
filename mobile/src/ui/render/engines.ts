// Where the mermaid and KaTeX engines come from: the default loaders find none yet, and one loader's answer is shared by every block that asks.
import { useEffect, useState } from 'react';
import type { EngineLoader, KatexEngine, MermaidEngine } from './contract';

// Both engines need a document to draw into (a browser DOM), which a native iPhone screen does not have; the app has no web view yet.
// When a web-view-backed engine exists it is returned from these two functions, and nothing else changes: until then a diagram and a
// formula stay as their source. Nothing is imported or started from here, so the engine's code is not loaded until a block asks.
/** The mermaid engine of this app, or null when it has none. */
export const loadMermaidEngine: EngineLoader<MermaidEngine> = () => Promise.resolve(null);
/** The KaTeX engine of this app, or null when it has none. */
export const loadKatexEngine: EngineLoader<KatexEngine> = () => Promise.resolve(null);

const asked = new WeakMap<EngineLoader<unknown>, Promise<unknown>>();

/** One loader's engine, asked for once however many blocks want it; a loader that threw is asked again by the next block that mounts. */
export function engineOf<Engine>(load: EngineLoader<Engine>): Promise<Engine | null> {
  let answer = asked.get(load) as Promise<Engine | null> | undefined;
  if (!answer) {
    // a loader that throws before it returns a promise is a rejection like any other
    answer = new Promise<Engine | null>((resolve) => resolve(load()));
    asked.set(load, answer);
    answer.catch(() => asked.delete(load));
  }
  return answer;
}

export type EngineState<Engine> = { state: 'loading' } | { state: 'none' } | { state: 'failed' } | { state: 'ready'; engine: Engine };

const LOADING = { state: 'loading' } as const;

/** The engine a block waits for: asked for when the block mounts, `loading` until it answers, `none` when the app has no engine, `failed` when the loader threw. */
export function useEngine<Engine>(load: EngineLoader<Engine>): EngineState<Engine> {
  const [got, setGot] = useState<{ load: EngineLoader<Engine>; result: EngineState<Engine> } | null>(null);
  useEffect(() => {
    let live = true;
    engineOf(load).then(
      (engine) => live && setGot({ load, result: engine ? { state: 'ready', engine } : { state: 'none' } }),
      () => live && setGot({ load, result: { state: 'failed' } }),
    );
    return () => {
      live = false;
    };
  }, [load]);
  return got?.load === load ? got.result : LOADING;
}
