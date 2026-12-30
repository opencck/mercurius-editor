<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, toRaw, watch } from 'vue';
import { boxesOf, chAt, type Box } from './dom.js';
import { apply, deletion, endOf, indentOf, inverse, replaced, shifted, type Change } from './edit.js';
import { Heights } from './heights.js';
import { History, type Kind } from './history.js';
import { byChar, byLines, byWord, toLineEnd, toLineStart } from './move.js';
import { rowsOf, type Block, type Fold, type Row } from './rows.js';
import { find, MAX_MATCHES, nextMatch, type Match } from './search.js';
import { clamp, drawnOf, isEmpty, MAX_SHOWN, linesOf, ordered, same, textOf, wordAt, type Piece, type Pos, type Selection } from './text.js';
import { WORDS, type Words } from './words.js';

// A document on the screen: only the rows that are seen are in the page, so a file of any length opens and scrolls at
// once. The text is text: nothing of it becomes markup. Lines leave the page as they scroll away, so the selection is
// the component's own: it is kept as positions and drawn as boxes, and a hidden field takes the keyboard for it. The
// colours of the text, the marks by the numbers and what is put between the lines are given by the application.
// spec: brief/client-app.md#вкладка-файла-и-редактор (main repository)
// ref: clients/ui/packages/editor/references/codemirror-view/src/draw-selection.ts@fbff59b:L40-L139 — выделение и каретка рисуются слоем по размерам показанного
const props = withDefaults(defineProps<{
  lines: readonly string[];
  /** the pieces of a line with their classes; without them the line is plain */
  piecesOf?: ((line: number) => readonly Piece[] | undefined) | null;
  /** a strip by the number of a line */
  marks?: ReadonlyMap<number, Mark>;
  /** a word to the left of the numbers, by the line it stands at; null — there is no such column */
  asides?: ReadonlyMap<number, Aside> | null;
  /** the ground of a line */
  tints?: ReadonlyMap<number, Tint>;
  blocks?: readonly Block[];
  folds?: readonly Fold[];
  /** the numbers beside the lines; without it — from 1 */
  numberOf?: ((line: number) => number | string) | null;
  wrap?: boolean;
  /** the text may be changed; what was changed comes with `change`, and the application gives it back in `lines` */
  editable?: boolean;
  /** what the document is, for a screen reader */
  label?: string;
  words?: Partial<Words>;
}>(), { piecesOf: null, marks: () => new Map(), asides: null, tints: () => new Map(), blocks: () => [], folds: () => [], numberOf: null, wrap: false, editable: false, label: '', words: () => ({}) });
type Aside = { text: string; title?: string; /** it answers a press */ press?: boolean };
type Mark = 'added' | 'modified' | 'deleted';
type Tint = 'added' | 'removed' | 'changed';

const emit = defineEmits<{
  /** the selection moved */
  select: [Selection];
  /** the mark of a line was pressed */
  mark: [number];
  /** the word beside a line was pressed */
  aside: [number];
  unfold: [Fold];
  scroll: [{ top: number; left: number }];
  change: [readonly string[]];
}>();

const word = (k: keyof Words, n?: number): string => (props.words[k] ?? WORDS[k]).replace('{n}', String(n ?? ''));

/** the document on the screen: what was typed is here at once, before the application gives it back */
const doc = shallowRef<readonly string[]>(toRaw(props.lines));

const box = ref<HTMLElement | null>(null);
const sheet = ref<HTMLElement | null>(null);
const field = ref<HTMLTextAreaElement | null>(null);
const probe = ref<HTMLElement | null>(null);

// --- rows and their heights
const OVERSCAN = 8;
const heights = new Heights();
/** goes up when the heights change: what is computed from them is computed again */
const version = ref(0);
const lineHeight = ref(20);
const charWidth = ref(8);
const height = ref(0);
const width = ref(0);
const scrollTop = ref(0);

/**
 * How much larger the screen shows the px of the layout: a pane may have its own zoom, and then a box measured on the
 * screen and a scroll count in different px.
 */
function zoomOf(): number {
  const el = box.value;
  if (el === null) {
    return 1;
  }
  const own = (el as HTMLElement & { currentCSSZoom?: number }).currentCSSZoom;
  const seen = own ?? el.getBoundingClientRect().width / el.offsetWidth;
  return Number.isFinite(seen) && Math.abs(seen - 1) > 0.005 ? seen : 1;
}

const table = shallowRef(rowsOf(0));
const gutter = computed(() => {
  const n = props.numberOf;
  const last = doc.value.length - 1;
  return Math.max(2, String(n === null ? last + 1 : n(Math.max(0, last))).length);
});
/** letters of the column of words */
const aside = computed(() => (props.asides === null ? 0 : width.value >= 90 * charWidth.value ? 26 : 12));
const columns = computed(() => Math.max(20, Math.floor((width.value - (gutter.value + aside.value + 4) * charWidth.value) / charWidth.value)));

