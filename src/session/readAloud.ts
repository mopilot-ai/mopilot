// Read aloud: the one reply the system's voice is reading in the whole app, piece by piece, with its paragraph marked. Nothing is sent anywhere.
// It ends by Stop, its last word, its chat closing, being archived or deleted, its window closing, a microphone opening, or another reading starting.
// While a microphone is open (dictation, a voice chat), in this window or another, nothing starts.
import { create } from 'zustand';
import { toast, useStore } from '../store/core';
import { spokenBlocks, spokenLang, spokenPieces, type Spoken } from '../lib/readAloudText';

export const READ_ALOUD_RATES = [0.75, 1, 1.25, 1.5, 1.75, 2];
const CODE_PAUSE_MS = 500;
const CHANNEL = 'mopilot:read-aloud';

type Reading = { threadId: string; itemId: string; paused: boolean };
export const useReadAloud = create<{ reading: Reading | null }>(() => ({ reading: null }));

let pieces: Spoken[] = [];
let at = 0;
let run = 0;
let wait: ReturnType<typeof setTimeout> | undefined;
let release: (() => void) | null = null;

const replyOf = (itemId: string) =>
  [...document.querySelectorAll('[data-selection-source]')].find((el) => el.getAttribute('data-selection-source') === itemId) ?? null;

function mark(block: number | null) {
  for (const el of document.querySelectorAll('[data-reading]')) el.removeAttribute('data-reading');
  const reading = useReadAloud.getState().reading;
  if (block === null || !reading) return;
  // a row scrolled far away is not drawn: it is read on, and marked again when it is back
  const reply = replyOf(reading.itemId);
  if (reply) spokenBlocks(reply)[block]?.setAttribute('data-reading', '');
}

function hush() {
  run++;
  clearTimeout(wait);
  window.speechSynthesis.cancel();
}

function speak(index: number) {
  hush();
  at = index;
  const piece = pieces[index];
  if (!piece) return stopReading();
  const mine = run;
  const next = () => {
    if (mine === run) speak(index + 1);
  };
  mark(piece.block);
  if ('pause' in piece) {
    wait = setTimeout(next, CODE_PAUSE_MS);
    return;
  }
  const { readAloudRate, readAloudVoice } = useStore.getState().prefs;
  const said = new SpeechSynthesisUtterance(piece.text);
  said.rate = readAloudRate;
  const voice = window.speechSynthesis.getVoices().find((v) => v.voiceURI === readAloudVoice);
  const lang = voice?.lang ?? spokenLang(piece.text);
  if (voice) said.voice = voice;
  if (lang) said.lang = lang;
  said.onend = next;
  said.onerror = () => {
    if (mine === run) stopReading();
  };
  window.speechSynthesis.speak(said);
}

/** What has to be watched while something is read, and what undoes it. */
function watch(threadId: string): () => void {
  const listed = !!useStore.getState().threads[threadId];
  const unsubscribe = useStore.subscribe((s) => {
    if (listed && !s.threads[threadId]) stopReading();
  });
  const channel = new BroadcastChannel(CHANNEL);
  // another window began to read: this one gives way
  channel.postMessage('start');
  channel.onmessage = () => stopReading();
  window.addEventListener('pagehide', stopReading);
  return () => {
    unsubscribe();
    channel.close();
    window.removeEventListener('pagehide', stopReading);
  };
}

const microphones = new Set<BroadcastChannel>();

/** A microphone opens, and would hear the voice: every window stops reading, and none starts until the holder lets go. */
export function holdReading(): () => void {
  stopReading();
  const channel = new BroadcastChannel(CHANNEL);
  // a window that begins to read is told to give way
  channel.onmessage = (e) => {
    if (e.data === 'start') channel.postMessage('quiet');
  };
  channel.postMessage('quiet');
  microphones.add(channel);
  return () => {
    microphones.delete(channel);
    channel.close();
  };
}

export function startReading(threadId: string, itemId: string) {
  stopReading();
  if (microphones.size) return toast('Read aloud waits until the microphone is off');
  const reply = replyOf(itemId);
  if (!reply) return;
  pieces = spokenPieces(reply);
  if (!pieces.length) return;
  useReadAloud.setState({ reading: { threadId, itemId, paused: false } });
  release = watch(threadId);
  speak(0);
}

/** Pause drops the sentence under way and Continue says it again: the engine's own pause is cut off after a while. */
export function toggleReadingPause() {
  const { reading } = useReadAloud.getState();
  if (!reading) return;
  useReadAloud.setState({ reading: { ...reading, paused: !reading.paused } });
  if (reading.paused) speak(at);
  else hush();
}

/** A new speed or voice takes the sentence under way from its start. */
export function restartSentence() {
  const { reading } = useReadAloud.getState();
  if (reading && !reading.paused) speak(at);
}

export function stopReading() {
  if (!useReadAloud.getState().reading) return;
  hush();
  release?.();
  release = null;
  useReadAloud.setState({ reading: null });
  mark(null);
}

/** The chat is no longer on screen. */
export function stopReadingChat(threadId: string) {
  if (useReadAloud.getState().reading?.threadId === threadId) stopReading();
}
