// Between offsets in a line and places on the screen. What is drawn of a line has a character for a character, so an
// offset in the text of its element is an offset in the line.
// ref: clients/ui/packages/editor/references/codemirror-view/src/cursor.ts@fbff59b:L182-L230 — место по координатам: сначала строка по высоте, затем знак внутри неё; отступление: знак находит сам браузер
export type Box = { left: number; top: number; width: number; height: number };

function nodeAt(el: Element, ch: number): [Node, number] {
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let left = ch;
  let last: Text | null = null;
  for (let n = walk.nextNode() as Text | null; n !== null; n = walk.nextNode() as Text | null) {
    if (left <= n.data.length) {
      return [n, left];
    }
    left -= n.data.length;
    last = n;
  }
  return last === null ? [el, 0] : [last, last.data.length];
}

function offsetOf(el: Element, node: Node, offset: number): number {
  const r = document.createRange();
  r.selectNodeContents(el);
  r.setEnd(node, offset);
  return r.toString().length;
}

function caretAt(x: number, y: number): [Node, number] | null {
  if (typeof document.caretPositionFromPoint === 'function') {
    const p = document.caretPositionFromPoint(x, y);
    return p === null ? null : [p.offsetNode, p.offset];
  }
  // Safari before 26 knows only the older name
  const old = document as unknown as { caretRangeFromPoint?: (x: number, y: number) => Range | null };
  const r = old.caretRangeFromPoint?.(x, y) ?? null;
  return r === null ? null : [r.startContainer, r.startOffset];
}

/** The offset in the line nearest to the point; the point may be outside of the text. */
export function chAt(text: Element, x: number, y: number): number {
  const boxes = [...text.getClientRects()].filter(b => b.width > 0);
  const length = text.textContent.length;
  if (boxes.length === 0 || length === 0) {
    return 0;
  }
  const box = text.getBoundingClientRect();
  const inY = Math.min(Math.max(y, box.top + 1), box.bottom - 1);
  // the pieces of a wrapped line that are at this height
  const level = lineBoxes(text).find(b => inY >= b.top && inY < b.top + b.height) ?? { left: box.left, width: box.width };
  if (x <= level.left) {
    const at = caretAt(level.left + 1, inY);
    return at !== null && text.contains(at[0]) ? offsetOf(text, ...at) : 0;
  }
  const at = caretAt(Math.min(x, level.left + level.width - 0.5), inY);
  if (at === null || !text.contains(at[0])) {
    return x <= box.left ? 0 : length;
  }
  return offsetOf(text, ...at);
}

/** One box for each line the text of the element takes on the screen. */
function lineBoxes(el: Element): Box[] {
  const r = document.createRange();
  r.selectNodeContents(el);
  return merged(r.getClientRects());
}

function merged(rects: Iterable<DOMRect>): Box[] {
  const out: Box[] = [];
  for (const r of rects) {
    const last = out.at(-1);
    if (last !== undefined && Math.abs(last.top - r.top) < last.height / 2) {
      const right = Math.max(last.left + last.width, r.right);
      last.left = Math.min(last.left, r.left);
      last.width = right - last.left;
    } else if (r.height > 0) {
      out.push({ left: r.left, top: r.top, width: r.width, height: r.height });
    }
  }
  return out;
}

/** The boxes of from..to of a line, on the screen; an empty stretch gives the box of the caret, without a width. */
export function boxesOf(text: Element, from: number, to: number): Box[] {
  const length = text.textContent.length;
  if (length === 0) {
    const b = text.getBoundingClientRect();
    return [{ left: b.left, top: b.top, width: 0, height: b.height }];
  }
  const r = document.createRange();
  r.setStart(...nodeAt(text, Math.min(from, length)));
  r.setEnd(...nodeAt(text, Math.min(to, length)));
  if (from !== to) {
    return merged(r.getClientRects());
  }
  const [caret] = r.getClientRects();
  if (caret !== undefined && caret.height > 0) {
    return [{ left: caret.left, top: caret.top, width: 0, height: caret.height }];
  }
  // an engine may give nothing for an empty range: the edge of the character beside it is the same place
  const at = Math.min(from, length);
  const near = boxesOf(text, at === 0 ? 0 : at - 1, at === 0 ? 1 : at).at(-1);
  return near === undefined ? [] : [{ ...near, left: at === 0 ? near.left : near.left + near.width, width: 0 }];
}