function guess(row: Row): number {
  if (row.kind === 'space') {
    return row.rows * lineHeight.value;
  }
  const text = row.kind === 'line' ? doc.value[row.line]! : row.kind === 'inserted' ? row.at.text : '';
  return props.wrap ? Math.max(1, Math.ceil(Math.min(text.length, MAX_SHOWN) / columns.value)) * lineHeight.value : lineHeight.value;
}

function layout(): void {
  table.value = rowsOf(doc.value.length, props.blocks, props.folds);
  heights.reset(table.value.rows.length, i => guess(table.value.rows[i]!));
  version.value++;
}

/** After a change the rows that stayed keep the heights they came out with: the text above does not jump. */
function relayout(c: Change): void {
  const old = table.value;
  const by = c.text.length - 1 - (c.to.line - c.from.line);
  const known = props.wrap ? old.rows.map((_, i) => heights.heightOf(i)) : [];
  table.value = rowsOf(doc.value.length, props.blocks, props.folds);
  heights.reset(table.value.rows.length, (i) => {
    const row = table.value.rows[i]!;
    const was = row.kind !== 'line' || (row.line >= c.from.line && row.line <= c.from.line + c.text.length - 1) ? undefined : old.of[row.line < c.from.line ? row.line : row.line - by];
    return (was === undefined ? undefined : known[was]) ?? guess(row);
  });
  version.value++;
}
layout();

const total = computed(() => {
  void version.value;
  return heights.total;
});
const from = computed(() => {
  void version.value;
  return Math.max(0, heights.at(scrollTop.value) - OVERSCAN);
});
const to = computed(() => {
  void version.value;
  return Math.min(table.value.rows.length, heights.at(scrollTop.value + height.value) + 1 + OVERSCAN);
});
const top = computed(() => {
  void version.value;
  return heights.topOf(from.value);
});
/** Colours made for an older text of the line are not of this one: until new ones come the line is plain. */
function coloursOf(line: number): readonly Piece[] | undefined {
  const pieces = props.piecesOf?.(line);
  return !props.editable || pieces?.map(p => p.text).join('') === doc.value[line] ? pieces : undefined;
}
const shown = computed(() => table.value.rows.slice(from.value, to.value).map((row, i) => ({
  row, at: from.value + i,
  drawn: row.kind === 'line' ? drawnOf(doc.value[row.line] ?? '', coloursOf(row.line)) : row.kind === 'inserted' ? drawnOf(row.at.text, row.at.pieces) : [],
  cut: Math.max(0, (row.kind === 'line' ? (doc.value[row.line] ?? '').length : row.kind === 'inserted' ? row.at.text.length : 0) - MAX_SHOWN),
})));

/** the longest line in characters, a tab for four: the sheet is as wide from the start, whichever lines are in it */
const longest = computed(() => {
  let most = 0;
  const see = (text: string): void => {
    let n = Math.min(text.length, MAX_SHOWN);
    if (n * 4 > most && text.includes('\t')) {
      n += 3 * (text.slice(0, MAX_SHOWN).split('\t').length - 1);
    }
    most = Math.max(most, n);
  };
  doc.value.forEach(see);
  props.blocks.forEach(b => 'lines' in b && b.lines.forEach(l => see(l.text)));
  return most;
});

const rowEl = (at: number): HTMLElement | null => sheet.value?.querySelector<HTMLElement>(`[data-me-at="${at}"]`) ?? null;
const textEl = (line: number): HTMLElement | null => {
  const at = table.value.of[line];
  return at === undefined || table.value.rows[at]?.kind !== 'line' ? null : rowEl(at)?.querySelector<HTMLElement>('.me-text') ?? null;
};

/** Rows of a wrapped text are as high as they came out; what is above the first seen row does not move it. */
function measure(): void {
  if (!props.wrap || sheet.value === null || box.value === null) {
    return;
  }
  const first = heights.at(scrollTop.value);
  const zoom = zoomOf();
  let above = 0;
  let changed = false;
  for (const el of sheet.value.querySelectorAll<HTMLElement>('[data-me-at]')) {
    const at = Number(el.dataset.meAt);
    const was = heights.heightOf(at);
    const now = el.getBoundingClientRect().height / zoom;
    if (now > 0 && heights.set(at, now)) {
      changed = true;
      above += at < first ? now - was : 0;
    }
  }
  if (changed) {
    version.value++;
    if (Math.abs(above) >= 1) {
      box.value.scrollTop += above;
      scrollTop.value = box.value.scrollTop;
    }
  }
}

function size(): void {
  if (box.value === null) {
    return;
  }
  height.value = box.value.clientHeight;
  width.value = box.value.clientWidth;
  const zoom = zoomOf();
  const b = probe.value?.getBoundingClientRect();
  const [line, char] = b === undefined ? [0, 0] : [b.height / zoom, b.width / zoom / 10];
  if (char > 0 && (Math.abs(line - lineHeight.value) > 0.01 || Math.abs(char - charWidth.value) > 0.01)) {
    lineHeight.value = line;
    charWidth.value = char;
    layout();
  }
}

