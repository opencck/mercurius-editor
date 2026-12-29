// Search in the document: the words as they are written. An expression from a person is not compiled: one may take the
// page for minutes.
// spec: brief/client-app.md#угрозы-обозревателя (main repository)
export type Match = { line: number; from: number; to: number };

export const MAX_MATCHES = 5000;

export function find(lines: readonly string[], query: string, matchCase = false, limit = MAX_MATCHES): Match[] {
  const out: Match[] = [];
  if (query === '') {
    return out;
  }
  const what = matchCase ? query : query.toLowerCase();
  for (let line = 0; line < lines.length; line++) {
    const text = lines[line]!;
    let where = matchCase ? text : text.toLowerCase();
    if (where.length !== text.length) {
      // a letter may grow when it is made small, and offsets would shift: such a line is compared letter by letter
      where = Array.from({ length: text.length }, (_, i) => {
        const small = text[i]!.toLowerCase();
        return small.length === 1 ? small : text[i]!;
      }).join('');
    }
    for (let at = where.indexOf(what); at !== -1; at = where.indexOf(what, at + what.length)) {
      out.push({ line, from: at, to: at + what.length });
      if (out.length >= limit) {
        return out;
      }
    }
  }
  return out;
}

/** The number of the first match at the position or after it; past the last — the first one. */
export function nextMatch(matches: readonly Match[], line: number, ch: number): number {
  let low = 0;
  let high = matches.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    const m = matches[mid]!;
    if (m.line < line || (m.line === line && m.from < ch)) {
      low = mid + 1;
    } else {
      high = mid;
    }
  }
  return matches.length === 0 ? -1 : low % matches.length;
}
