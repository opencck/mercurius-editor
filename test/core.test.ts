import { describe, expect, it } from 'vitest';
import { Heights } from '../src/heights.js';
import { byChar, byLines, byWord, toLineStart } from '../src/move.js';
import { rowsOf } from '../src/rows.js';
import { find, nextMatch } from '../src/search.js';
import { clamp, drawnOf, linesOf, MAX_SHOWN, textOf, wordAt } from '../src/text.js';

describe('text', () => {
  it('splits by every line break and drops the byte order mark', () => {
    expect(linesOf('\ufeffa\r\nb\nc\rd\n')).toEqual(['a', 'b', 'c', 'd', '']);
  });

  it('takes the text between positions', () => {
    const l = ['hello', 'big', 'world'];
    expect(textOf(l, { line: 0, ch: 1 }, { line: 0, ch: 3 })).toBe('el');
    expect(textOf(l, { line: 0, ch: 3 }, { line: 2, ch: 2 })).toBe('lo\nbig\nwo');
  });

  it('keeps a position inside the document', () => {
    expect(clamp(['ab', 'c'], { line: 9, ch: 9 })).toEqual({ line: 1, ch: 1 });
    expect(clamp(['ab', 'c'], { line: -1, ch: 5 })).toEqual({ line: 0, ch: 0 });
    expect(clamp([], { line: 3, ch: 1 })).toEqual({ line: 0, ch: 0 });
  });

  it('finds a word of any alphabet', () => {
    expect(wordAt('let имя_1 = 2', 6)).toEqual([4, 9]);
    expect(wordAt('ab', 2)).toEqual([0, 2]);
    expect(wordAt('', 0)).toEqual([0, 0]);
  });

  it('shows a hidden character as a mark of one place', () => {
    const d = drawnOf('a\u202eb', [{ text: 'a\u202eb', cls: 'm-s-name' }]);
    expect(d).toEqual([{ text: 'a', cls: 'm-s-name' }, { text: '\u2022', special: 'U+202E' }, { text: 'b', cls: 'm-s-name' }]);
    expect(d.map(p => p.text).join('')).toHaveLength(3);
  });

  it('draws no more than the bound of a line and no class that is not a name', () => {
    expect(drawnOf('x'.repeat(5000), undefined).map(p => p.text).join('')).toHaveLength(MAX_SHOWN);
    expect(drawnOf('x', [{ text: 'x', cls: 'a" onclick="' }])).toEqual([{ text: 'x' }]);
  });
});

describe('heights', () => {
  it('knows the top of a row and the row at a height', () => {
    const h = new Heights();
    h.reset(1000, () => 20);
    expect([h.total, h.topOf(10), h.at(0), h.at(199), h.at(200), h.at(1e9), h.at(-5)]).toEqual([20000, 200, 0, 9, 10, 999, 0]);
    expect(h.set(5, 60)).toBe(true);
    expect(h.set(5, 60)).toBe(false);
    expect([h.total, h.topOf(5), h.topOf(6), h.at(130), h.at(159), h.at(160)]).toEqual([20040, 100, 160, 5, 5, 6]);
  });

  it('agrees with plain addition', () => {
    const own = Array.from({ length: 257 }, (_, i) => (i * 7) % 13 + 1);
    const h = new Heights();
    h.reset(own.length, i => own[i]!);
    let top = 0;
    own.forEach((v, i) => {
      expect(h.topOf(i)).toBe(top);
      expect(h.at(top)).toBe(i);
      expect(h.at(top + v - 0.5)).toBe(i);
      top += v;
    });
  });

  it('is empty without rows', () => {
    const h = new Heights();
    h.reset(0, () => 1);
    expect([h.total, h.at(10)]).toEqual([0, 0]);
  });
});

describe('rows', () => {
  it('puts blocks before their lines and folds in the place of lines', () => {
    const r = rowsOf(5, [{ before: 5, key: 'end', space: 2 }, { before: 1, key: 'x', lines: [{ text: 'gone' }, { text: 'too' }] }], [{ from: 2, to: 4 }]);
    expect(r.rows.map(x => x.kind)).toEqual(['line', 'inserted', 'inserted', 'line', 'fold', 'line', 'space']);
    expect([...r.of]).toEqual([0, 3, 4, 4, 5]);
    expect(new Set(r.rows.map(x => x.key)).size).toBe(r.rows.length);
  });

  it('shows what is put into a document without lines', () => {
    expect(rowsOf(0, [{ before: 0, key: 'a', lines: [{ text: 'was' }] }]).rows).toHaveLength(1);
  });
});

describe('search', () => {
  it('finds words as they are written', () => {
    expect(find(['Foo foo', 'a.c abc'], 'foo')).toEqual([{ line: 0, from: 0, to: 3 }, { line: 0, from: 4, to: 7 }]);
    expect(find(['Foo foo'], 'foo', true)).toHaveLength(1);
    expect(find(['a.c abc'], 'a.c')).toHaveLength(1);
    expect(find(['aaaa'], 'aa')).toHaveLength(2);
    expect(find(['x'], '')).toEqual([]);
  });

  it('keeps offsets when a letter changes its length', () => {
    expect(find(['\u0130\u0130 cat'], 'cat')).toEqual([{ line: 0, from: 3, to: 6 }]);
  });

  it('stops at the bound', () => {
    expect(find(Array.from({ length: 100 }, () => 'aaaa'), 'a', false, 10)).toHaveLength(10);
  });

  it('goes on from a position and around', () => {
    const m = find(['a', 'b a', 'a'], 'a');
    expect([nextMatch(m, 0, 0), nextMatch(m, 1, 0), nextMatch(m, 1, 3), nextMatch(m, 2, 1), nextMatch([], 0, 0)]).toEqual([0, 1, 2, 0, -1]);
  });
});

describe('move', () => {
  const l = ['  one two', '\ud83d\ude00x', ''];
  it('goes by characters, over pairs and line ends', () => {
    expect(byChar(l, { line: 0, ch: 9 }, 1)).toEqual({ line: 1, ch: 0 });
    expect(byChar(l, { line: 1, ch: 0 }, 1)).toEqual({ line: 1, ch: 2 });
    expect(byChar(l, { line: 1, ch: 2 }, -1)).toEqual({ line: 1, ch: 0 });
    expect(byChar(l, { line: 0, ch: 0 }, -1)).toEqual({ line: 0, ch: 0 });
    expect(byChar(l, { line: 2, ch: 0 }, 1)).toEqual({ line: 2, ch: 0 });
  });

  it('goes by words', () => {
    expect(byWord(l, { line: 0, ch: 0 }, 1)).toEqual({ line: 0, ch: 5 });
    expect(byWord(l, { line: 0, ch: 9 }, -1)).toEqual({ line: 0, ch: 6 });
    expect(byWord(l, { line: 0, ch: 9 }, 1)).toEqual({ line: 1, ch: 0 });
  });

  it('goes to the text of a line, then to its beginning', () => {
    expect(toLineStart(l, { line: 0, ch: 7 }).ch).toBe(2);
    expect(toLineStart(l, { line: 0, ch: 2 }).ch).toBe(0);
  });

  it('keeps the column over short lines', () => {
    expect(byLines(l, { line: 0, ch: 8 }, 2, 8)).toEqual({ line: 2, ch: 0 });
    expect(byLines(l, { line: 0, ch: 1 }, 1, 1)).toEqual({ line: 1, ch: 0 });
    expect(byLines(l, { line: 1, ch: 1 }, 5, 1)).toEqual({ line: 2, ch: 0 });
  });
});
