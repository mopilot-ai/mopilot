// What voice chat says when it can't go on: realtime errors in plain words, and the wait for a call's answer.

/** How long a started call may wait for its answer (thread/realtime/sdp) before voice says it didn't connect. */
export const VOICE_CONNECT_MS = 20_000;
export const VOICE_NO_ANSWER = "Voice didn't connect. Try again.";

/** The words of a realtime error: a JSON error's message, else the first line, without Electron's IPC wrapper. */
export function cleanError(m: string) {
  const plain = m.replace(/^Error invoking remote method '[^']+': (?:\w*Error: )?/, '');
  try {
    const j = JSON.parse(plain);
    return j?.error?.message ?? plain;
  } catch {
    return plain.split('\n')[0];
  }
}
