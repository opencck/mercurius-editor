// The text of a document: an array of lines, and positions in it. A line is a string without its break, a position is
// a line and an offset in UTF-16 units. Lines are cheap to replace and to draw one by one; a document of the sizes an
// application opens needs no tree.
// spec: brief/client-app.md#вкладка-файла-и-редактор (main repository)
// ref: clients/ui/packages/editor/references/codemirror-state/src/text.ts@9c80127:L1-L60 — документ строками; отступление: массив, а не дерево — размер файла ограничен приложением

export type Pos = { line: number; ch: number };
/** the anchor is where the selection began, the head — where its caret is */
export type Selection = { anchor: Pos; head: Pos };

/** a piece of a line; the class is given by the application, the text stays text */
export type Piece = { text: string; cls?: string };

/** characters of a line that are drawn; the rest is told of by a mark and copied whole */
export const MAX_SHOWN = 2000;

export const before = (a: Pos, b: Pos): boolean => a.line < b.line || (a.line === b.line && a.ch < b.ch);
export const same = (a: Pos, b: Pos): boolean => a.line === b.line && a.ch === b.ch;
export const isEmpty = (s: Selection): boolean => same(s.anchor, s.head);
export const ordered = (s: Selection): [Pos, Pos] => (before(s.head, s.anchor) ? [s.head, s.anchor] : [s.anchor, s.head]);

/** The lines of a text: LF, CRLF and CR end a line, the mark of the byte order is not a part of it. */
export function linesOf(text: string): string[] {
  return (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text).split(/\r\n|\n|\r/);
}

export function clamp(lines: readonly string[], p: Pos): Pos {
  const line = Math.min(Math.max(0, p.line), Math.max(0, lines.length - 1));
  const ch = Math.min(Math.max(0, p.line > line ? Infinity : p.line < line ? 0 : p.ch), lines[line]?.length ?? 0);
  return { line, ch };
}

export function textOf(lines: readonly string[], from: Pos, to: Pos): string {
  if (from.line === to.line) {
    return (lines[from.line] ?? '').slice(from.ch, to.ch);
  }
  return [(lines[from.line] ?? '').slice(from.ch), ...lines.slice(from.line + 1, to.line), (lines[to.line] ?? '').slice(0, to.ch)].join('\n');
}

/** 0 — a space, 1 — a letter, a digit or _, 2 — anything else */
export const kindOf = (c: string): 0 | 1 | 2 => (/\s/.test(c) ? 0 : /[\p{L}\p{N}\p{M}_]/u.test(c) ? 1 : 2);

/** The run of characters of one kind around the offset: a word, spaces or signs. */
export function wordAt(line: string, ch: number): [number, number] {
  const at = ch < line.length ? ch : ch - 1;
  if (at < 0) {
    return [0, 0];
  }
  const kind = kindOf(line[at]!);
  let from = at;
  let to = at + 1;
  while (from > 0 && kindOf(line[from - 1]!) === kind) {
    from--;
  }
  while (to < line.length && kindOf(line[to]!) === kind) {
    to++;
  }
  return [from, to];
}

// Characters that are not seen or that turn the order of the text around: code that reads one way and runs another.
// ref: clients/ui/packages/editor/references/codemirror-view/src/special-chars.ts@fbff59b:L30 — перечень знаков, которые показываются меткой
const SPECIAL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u061c\u200b\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff\ufff9-\ufffc]/; // eslint-disable-line no-control-regex

export type Drawn = { text: string; cls?: string; special?: string };

const CLASS = /^[a-zA-Z][a-zA-Z0-9_-]*$/;

/**
 * The pieces of a line as they are drawn: its first MAX_SHOWN characters, a hidden character — as a mark that takes the
 * place of one character, so offsets in what is drawn are offsets in the line.
 */
export function drawnOf(line: string, pieces: readonly Piece[] | undefined): Drawn[] {
  const out: Drawn[] = [];
  let left = MAX_SHOWN;
  for (const p of pieces ?? [{ text: line }]) {
    if (left <= 0) {
      break;
    }
    let text = p.text.slice(0, left);
    left -= text.length;
    const cls = p.cls !== undefined && CLASS.test(p.cls) ? { cls: p.cls } : {};
    for (let at = text.search(SPECIAL); at !== -1; at = text.search(SPECIAL)) {
      if (at > 0) {
        out.push({ text: text.slice(0, at), ...cls });
      }
      out.push({ text: '\u2022', special: 'U+' + text.charCodeAt(at).toString(16).toUpperCase().padStart(4, '0') });
      text = text.slice(at + 1);
    }
    if (text !== '') {
      out.push({ text, ...cls });
    }
  }
  return out;
}

/** What the lines of a text do not keep of it: its breaks and its first mark. `eol: null` — the breaks differ: joined again, the text would be another one. */
export function formatOf(text: string): { eol: '\n' | '\r\n' | '\r' | null; bom: boolean } {
  const kinds = new Set(text.match(/\r\n|\n|\r/g) ?? ['\n']);
  return { eol: kinds.size > 1 ? null : ([...kinds][0] as '\n' | '\r\n' | '\r'), bom: text.charCodeAt(0) === 0xfeff };
}
