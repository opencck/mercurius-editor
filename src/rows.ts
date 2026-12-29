// What is drawn, row by row: the lines of the document, lines put in between them (text that was removed), empty space
// that keeps two documents level, and folds that stand for lines not shown.
// ref: clients/ui/packages/editor/references/codemirror-merge/src/unified.ts@3bc2693 — удалённый текст — вставка перед строкой, а не часть документа
import type { Piece } from './text.js';

export type InsertedLine = { text: string; pieces?: readonly Piece[]; no?: number };
/** before the line: line numbers begin with 0, the number of lines means after the last */
export type Block = { before: number; key: string; lines: readonly InsertedLine[] } | { before: number; key: string; space: number };
/** lines from..to-1 are not shown */
export type Fold = { from: number; to: number };

export type Row =
  | { kind: 'line'; key: string; line: number }
  | { kind: 'inserted'; key: string; block: string; at: InsertedLine }
  | { kind: 'space'; key: string; rows: number }
  | { kind: 'fold'; key: string; fold: Fold };

export type Rows = { rows: Row[]; /** the row of a line; of a folded line — the row of its fold */ of: Int32Array };

export function rowsOf(count: number, blocks: readonly Block[] = [], folds: readonly Fold[] = []): Rows {
  const rows: Row[] = [];
  const of = new Int32Array(count);
  const put = [...blocks].sort((a, b) => a.before - b.before);
  const hidden = [...folds].sort((a, b) => a.from - b.from);
  let b = 0;
  let f = 0;
  const insert = (before: number): void => {
    for (; b < put.length && put[b]!.before <= before; b++) {
      const block = put[b]!;
      if ('space' in block) {
        if (block.space > 0) {
          rows.push({ kind: 'space', key: 's' + block.key, rows: block.space });
        }
      } else {
        block.lines.forEach((at, i) => rows.push({ kind: 'inserted', key: 'i' + block.key + ':' + i, block: block.key, at }));
      }
    }
  };
  for (let line = 0; line < count; line++) {
    while (f < hidden.length && hidden[f]!.to <= line) {
      f++;
    }
    const fold = hidden[f];
    if (fold !== undefined && fold.from <= line) {
      insert(line);
      const to = Math.min(fold.to, count);
      of.fill(rows.length, line, to);
      rows.push({ kind: 'fold', key: 'f' + fold.from, fold: { from: line, to } });
      line = to - 1;
      continue;
    }
    insert(line);
    of[line] = rows.length;
    rows.push({ kind: 'line', key: 'l' + line, line });
  }
  insert(Infinity);
  return { rows, of };
}