function onScroll(): void {
  scrollTop.value = box.value!.scrollTop;
  emit('scroll', { top: box.value!.scrollTop, left: box.value!.scrollLeft });
}

// --- selection
const selection = shallowRef<Selection>({ anchor: { line: 0, ch: 0 }, head: { line: 0, ch: 0 } });
const focused = ref(false);
/** the column up and down hold to */
let goal: number | null = null;

function select(head: Pos, anchor: Pos = head, keepGoal = false): void {
  const s = { anchor: clamp(doc.value, anchor), head: clamp(doc.value, head) };
  if (!keepGoal) {
    goal = null;
  }
  if (!same(s.anchor, selection.value.anchor) || !same(s.head, selection.value.head)) {
    selection.value = s;
    emit('select', s);
  }
}

const selectAll = (): void => select(clamp(doc.value, { line: Infinity, ch: 0 }), { line: 0, ch: 0 });
const selectedText = (): string => (isEmpty(selection.value) ? '' : textOf(doc.value, ...ordered(selection.value)));

type Painted = Box & { key: string; cls: string };
const painted = shallowRef<Painted[]>([]);

/** The boxes of the selection, the matches and the caret for the rows in the page. */
function paint(): void {
  if (box.value === null) {
    return;
  }
  const zoom = zoomOf();
  const frame = box.value.getBoundingClientRect();
  const { scrollLeft, scrollTop: scrolled } = box.value;
  const out: Painted[] = [];
  const put = (cls: string, line: number, a: number, b: number, tail: boolean): void => {
    const el = textEl(line);
    if (el === null) {
      return;
    }
    boxesOf(el, a, b).forEach((r, i, all) => out.push({
      key: cls + line + ':' + a + ':' + i, cls, left: (r.left - frame.left) / zoom + scrollLeft, top: (r.top - frame.top) / zoom + scrolled,
      width: r.width / zoom + (tail && i === all.length - 1 ? charWidth.value * 0.6 : 0), height: r.height / zoom,
    }));
  };
  const lines = shown.value.flatMap(s => (s.row.kind === 'line' ? [s.row.line] : []));
  const first = lines[0] ?? 0;
  const last = lines.at(-1) ?? -1;
  if (!isEmpty(selection.value)) {
    const [a, b] = ordered(selection.value);
    for (const line of lines) {
      if (line >= a.line && line <= b.line) {
        put('me-selected', line, line === a.line ? a.ch : 0, line === b.line ? b.ch : Infinity, line < b.line);
      }
    }
  }
  if (finding.value) {
    for (let i = Math.max(0, nextMatch(matches.value, first, 0)); i < matches.value.length && matches.value[i]!.line <= last; i++) {
      const m = matches.value[i]!;
      if (m.line >= first && m.from < MAX_SHOWN) {
        put(i === current.value ? 'me-match me-match-on' : 'me-match', m.line, m.from, m.to, false);
      }
    }
  }
  if (focused.value) {
    put('me-caret', selection.value.head.line, selection.value.head.ch, selection.value.head.ch, false);
  }
  painted.value = out;
}

let queued = false;
/** Measuring and painting read the page after it was drawn, once for all the changes before it. */
function refresh(): void {
  if (!queued) {
    queued = true;
    void nextTick(() => {
      queued = false;
      measure();
      paint();
    });
  }
}

function place(e: { clientX: number; clientY: number }): Pos {
  let at = heights.at((e.clientY - box.value!.getBoundingClientRect().top) / zoomOf() + box.value!.scrollTop);
  const rows = table.value.rows;
  // what is put in between is not a part of the document: the nearest line is
  while (at < rows.length - 1 && rows[at]!.kind !== 'line') {
    at++;
  }
  while (at > 0 && rows[at]!.kind !== 'line') {
    at--;
  }
  const row = rows[at];
  if (row?.kind !== 'line') {
    return { line: 0, ch: 0 };
  }
  const el = textEl(row.line);
  return { line: row.line, ch: el === null ? 0 : chAt(el, e.clientX, e.clientY) };
}

/** What a drag takes by: characters, words after a double press, lines after a triple one. */
let unit: 1 | 2 | 3 = 1;
let origin: [Pos, Pos] | null = null;

function stretch(p: Pos): [Pos, Pos] {
  if (unit === 2) {
    const [a, b] = wordAt(doc.value[p.line] ?? '', p.ch);
    return [{ line: p.line, ch: a }, { line: p.line, ch: b }];
  }
  if (unit === 3) {
    return [{ line: p.line, ch: 0 }, p.line + 1 < doc.value.length ? { line: p.line + 1, ch: 0 } : toLineEnd(doc.value, p)];
  }
  return [p, p];
}

/** a or b — which is earlier */
const before = (a: Pos, b: Pos): boolean => a.line < b.line || (a.line === b.line && a.ch < b.ch);

