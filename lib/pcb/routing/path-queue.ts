export class PCBPathQueue<T extends { length: number }> {
  private readonly entries: T[] = [];

  constructor(private readonly tieBreak?: (a: T, b: T) => number) {}

  private before(a: T, b: T) {
    return a.length === b.length ? (this.tieBreak?.(a, b) ?? 0) < 0 : a.length < b.length;
  }

  add(value: T) {
    let i = this.entries.push(value) - 1;
    while (i > 0) {
      const parent = Math.floor((i - 1) / 2);
      if (!this.before(value, this.entries[parent])) break;
      this.entries[i] = this.entries[parent];
      i = parent;
    }
    this.entries[i] = value;
  }

  take(): T | undefined {
    const first = this.entries[0];
    const last = this.entries.pop();
    if (!last || !this.entries.length) return first;
    let i = 0;
    while (2 * i + 1 < this.entries.length) {
      let child = 2 * i + 1;
      if (this.entries[child + 1] && this.before(this.entries[child + 1], this.entries[child]))
        child++;
      if (!this.before(this.entries[child], last)) break;
      this.entries[i] = this.entries[child];
      i = child;
    }
    this.entries[i] = last;
    return first;
  }
}
