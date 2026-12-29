// The heights of the rows and where each of them begins. A Fenwick tree: the top of a row and the row at a height take
// log n steps, and so does the news that a row turned out higher than it was thought to be.
// ref: clients/ui/packages/editor/references/codemirror-view/src/heightmap.ts@fbff59b:L12-L35 — высота строки сначала оценивается, затем заменяется измеренной; отступление: дерево Фенвика вместо сбалансированного дерева документа

export class Heights {
  private size = 0;
  private own = new Float64Array(0);
  private tree = new Float64Array(1);
  private top2 = 0;

  get count(): number {
    return this.size;
  }

  reset(count: number, heightOf: (row: number) => number): void {
    this.size = count;
    this.own = new Float64Array(count);
    this.tree = new Float64Array(count + 1);
    for (let i = 0; i < count; i++) {
      this.own[i] = heightOf(i);
      this.tree[i + 1] = this.own[i]!;
    }
    for (let i = 1; i <= count; i++) {
      const up = i + (i & -i);
      if (up <= count) {
        this.tree[up]! += this.tree[i]!;
      }
    }
    this.top2 = count === 0 ? 0 : 2 ** Math.floor(Math.log2(count));
  }

  heightOf(row: number): number {
    return this.own[row] ?? 0;
  }

  /** false — it was so already */
  set(row: number, height: number): boolean {
    const by = height - (this.own[row] ?? height);
    if (Math.abs(by) < 0.01) {
      return false;
    }
    this.own[row] = height;
    for (let i = row + 1; i <= this.size; i += i & -i) {
      this.tree[i]! += by;
    }
    return true;
  }

  /** where the row begins; of the row after the last — where the last ends */
  topOf(row: number): number {
    let sum = 0;
    for (let i = Math.min(Math.max(0, row), this.size); i > 0; i -= i & -i) {
      sum += this.tree[i]!;
    }
    return sum;
  }

  get total(): number {
    return this.topOf(this.size);
  }

  /** the row at the height; above the first — the first, below the last — the last */
  at(y: number): number {
    let row = 0;
    let left = y;
    for (let step = this.top2; step > 0; step >>= 1) {
      const next = row + step;
      if (next <= this.size && this.tree[next]! <= left) {
        row = next;
        left -= this.tree[next]!;
      }
    }
    return Math.max(0, Math.min(row, this.size - 1));
  }
}
