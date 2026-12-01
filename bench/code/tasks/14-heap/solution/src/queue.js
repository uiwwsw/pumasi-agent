// Smallest number comes out first.
export class PriorityQueue {
  #heap = [];

  get size() {
    return this.#heap.length;
  }

  push(value) {
    const h = this.#heap;
    h.push(value);
    let i = h.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (h[parent] <= h[i]) break;
      [h[parent], h[i]] = [h[i], h[parent]];
      i = parent;
    }
  }

  pop() {
    const h = this.#heap;
    if (!h.length) return undefined;
    const top = h[0];
    const last = h.pop();
    if (h.length) {
      h[0] = last;
      let i = 0;
      for (;;) {
        const left = 2 * i + 1;
        const right = left + 1;
        if (left >= h.length) break;
        const child = right < h.length && h[right] < h[left] ? right : left;
        if (h[i] <= h[child]) break;
        [h[i], h[child]] = [h[child], h[i]];
        i = child;
      }
    }
    return top;
  }
}
