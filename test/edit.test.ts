import { describe, expect, it } from 'vitest';
import { apply, deletion, endOf, indentOf, inverse, replaced, shifted, type Change } from '../src/edit.js';
import { History, type Kind } from '../src/history.js';
import { formatOf, linesOf, type Pos, type Selection } from '../src/text.js';

const at = (line: number, ch: number): Pos => ({ line, ch });
const caret = (line: number, ch: number): Selection => ({ anchor: at(line, ch), head: at(line, ch) });
const sel = (a: Pos, b: Pos): Selection => ({ anchor: a, head: b });

describe('a change', () => {
  const lines = ['one', 'two', 'three'];
  it.each<[Change, string[], Pos]>([
    [{ from: at(0, 1), to: at(0, 1), text: ['X'] }, ['oXne', 'two', 'three'], at(0, 2)],
    [{ from: at(0, 1), to: at(2, 2), text: [''] }, ['oree'], at(0, 1)],
    [{ from: at(1, 1), to: at(1, 2), text: ['a', 'b', 'c'] }, ['one', 'ta', 'b', 'co', 'three'], at(3, 1)],
    [{ from: at(2, 5), to: at(2, 5), text: ['', ''] }, ['one', 'two', 'three', ''], at(3, 0)],
  ])('is made and taken back: %j', (c, out, end) => {
    const back = inverse(lines, c);
    expect(apply(lines, c)).toEqual(out);
    expect(endOf(c)).toEqual(end);
    expect(apply(apply(lines, c), back)).toEqual(lines);
  });

  it('comes from a pasted text with any breaks', () => {
    expect(replaced(sel(at(1, 2), at(0, 1)), 'a\r\nb')).toEqual({ from: at(0, 1), to: at(1, 2), text: ['a', 'b'] });
  });

  it('deletes a character, a word, a rest of the line and the break at its edge', () => {
    const l = ['ab  cd', '😀x'];
    expect(deletion(l, at(0, 0), 'char', -1)).toBeNull();
    expect(deletion(l, at(1, 2), 'char', -1)).toEqual({ from: at(1, 0), to: at(1, 2), text: [''] });
    expect(deletion(l, at(1, 0), 'char', -1)).toEqual({ from: at(0, 6), to: at(1, 0), text: [''] });
    expect(deletion(l, at(0, 6), 'word', -1)).toEqual({ from: at(0, 4), to: at(0, 6), text: [''] });
    expect(deletion(l, at(0, 2), 'line', 1)).toEqual({ from: at(0, 2), to: at(0, 6), text: [''] });
    expect(deletion(l, at(0, 6), 'line', 1)).toEqual({ from: at(0, 6), to: at(1, 0), text: [''] });
    expect(deletion(l, at(1, 3), 'char', 1)).toBeNull();
  });
});

describe('the indent', () => {
  it('is the one of the document', () => {
    expect(indentOf(['a', '\tb'])).toBe('\t');
    expect(indentOf(['a', '    b', '  c', ' * d'])).toBe('  ');
    expect(indentOf(['a'])).toBe('    ');
  });

  it('moves the lines of a selection, and the selection with them', () => {
    const lines = ['a', '', '  b', 'c'];
    const right = shifted(lines, sel(at(0, 1), at(3, 0)), '  ', 1)!;
    expect(apply(lines, right.change)).toEqual(['  a', '', '    b', 'c']);
    expect(right.selection).toEqual(sel(at(0, 3), at(3, 0)));
    const left = shifted(lines, caret(2, 1), '    ', -1)!;
    expect(apply(lines, left.change)).toEqual(['a', '', 'b', 'c']);
    expect(left.selection).toEqual(caret(2, 0));
    expect(shifted(lines, caret(0, 0), '  ', -1)).toBeNull();
  });
});

describe('the history', () => {
  function editor(start: string[]) {
    const h = new History();
    let lines: readonly string[] = start;
    let s = caret(0, 0);
    return {
      h, get text() { return lines.join('\n'); }, get at() { return s.head; },
      put(change: Change, now: number, kind: Kind = 'type'): void {
        const back = inverse(lines, change);
        lines = apply(lines, change);
        const after = sel(endOf(change), endOf(change));
        h.add({ change, back }, s, after, kind, now);
        s = after;
      },
      go(dir: 'undo' | 'redo'): boolean {
        const got = h[dir](lines);
        [lines, s] = got === null ? [lines, s] : [got.lines, got.selection];
        return got !== null;
      },
    };
  }

  it('takes a run of typing back as one step, and does it again', () => {
    const e = editor(['']);
    e.put(replaced(caret(0, 0), 'a'), 0);
    e.put(replaced(caret(0, 1), 'b'), 100);
    e.put(replaced(caret(0, 2), 'c'), 900);
    e.put(replaced(caret(0, 0), 'd'), 950);
    e.go('undo');
    expect(e.text).toBe('abc');
    e.go('undo');
    e.go('undo');
    expect([e.text, e.at, e.go('undo')]).toEqual(['', at(0, 0), false]);
    e.go('redo');
    expect([e.text, e.at]).toEqual(['ab', at(0, 2)]);
    e.put(replaced(caret(0, 2), '!'), 2000);
    expect(e.h.canRedo).toBe(false);
  });

  it('holds so much and no more', () => {
    const e = editor(['']);
    for (let i = 0; i < 1500; i++) {
      e.put(replaced(caret(0, 0), 'x'), i * 1000, 'other');
    }
    let steps = 0;
    while (e.go('undo')) {
      steps++;
    }
    expect(steps).toBe(1000);
    const big = editor(['']);
    for (let i = 0; i < 5; i++) {
      big.put(replaced(caret(0, 0), 'x'.repeat(3_000_000)), i, 'other');
    }
    expect([big.go('undo'), big.go('undo'), big.go('undo')]).toEqual([true, true, false]);
  });
});

describe('the format of a text', () => {
  it('names the breaks and the mark of the byte order; mixed breaks have none', () => {
    expect(formatOf('a\r\nb\r\n')).toEqual({ eol: '\r\n', bom: false });
    expect(formatOf('\ufeffa\nb')).toEqual({ eol: '\n', bom: true });
    expect(formatOf('a')).toEqual({ eol: '\n', bom: false });
    expect(formatOf('a\r\nb\n')).toEqual({ eol: null, bom: false });
    expect(formatOf('a\rb')).toEqual({ eol: '\r', bom: false });
    const text = '\ufeffa\r\n\r\nb';
    expect('\ufeff' + linesOf(text).join('\r\n')).toBe(text);
  });
});