function onDown(e: MouseEvent): void {
  // the press that opens a menu: on a Mac it is also the left one with Control
  const menu = e.button === 2 || (mac && e.button === 0 && e.ctrlKey);
  if ((e.button !== 0 && !menu) || !(e.target instanceof Element) || e.target.closest('button, .me-inserted, .me-find') !== null) {
    return;
  }
  // the scrollbars are the page's own
  const b = box.value!.getBoundingClientRect();
  const zoom = zoomOf();
  if (e.clientX >= b.left + box.value!.clientWidth * zoom || e.clientY >= b.top + box.value!.clientHeight * zoom) {
    return;
  }
  e.preventDefault();
  // the selection of a page with the field in focus is the caret of the field: taken away, nothing typed would come
  if (document.activeElement !== field.value) {
    document.getSelection()?.removeAllRanges();
    field.value?.focus({ preventScroll: true });
  }
  rest();
  const p = place(e);
  if (menu) {
    // what is selected under the pointer is what the menu is for; anywhere else it is for this place
    const [a, b] = ordered(selection.value);
    if (isEmpty(selection.value) || before(p, a) || before(b, p)) {
      select(p);
    }
    return;
  }
  const inGutter = e.target.closest('.me-gutter') !== null;
  unit = inGutter ? 3 : (Math.min(3, Math.max(1, e.detail)) as 1 | 2 | 3);
  if (e.shiftKey) {
    unit = 1;
    origin = [selection.value.anchor, selection.value.anchor];
    select(p, selection.value.anchor);
  } else {
    origin = stretch(p);
    select(origin[1], origin[0]);
  }
  drag = e;
  window.addEventListener('mousemove', onMove);
  window.addEventListener('mouseup', onUp, { once: true });
}

let drag: MouseEvent | null = null;
let rolling: ReturnType<typeof setInterval> | null = null;

function reach(e: MouseEvent): void {
  if (origin === null) {
    return;
  }
  const b = box.value!.getBoundingClientRect();
  const [a, z] = stretch(place({ clientX: e.clientX, clientY: Math.min(Math.max(e.clientY, b.top + 1), b.bottom - 1) }));
  if (a.line < origin[0].line || (a.line === origin[0].line && a.ch < origin[0].ch)) {
    select(a, origin[1]);
  } else {
    select(z, origin[0]);
  }
}

/** A drag past the edge rolls the document while the button is held. */
function onMove(e: MouseEvent): void {
  drag = e;
  reach(e);
  const b = box.value!.getBoundingClientRect();
  const past = (y: number): number => (y < b.top ? y - b.top : y > b.bottom ? y - b.bottom : 0);
  if (past(e.clientY) !== 0 && rolling === null) {
    rolling = setInterval(() => {
      const by = drag === null ? 0 : past(drag.clientY);
      if (by === 0) {
        clearInterval(rolling!);
        rolling = null;
        return;
      }
      box.value!.scrollTop += Math.sign(by) * Math.min(120, 10 + Math.abs(by));
      reach(drag!);
    }, 40);
  }
}

function onUp(): void {
  window.removeEventListener('mousemove', onMove);
  if (rolling !== null) {
    clearInterval(rolling);
    rolling = null;
  }
  origin = null;
  drag = null;
}

// --- going to a place
/** Brings the position into sight: by the nearest edge, or to the middle when it was far. */
async function reveal(p: Pos, middle = false): Promise<void> {
  const at = table.value.of[p.line];
  if (box.value === null || at === undefined) {
    return;
  }
  const y = heights.topOf(at);
  const h = heights.heightOf(at);
  const seen = box.value.clientHeight;
  const up = box.value.scrollTop;
  if (y < up || y + h > up + seen) {
    box.value.scrollTop = middle ? Math.max(0, y - seen / 3) : y < up ? y : y + h - seen + 2;
    scrollTop.value = box.value.scrollTop;
    await nextTick();
  }
  const el = textEl(p.line);
  const [caret] = el === null ? [] : boxesOf(el, p.ch, p.ch);
  if (caret !== undefined) {
    const zoom = zoomOf();
    const b = box.value.getBoundingClientRect();
    const x = (caret.left - b.left) / zoom;
    const above = (caret.top - b.top) / zoom;
    const below = above + caret.height / zoom - seen;
    const edge = (gutter.value + aside.value + 3) * charWidth.value;
    if (x < edge) {
      box.value.scrollLeft -= edge - x + 4 * charWidth.value;
    } else if (x > box.value.clientWidth - charWidth.value) {
      box.value.scrollLeft += x - box.value.clientWidth + 8 * charWidth.value;
    }
    if (above < 0 || below > 0) {
      box.value.scrollTop += above < 0 ? above : below;
    }
  }
}

/** The line is counted from 0. */
async function goTo(line: number, ch = 0): Promise<void> {
  const p = clamp(doc.value, { line, ch });
  select(p);
  await reveal(p, true);
}

// --- changing
const history = new History();
const indent = computed(() => (props.editable ? indentOf(doc.value) : ''));

function put(c: Change, kind: Kind, after?: Selection): void {
  const deed = { change: c, back: inverse(doc.value, c) };
  const at = endOf(c);
  const next = after ?? { anchor: at, head: at };
  history.add(deed, selection.value, next, kind, Date.now());
  doc.value = apply(doc.value, c);
  relayout(c);
  changed(next);
}

