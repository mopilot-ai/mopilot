// A value held outside React's state: only the parts that read it are drawn again when it changes, not the page that holds them.
export type SmallStore<T> = { get: () => T; set: (next: T) => void; subscribe: (listener: () => void) => () => void };

export function smallStore<T>(first: T): SmallStore<T> {
  let value = first;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(next) {
      value = next;
      listeners.forEach((listener) => listener());
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
