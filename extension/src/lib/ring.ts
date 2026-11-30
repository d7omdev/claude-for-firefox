export interface Ring<T> {
  push(item: T): void;
  items(): readonly T[];
  dropped(): number;
  clear(): void;
}

export function createRing<T>(cap: number): Ring<T> {
  let list: T[] = [];
  let dropped = 0;
  return {
    push(item) {
      list.push(item);
      if (list.length > cap) { list.shift(); dropped++; }
    },
    items: () => list,
    dropped: () => dropped,
    clear() { list = []; dropped = 0; },
  };
}
