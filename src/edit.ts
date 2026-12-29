// A change of the document: a stretch of it is replaced by other lines. Everything that is typed, pasted, deleted or
// undone is such a change, and what takes it back is one more.
// spec: brief/client-app.md#вкладка-файла-и-редактор (main repository)
import { byChar, byWord, toLineEnd } from './move.js';
import { linesOf, ordered, type Pos, type Selection } from './text.js';

/** `text` — the lines that come instead, at least one; the first goes on the line of `from`, the last — before what followed `to` */
export type Change = { from: Pos; to: Pos; text: readonly string[] };

export function apply(lines: readonly string[], c: Change): string[] {
  const head = (lines[c.from.line] ?? '').slice(0, c.from.ch);
  const tail = (lines[c.to.line] ?? '').slice(c.to.ch);
  const middle = c.text.length === 1 ? [head + c.text[0]! + tail] : [head + c.text[0]!, ...c.text.slice(1, -1), c.text.at(-1)! + tail];
  return lines.slice(0, c.from.line).concat(middle, lines.slice(c.to.line + 1));
}

/** Where the inserted ends. */
export const endOf = (c: Change): Pos => ({ line: c.from.line + c.text.length - 1, ch: (c.text.length === 1 ? c.from.ch : 0) + c.text.at(-1)!.length });

/** What takes the change back; asked before it is made. */
export function inverse(lines: readonly string[], c: Change): Change {
  const was = c.from.line === c.to.line ? [(lines[c.from.line] ?? '').slice(c.from.ch, c.to.ch)]
    : [(lines[c.from.line] ?? '').slice(c.from.ch), ...lines.slice(c.from.line + 1, c.to.line), (lines[c.to.line] ?? '').slice(0, c.to.ch)];
  return { from: c.from, to: endOf(c), text: was };
}

export function replaced(s: Selection, text: string): Change {
  const [from, to] = ordered(s);
  return { from, to, text: linesOf(text) };
}

/** What a key of deletion takes when nothing is selected; null — there is nothing. */
export function deletion(lines: readonly string[], p: Pos, unit: 'char' | 'word' | 'line', dir: 1 | -1): Change | null {
  const other = unit === 'char' ? byChar(lines, p, dir) : unit === 'word' ? byWord(lines, p, dir) : dir === 1 ? toLineEnd(lines, p) : { line: p.line, ch: 0 };
  // at the edge of a line the whole of it is gone already: its break goes
  const at = other.line === p.line && other.ch === p.ch ? byChar(lines, p, dir) : other;
  if (at.line === p.line && at.ch === p.ch) {
    return null;
  }
  return dir === 1 ? { from: p, to: at, text: [''] } : { from: at, to: p, text: [''] };
}

/** By what the lines of the document are indented: a tab, or as many spaces as the first indented lines agree on. */
export function indentOf(lines: readonly string[]): string {
  let least = 0;
  for (const line of lines.slice(0, 2000)) {
    const own = /^(?:\t| +)(?=[^\s*])/.exec(line)?.[0];
    if (own === '\t') {
      return '\t';
    }
    if (own !== undefined && own.length > 1) {
      least = least === 0 ? own.length : Math.min(least, own.length);
    }
  }
  return ' '.repeat(least === 0 ? 4 : Math.min(8, least));
}

/** The lines of the selection moved by one indent; the change covers them whole. null — nothing to take away. */
export function shifted(lines: readonly string[], s: Selection, unit: string, dir: 1 | -1): { change: Change; selection: Selection } | null {
  const [a, b] = ordered(s);
  // a selection that ends before the first character of a line does not hold that line
  const last = b.line > a.line && b.ch === 0 ? b.line - 1 : b.line;
  const by: number[] = [];
  const text = lines.slice(a.line, last + 1).map((line) => {
    const cut = dir === 1 ? 0 : line.startsWith('\t') ? 1 : Math.min(unit === '\t' ? 4 : unit.length, line.search(/[^ ]|$/));
    const now = dir === 1 ? (line === '' ? '' : unit + line) : line.slice(cut);
    by.push(now.length - line.length);
    return now;
  });
  if (by.every(n => n === 0)) {
    return null;
  }
  const move = (p: Pos): Pos => ({ line: p.line, ch: p.ch === 0 && dir === 1 ? 0 : Math.max(0, p.ch + (by[p.line - a.line] ?? 0)) });
  return { change: { from: { line: a.line, ch: 0 }, to: toLineEnd(lines, { line: last, ch: 0 }), text }, selection: { anchor: move(s.anchor), head: move(s.head) } };
}
