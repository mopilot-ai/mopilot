"use strict";

import { useMemo, useSyncExternalStore } from 'react';
import { isDev } from "./utils/isDev.js";

/**
 * Markdown arriving in pieces (an LLM answer), shown by passing it to
 * `EnrichedMarkdownText` as `stream`. Appending re-renders nothing: only the
 * views showing the stream update, about every other frame. Create it outside React
 * (for example next to the message in your store), so it outlives the views.
 */

/** The stream as of the last frame. */

// The stream half of the parser module's `Spec`, declared here rather than picked from it: this
// file ships in the web build, whose types must not reach `react-native` (`Spec` extends
// `TurboModule`). The native module satisfies it structurally.

// Set by the native package entry (index.tsx): importing the module here would pull react-native
// into the web build, which imports this file too.
let nativeStreams = null;
export function setNativeMarkdownStreams(module) {
  nativeStreams = module ?? null;
}

// About every other 60 Hz frame (under two, so a late frame callback still lets the next pass):
// each publish is a React render and a commit. A long text, whose updates cost the most, slows to
// about 16 a second.
const PUBLISH_INTERVAL_MS = 25;
const LONG_PUBLISH_INTERVAL_MS = 60;
const SHORT_TEXT_BYTES = 4 * 1024;
const LONG_TEXT_BYTES = 16 * 1024;
const publishInterval = length => PUBLISH_INTERVAL_MS + (LONG_PUBLISH_INTERVAL_MS - PUBLISH_INTERVAL_MS) * Math.min(Math.max((length - SHORT_TEXT_BYTES) / (LONG_TEXT_BYTES - SHORT_TEXT_BYTES), 0), 1);
const now = typeof performance === 'object' && typeof performance.now === 'function' ? () => performance.now() : () => Date.now();
const scheduleFrame = typeof requestAnimationFrame === 'function' ? callback => requestAnimationFrame(callback) : callback => setTimeout(callback, 16);
// Frees a stream's native text once JS drops the stream without dispose().
const finalizer = typeof FinalizationRegistry === 'function' ? new FinalizationRegistry(native => {
  if (native.id !== 0) {
    native.module?.disposeStream(native.id);
  }
}) : null;
class Stream {
  // Apart from the stream so the finalizer can hold it.
  native = {
    id: 0,
    module: null
  };
  length = 0;
  text = '';
  // A chunk ending halfway through a surrogate pair: UTF-8 has no half characters.
  highSurrogate = '';
  ended = false;
  disposed = false;
  framePending = false;
  publishedAt = -Infinity;
  resetPending = false;
  // Native streams a reset replaced, freed once the new one is published.
  retired = [];
  listeners = new Set();
  constructor(text) {
    this.start(text);
    this.snapshot = this.takeSnapshot();
    finalizer?.register(this, this.native);
  }
  append(chunk) {
    if (this.ended || this.disposed) {
      if (isDev) {
        console.warn(`[react-native-enriched-markdown] MarkdownStream.append() after ${this.disposed ? 'dispose()' : 'end()'} is ignored.`);
      }
      return;
    }
    this.write(this.holdBack(chunk));
  }
  getText() {
    if (this.disposed) return '';
    const {
      id,
      module
    } = this.native;
    const text = id !== 0 && module != null ? module.readStream(id) : this.text;
    return text + this.highSurrogate;
  }
  end() {
    if (this.ended || this.disposed) return;
    this.write(this.highSurrogate);
    this.highSurrogate = '';
    this.ended = true;
    this.publishOnNextFrame();
  }
  reset(text = '') {
    // A stream only grows, so a reset starts a new one.
    if (this.native.id !== 0) this.retired.push({
      ...this.native
    });
    this.native.id = 0;
    this.highSurrogate = '';
    this.disposed = false;
    this.ended = false;
    this.start(text);
    this.resetPending = true;
    this.publishOnNextFrame();
  }
  dispose() {
    // A disposed stream has ended: a view still showing it renders it in full.
    this.end();
    this.disposed = true;
    // Views showing the stream keep its text until they unmount.
    if (this.listeners.size === 0) this.release();
  }
  subscribe(listener) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
      if (!this.disposed) return;
      // After the commit's other effects: a view taking over the stream in it subscribes first.
      queueMicrotask(() => {
        if (this.disposed && this.listeners.size === 0) this.release();
      });
    };
  }
  getSnapshot() {
    return this.snapshot;
  }
  write(text) {
    if (text === '') return;
    const {
      id,
      module
    } = this.native;
    if (id !== 0 && module != null) {
      this.length = module.appendToStream(id, text);
    } else {
      this.text += text;
    }
    this.publishOnNextFrame();
  }

  // Writes the text as a chunk: append also gives its length in bytes.
  start(text) {
    const module = nativeStreams;
    const complete = this.holdBack(text);
    this.native.module = module;
    if (module != null) {
      this.native.id = module.createStream('');
      this.length = complete === '' ? 0 : module.appendToStream(this.native.id, complete);
    } else {
      this.text = complete;
    }
  }

  // Keeps a trailing half surrogate pair for the next chunk.
  holdBack(chunk) {
    const text = this.highSurrogate + chunk;
    const last = text.charCodeAt(text.length - 1);
    this.highSurrogate = last >= 0xd800 && last <= 0xdbff ? text.slice(-1) : '';
    return this.highSurrogate === '' ? text : text.slice(0, -1);
  }

  // Only once no view shows the stream, so the snapshot can change at once.
  release() {
    if (this.native.id !== 0) {
      this.native.module?.disposeStream(this.native.id);
      this.native.id = 0;
    }
    this.length = 0;
    this.text = '';
    this.snapshot = this.takeSnapshot();
  }
  takeSnapshot() {
    return {
      streamId: this.native.id,
      length: this.length,
      text: this.text,
      ended: this.ended
    };
  }
  publishOnNextFrame() {
    if (this.framePending) return;
    this.framePending = true;
    scheduleFrame(() => this.publish());
  }
  publish() {
    // The end and a reset show at once.
    if (!this.ended && !this.resetPending && now() - this.publishedAt < publishInterval(this.length || this.text.length)) {
      scheduleFrame(() => this.publish());
      return;
    }
    this.publishedAt = now();
    this.resetPending = false;
    this.framePending = false;
    this.snapshot = this.takeSnapshot();
    this.retired.forEach(stream => stream.module?.disposeStream(stream.id));
    this.retired = [];
    this.listeners.forEach(listener => listener());
  }
}
export function createMarkdownStream(text = '') {
  return new Stream(text);
}
const NO_SUBSCRIPTION = () => () => {};
const NO_SNAPSHOT = () => null;

/** Whether `stream` has ended (null without one): re-renders when that changes, not on each frame. */
export function useMarkdownStreamEnded(stream) {
  const store = useMemo(() => {
    if (!(stream instanceof Stream)) {
      return {
        subscribe: NO_SUBSCRIPTION,
        getSnapshot: NO_SNAPSHOT
      };
    }
    return {
      subscribe: listener => stream.subscribe(listener),
      getSnapshot: () => stream.getSnapshot().ended
    };
  }, [stream]);
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}

/**
 * The stream as of the last frame, re-rendering on each new frame; null without a stream.
 * Every view reads it here, so this warns of an invalid one.
 */
export function useMarkdownStreamSnapshot(stream) {
  const store = useMemo(() => {
    if (!(stream instanceof Stream)) {
      if (isDev && stream != null) {
        console.warn('[react-native-enriched-markdown] `stream` takes a stream from createMarkdownStream(); this one is ignored.');
      }
      return {
        subscribe: NO_SUBSCRIPTION,
        getSnapshot: NO_SNAPSHOT
      };
    }
    return {
      subscribe: listener => stream.subscribe(listener),
      getSnapshot: () => stream.getSnapshot()
    };
  }, [stream]);
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}
//# sourceMappingURL=markdownStream.js.map