function changed(next: Selection): void {
  if (finding.value) {
    matches.value = find(doc.value, query.value, matchCase.value);
  }
  emit('change', doc.value);
  select(next.head, next.anchor);
  void nextTick(() => reveal(selection.value.head));
}

function takeStep(dir: 'undo' | 'redo'): void {
  const got = history[dir](doc.value);
  if (got !== null) {
    doc.value = got.lines;
    layout();
    changed(got.selection);
  }
}

function type(text: string): void {
  if (text !== '') {
    put(replaced(selection.value, text), text.length <= 2 && isEmpty(selection.value) ? 'type' : 'other');
  }
}

const DELETES: Record<string, ['char' | 'word' | 'line', 1 | -1]> = {
  deleteContentBackward: ['char', -1], deleteContentForward: ['char', 1], deleteWordBackward: ['word', -1], deleteWordForward: ['word', 1],
  deleteSoftLineBackward: ['line', -1], deleteHardLineBackward: ['line', -1], deleteSoftLineForward: ['line', 1], deleteHardLineForward: ['line', 1],
};

// The field holds a space on each side of its caret: a keyboard on the screen says "delete" only when there is something
// to delete. What is typed never stays in it.
// ref: clients/ui/packages/editor/references/codemirror-view/src/input.ts@fbff59b:L854-L890 — `beforeinput` как источник удаления и ввода; отступление: поле пустое, а не сам документ, поэтому правка берётся только из событий
function rest(): void {
  if (field.value !== null && props.editable) {
    field.value.value = '  ';
    field.value.setSelectionRange(1, 1);
  }
}

const composing = ref(false);

function onBeforeInput(e: InputEvent): void {
  // a composed word cannot be refused: it is taken whole when it is done
  if (composing.value || e.inputType === 'insertCompositionText' || e.inputType === 'insertFromComposition') {
    return;
  }
  e.preventDefault();
  if (!props.editable) {
    return;
  }
  const del = DELETES[e.inputType];
  if (del !== undefined) {
    const c = isEmpty(selection.value) ? deletion(doc.value, selection.value.head, ...del) : replaced(selection.value, '');
    if (c !== null) {
      put(c, isEmpty(selection.value) && del[0] === 'char' ? 'delete' : 'other');
    }
  } else if (e.inputType === 'insertLineBreak' || e.inputType === 'insertParagraph') {
    const [a] = ordered(selection.value);
    put(replaced(selection.value, '\n' + /^[ \t]*/.exec((doc.value[a.line] ?? '').slice(0, a.ch))![0]), 'other');
  } else if (e.inputType === 'insertText' || e.inputType === 'insertReplacementText') {
    type(e.data ?? e.dataTransfer?.getData('text/plain') ?? '');
  } else if (e.inputType === 'historyUndo' || e.inputType === 'historyRedo') {
    takeStep(e.inputType === 'historyUndo' ? 'undo' : 'redo');
  }
}

function onInput(): void {
  if (!composing.value) {
    rest();
  }
}

function onComposed(e: CompositionEvent): void {
  composing.value = false;
  if (props.editable) {
    type(e.data);
  }
  // the browser writes the word into the field after this event
  setTimeout(onInput, 0);
}

/** The text in place of what is selected, as one step; an empty one deletes it. */
function insert(text: string): void {
  if (props.editable && (text !== '' || !isEmpty(selection.value))) {
    put(replaced(selection.value, text), 'other');
  }
}

function onPaste(e: ClipboardEvent): void {
  if (props.editable) {
    e.preventDefault();
    const text = e.clipboardData?.getData('text/plain') ?? '';
    if (text !== '') {
      insert(text);
    }
  }
}

function onCut(e: ClipboardEvent): void {
  onCopy(e);
  if (e.defaultPrevented) {
    insert('');
  }
}

/** After Escape the next Tab goes to the next element of the page: the editor is no trap for a keyboard. */
let leaving = false;

function onTab(e: KeyboardEvent): void {
  if (leaving || !props.editable || e.ctrlKey || e.metaKey || e.altKey) {
    return;
  }
  e.preventDefault();
  const [a, b] = ordered(selection.value);
  if (e.shiftKey || a.line !== b.line) {
    const got = shifted(doc.value, selection.value, indent.value, e.shiftKey ? -1 : 1);
    if (got !== null) {
      put(got.change, 'other', got.selection);
    }
  } else {
    put(replaced(selection.value, indent.value === '\t' ? '\t' : ' '.repeat(indent.value.length - (a.ch % indent.value.length))), 'other');
  }
}

/** where the field stands: by the caret, so that the words a keyboard offers come up beside it */
const fieldAt = computed(() => {
  const caret = painted.value.find(p => p.cls === 'me-caret');
  return caret === undefined || caret.top < scrollTop.value || caret.top + caret.height > scrollTop.value + height.value
    ? { top: scrollTop.value + 'px' } : { top: caret.top + 'px', left: caret.left + 'px' };
});

