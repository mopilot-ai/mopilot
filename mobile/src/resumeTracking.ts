// Counts the phone's automatic connects in flight, so `resuming` ends when the last one ends and an older one finishing never clears a newer one's flag.
export function trackResuming<A extends unknown[]>(setResuming: (resuming: boolean) => void, resume: (...args: A) => Promise<void>) {
  let inFlight = 0;
  return (...args: A) => {
    inFlight++;
    setResuming(true);
    return resume(...args).finally(() => {
      if (--inFlight === 0) setResuming(false);
    });
  };
}
