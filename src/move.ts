// Where the caret goes: by a character, a word, a line. A pair of units that makes one character is not split.
import { kindOf, type Pos } from './text.js';

const isLow = (c: string | undefined): boolean => c !== undefined && c >= '\udc00' && c <= '\udfff';

export function byChar(lines: readonly string[], p: Pos, dir: 1 | -1): Pos {
  const text = lines[p.line] ?? '';
  let ch = p.ch + dir;
  if (ch < 0) {
    return p.line === 0 ? { line: 0, ch: 0 } : { line: p.line - 1, ch: lines[p.line - 1]!.length };
  }
  if (ch > text.length) {
    return p.line >= lines.length - 1 ? p : { line: p.line + 1, ch: 0 };
  }
  if (isLow(text[ch])) {
    ch += dir;
  }
  return { line: p.line, ch };
}

/** Over spaces, then over one run of letters or signs. */
export function byWord(lines: readonly string[], p: Pos, dir: 1 | -1): Pos {
  const text = lines[p.line] ?? '';
  if (dir === 1 ? p.ch >= text.length : p.ch === 0) {
    return byChar(lines, p, dir);
  }
  const next = (at: number): string | undefined => text[dir === 1 ? at : at - 1];
  let ch = p.ch;
  while (next(ch) !== undefined && kindOf(next(ch)!) === 0) {
    ch += dir;
  }
  if (next(ch) !== undefined) {
    const kind = kindOf(next(ch)!);
    while (next(ch) !== undefined && kindOf(next(ch)!) === kind) {
      ch += dir;
    }
  }
  return { line: p.line, ch };
}

/** The first press goes to the first character that is not a space, the next — to the beginning. */
export function toLineStart(lines: readonly string[], p: Pos): Pos {
  const indent = (lines[p.line] ?? '').search(/\S/);
  return { line: p.line, ch: indent > 0 && p.ch !== indent ? indent : 0 };
}

export const toLineEnd = (lines: readonly string[], p: Pos): Pos => ({ line: p.line, ch: (lines[p.line] ?? '').length });

export function byLines(lines: readonly string[], p: Pos, by: number, goal: number): Pos {
  const line = p.line + by;
  if (line < 0) {
    return { line: 0, ch: 0 };
  }
  if (line >= lines.length) {
    return toLineEnd(lines, { line: lines.length - 1, ch: 0 });
  }
  const text = lines[line]!;
  let ch = Math.min(goal, text.length);
  if (isLow(text[ch])) {
    ch--;
  }
  return { line, ch };
}