function onFocus(): void {
  focused.value = true;
  rest();
}

// --- keyboard
const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

function vertical(p: Pos, dir: 1 | -1): Pos {
  const el = props.wrap ? textEl(p.line) : null;
  const [caret] = el === null ? [] : boxesOf(el, p.ch, p.ch);
  if (caret !== undefined && box.value !== null) {
    goal ??= caret.left;
    const y = caret.top + caret.height / 2 + dir * lineHeight.value * zoomOf();
    const b = box.value.getBoundingClientRect();
    if (y > b.top && y < b.bottom) {
      return place({ clientX: goal, clientY: y });
    }
    return byLines(doc.value, p, dir, p.ch);
  }
  goal ??= p.ch;
  return byLines(doc.value, p, dir, goal);
}

function moved(e: KeyboardEvent, p: Pos): Pos | null {
  const all = mac ? e.metaKey : e.ctrlKey;
  const words = mac ? e.altKey : e.ctrlKey;
  const page = Math.max(1, Math.floor(height.value / lineHeight.value) - 1);
  switch (e.key) {
    case 'ArrowLeft': return mac && e.metaKey ? toLineStart(doc.value, p) : words ? byWord(doc.value, p, -1) : byChar(doc.value, p, -1);
    case 'ArrowRight': return mac && e.metaKey ? toLineEnd(doc.value, p) : words ? byWord(doc.value, p, 1) : byChar(doc.value, p, 1);
    case 'ArrowUp': return all ? (mac ? { line: 0, ch: 0 } : null) : vertical(p, -1);
    case 'ArrowDown': return all ? (mac ? clamp(doc.value, { line: Infinity, ch: 0 }) : null) : vertical(p, 1);
    case 'Home': return all ? { line: 0, ch: 0 } : toLineStart(doc.value, p);
    case 'End': return all ? clamp(doc.value, { line: Infinity, ch: 0 }) : toLineEnd(doc.value, p);
    case 'PageUp': return byLines(doc.value, p, -page, goal ??= p.ch);
    case 'PageDown': return byLines(doc.value, p, page, goal ??= p.ch);
    default: return null;
  }
}

