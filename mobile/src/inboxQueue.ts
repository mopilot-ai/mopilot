// A first-in first-out queue with a moving head, so taking the oldest frame never shifts the rest of a five-thousand-frame backlog.
export function createInboxQueue<T>() {
  let items: T[] = [];
  let head = 0;
  return {
    get length() {
      return items.length - head;
    },
    push(item: T) {
      items.push(item);
    },
    /** The oldest item; undefined when empty. The slots already taken are released once they are at least half of the array. */
    shift(): T | undefined {
      if (head >= items.length) return undefined;
      const item = items[head];
      items[head++] = undefined as T;
      if (head === items.length) {
        items = [];
        head = 0;
      } else if (head >= 1024 && head * 2 >= items.length) {
        items = items.slice(head);
        head = 0;
      }
      return item;
    },
    clear() {
      items = [];
      head = 0;
    },
  };
}