function onKey(e: KeyboardEvent): void {
  if (e.isComposing) {
    return;
  }
  const mod = mac ? e.metaKey : e.ctrlKey;
  // a layout without latin letters: the key says which one it is
  const key = /^\p{L}$/u.test(e.key) && !/^[a-z]$/i.test(e.key) && e.code.startsWith('Key') ? e.code.slice(3).toLowerCase() : e.key.toLowerCase();
  if (e.key === 'Tab') {
    onTab(e);
    leaving = false;
    return;
  }
  leaving = e.key === 'Escape' && !finding.value;
  if (props.editable && mod && !e.altKey && (key === 'z' || (key === 'y' && !e.shiftKey && !mac))) {
    e.preventDefault();
    takeStep(key === 'y' || e.shiftKey ? 'redo' : 'undo');
    return;
  }
  if (props.editable && !e.shiftKey && ((e.ctrlKey && !e.metaKey && !e.altKey && key === 'h' && !mac) || (mac && e.metaKey && e.altKey && e.code === 'KeyF'))) {
    e.preventDefault();
    e.stopPropagation();
    openFind(true);
    return;
  }
  if (mod && !e.altKey && !e.shiftKey && key === 'a') {
    e.preventDefault();
    selectAll();
    return;
  }
  if (mod && !e.altKey && !e.shiftKey && key === 'f') {
    e.preventDefault();
    e.stopPropagation();
    openFind();
    return;
  }
  if ((e.key === 'F3' || (mod && key === 'g')) && finding.value) {
    e.preventDefault();
    step(e.shiftKey ? -1 : 1);
    return;
  }
  if (e.key === 'Escape' && finding.value) {
    e.preventDefault();
    e.stopPropagation();
    closeFind();
    return;
  }
  if (mod && !e.altKey && !e.shiftKey && (key === 'c' || key === 'x') && field.value !== null && !isEmpty(selection.value)) {
    // a browser asks for the text only when something is selected in the field
    field.value.value = ' ';
    field.value.select();
    setTimeout(rest, 0);
    return;
  }
  const vert = e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'PageUp' || e.key === 'PageDown';
  const kept = goal;
  if (!vert) {
    goal = null;
  }
  const s = selection.value;
  // without shift an arrow leaves the selection by its edge
  const collapse = !e.shiftKey && !isEmpty(s) && (e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !mod && !e.altKey;
  const head = collapse ? ordered(s)[e.key === 'ArrowLeft' ? 0 : 1] : moved(e, s.head);
  if (head === null) {
    goal = kept;
    return;
  }
  e.preventDefault();
  select(head, e.shiftKey ? s.anchor : head, vert);
  void reveal(selection.value.head);
}

function onCopy(e: ClipboardEvent): void {
  // text selected by the browser itself (by a finger, in what is put in between) is copied by it
  const native = document.getSelection();
  if (isEmpty(selection.value) || e.clipboardData === null || (e.target !== field.value && native !== null && !native.isCollapsed)) {
    return;
  }
  e.clipboardData.setData('text/plain', selectedText());
  e.preventDefault();
}

// --- search
const finding = ref(false);
const query = ref('');
const matchCase = ref(false);
const matches = shallowRef<Match[]>([]);
const current = ref(-1);
const findField = ref<HTMLInputElement | null>(null);
const replacing = ref(false);
const replacement = ref('');

function replaceOne(): void {
  const m = matches.value[current.value];
  if (m !== undefined) {
    put({ from: { line: m.line, ch: m.from }, to: { line: m.line, ch: m.to }, text: linesOf(replacement.value) }, 'other');
    const { line, ch } = selection.value.head;
    current.value = nextMatch(matches.value, line, ch);
    void nextTick(show);
  }
}

/** Every match, also those past the number that is shown, is one change of the lines from the first to the last. */
function replaceAll(): void {
  const all = find(doc.value, query.value, matchCase.value, Infinity);
  const [first, last] = [all[0], all.at(-1)];
  if (first === undefined || last === undefined) {
    return;
  }
  const text: string[] = [];
  let at = 0;
  for (let line = first.line; line <= last.line; line++) {
    const was = doc.value[line]!;
    let now = '';
    let from = 0;
    for (; at < all.length && all[at]!.line === line; at++) {
      now += was.slice(from, all[at]!.from) + replacement.value;
      from = all[at]!.to;
    }
    text.push(now + was.slice(from));
  }
  put({ from: { line: first.line, ch: 0 }, to: { line: last.line, ch: doc.value[last.line]!.length }, text }, 'other');
  current.value = nextMatch(matches.value, 0, 0);
}

function search(): void {
  matches.value = finding.value ? find(doc.value, query.value, matchCase.value) : [];
  const [a] = ordered(selection.value);
  current.value = nextMatch(matches.value, a.line, a.ch);
}

async function show(): Promise<void> {
  const m = matches.value[current.value];
  if (m !== undefined) {
    select({ line: m.line, ch: m.to }, { line: m.line, ch: m.from });
    if (table.value.rows[table.value.of[m.line]!]?.kind === 'fold') {
      emit('unfold', props.folds.find(f => f.from <= m.line && m.line < f.to)!);
      await nextTick();
    }
    await reveal({ line: m.line, ch: Math.min(m.from, MAX_SHOWN) }, true);
  }
}

function step(by: 1 | -1): void {
  const n = matches.value.length;
  if (n > 0) {
    current.value = (current.value + by + n) % n;
    void show();
  }
}

function openFind(replace = false): void {
  replacing.value = props.editable && (replace || replacing.value);
  const text = selectedText();
  if (text !== '' && !text.includes('\n') && text.length < 200) {
    query.value = text;
  }
  finding.value = true;
  search();
  void nextTick(() => findField.value?.select());
}

function closeFind(): void {
  finding.value = false;
  search();
  field.value?.focus({ preventScroll: true });
}

function onQuery(): void {
  search();
  void show();
}

const counted = computed(() => (query.value === '' ? '' : matches.value.length === 0 ? word('none')
  : `${current.value + 1}/${matches.value.length}${matches.value.length >= MAX_MATCHES ? '+' : ''}`));

// --- life
// a document that is not the one typed here came from outside: what was done to the other one cannot be taken back in it
watch(() => toRaw(props.lines), (lines) => {
  if (lines !== doc.value) {
    doc.value = lines;
    history.clear();
    layout();
    selection.value = { anchor: clamp(lines, selection.value.anchor), head: clamp(lines, selection.value.head) };
    search();
  }
}, { flush: 'sync' });
watch(() => [props.blocks, props.folds, props.wrap], layout);
watch([() => props.editable, field], rest, { flush: 'post' });
watch(columns, () => {
  if (props.wrap) {
    layout();
  }
});
watch([shown, selection, matches, current, focused, finding, width], refresh, { flush: 'post' });

let observer: ResizeObserver | null = null;
onMounted(() => {
  size();
  observer = new ResizeObserver(size);
  observer.observe(box.value!);
  observer.observe(probe.value!);
  refresh();
});
onBeforeUnmount(() => {
  observer?.disconnect();
  onUp();
});

defineExpose({
  goTo, openFind, selectedText, selectAll, insert,
  focus: () => field.value?.focus({ preventScroll: true }),
  scrollTo: (at: { top?: number; left?: number }) => box.value?.scrollTo(at),
});
</script>

<template>
  <div class="me" :class="{ 'me-wrap': wrap, 'me-focused': focused }" @copy="onCopy" @cut="onCut">
    <div v-if="finding" class="me-find" role="search" @keydown.esc.stop.prevent="closeFind">
      <input ref="findField" v-model="query" type="text" :placeholder="word('find')" :aria-label="word('find')" spellcheck="false" autocomplete="off" data-me-query @input="onQuery" @keydown.enter.prevent="step($event.shiftKey ? -1 : 1)">
      <span class="me-count" aria-live="polite" data-me-count>{{ counted }}</span>
      <button v-if="editable" type="button" :aria-pressed="replacing" :title="word('replace')" :aria-label="word('replace')" data-me-replacing @click="replacing = !replacing">⇄</button>
      <button type="button" :aria-pressed="matchCase" :title="word('matchCase')" @click="matchCase = !matchCase; onQuery()">Aa</button>
      <button type="button" :title="word('previous')" :aria-label="word('previous')" @click="step(-1)">↑</button>
      <button type="button" :title="word('next')" :aria-label="word('next')" @click="step(1)">↓</button>
      <button type="button" :title="word('close')" :aria-label="word('close')" @click="closeFind">✕</button>
    </div>
    <div v-if="finding && replacing && editable" class="me-find" @keydown.esc.stop.prevent="closeFind">
      <input v-model="replacement" type="text" :placeholder="word('replace')" :aria-label="word('replace')" spellcheck="false" autocomplete="off" data-me-with @keydown.enter.prevent="replaceOne">
      <button type="button" class="me-wide" :disabled="matches.length === 0" data-me-replace @click="replaceOne">{{ word('replaceOne') }}</button>
      <button type="button" class="me-wide" :disabled="matches.length === 0" data-me-replace-all @click="replaceAll">{{ word('replaceAll') }}</button>
    </div>
    <div ref="box" class="me-box" :style="{ '--me-gutter': gutter + aside + 'ch', '--me-aside': aside + 'ch' }" @scroll.passive="onScroll" @mousedown="onDown">
      <div ref="sheet" class="me-sheet" :style="{ height: total + 'px', minWidth: wrap ? undefined : `calc(${longest + gutter + aside + 5} * 1ch)` }">
        <span ref="probe" class="me-probe" aria-hidden="true">0000000000</span>
        <textarea
          ref="field" data-me-field class="me-field" :class="{ 'me-composing': composing }" :readonly="!editable" tabindex="0" :aria-label="label" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" :style="fieldAt"
          @keydown="onKey" @focus="onFocus" @blur="focused = false" @beforeinput="onBeforeInput($event as InputEvent)" @input="onInput" @paste="onPaste"
          @compositionstart="composing = editable" @compositionend="onComposed"
        />
        <div class="me-rows" :style="{ transform: `translateY(${top}px)` }">
          <template v-for="s in shown" :key="s.row.key">
            <div v-if="s.row.kind === 'line'" class="me-row" :class="tints.has(s.row.line) ? 'me-tint-' + tints.get(s.row.line) : undefined" :data-me-at="s.at" :data-me-line="s.row.line">
              <span class="me-gutter">
                <template v-if="asides !== null">
                  <button v-if="asides.get(s.row.line)?.press" type="button" tabindex="-1" class="me-aside" :title="asides.get(s.row.line)?.title" :data-me-aside="s.row.line" @click="emit('aside', s.row.line)">{{ asides.get(s.row.line)?.text }}</button>
                  <span v-else class="me-aside" :title="asides.get(s.row.line)?.title">{{ asides.get(s.row.line)?.text }}</span>
                </template>
                <span class="me-no">{{ numberOf === null ? s.row.line + 1 : numberOf(s.row.line) }}</span>
                <button v-if="marks.has(s.row.line)" type="button" tabindex="-1" class="me-mark" :class="'me-mark-' + marks.get(s.row.line)" :data-me-mark="marks.get(s.row.line)" @click="emit('mark', s.row.line)" />
              </span>
              <span class="me-text"><span v-for="(p, i) in s.drawn" :key="i" :class="p.special === undefined ? p.cls : 'me-special'" :title="p.special">{{ p.text }}</span></span>
              <span v-if="s.cut > 0" class="me-cut">{{ word('cut', s.cut) }}</span>
            </div>
            <div v-else-if="s.row.kind === 'inserted'" class="me-row me-inserted" :data-me-at="s.at" :data-me-inserted="s.row.block">
              <span class="me-gutter"><span class="me-no">{{ s.row.at.no ?? '' }}</span></span>
              <span class="me-text"><span v-for="(p, i) in s.drawn" :key="i" :class="p.special === undefined ? p.cls : 'me-special'" :title="p.special">{{ p.text }}</span></span>
              <span v-if="s.cut > 0" class="me-cut">{{ word('cut', s.cut) }}</span>
            </div>
            <button v-else-if="s.row.kind === 'fold'" type="button" class="me-row me-fold" :data-me-at="s.at" data-me-fold @click="emit('unfold', s.row.fold)"><span class="me-fold-text">{{ word('fold', s.row.fold.to - s.row.fold.from) }}</span></button>
            <div v-else class="me-space" :data-me-at="s.at" :style="{ height: s.row.rows * lineHeight + 'px' }" />
          </template>
        </div>
        <span v-for="p in painted" :key="p.key" class="me-paint" :class="p.cls" aria-hidden="true" :style="{ left: p.left + 'px', top: p.top + 'px', width: p.width === 0 ? undefined : p.width + 'px', height: p.height + 'px' }" />
      </div>
    </div>
  </div>
</template>
