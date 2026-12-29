<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { boxesOf, chAt, type Box } from './dom.js';
import { Heights } from './heights.js';
import { byChar, byLines, byWord, toLineEnd, toLineStart } from './move.js';
import { rowsOf, type Block, type Fold, type Row } from './rows.js';
import { find, MAX_MATCHES, nextMatch, type Match } from './search.js';
import { clamp, drawnOf, isEmpty, MAX_SHOWN, ordered, same, textOf, wordAt, type Piece, type Pos, type Selection } from './text.js';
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
  /** the ground of a line */
  tints?: ReadonlyMap<number, Tint>;
  blocks?: readonly Block[];
  folds?: readonly Fold[];
  /** the numbers beside the lines; without it — from 1 */
  numberOf?: ((line: number) => number | string) | null;
  wrap?: boolean;
  /** what the document is, for a screen reader */
  label?: string;
  words?: Partial<Words>;
}>(), { piecesOf: null, marks: () => new Map(), tints: () => new Map(), blocks: () => [], folds: () => [], numberOf: null, wrap: false, label: '', words: () => ({}) });
type Mark = 'added' | 'modified' | 'deleted';
type Tint = 'added' | 'removed' | 'changed';

const emit = defineEmits<{
  /** the selection moved */
  select: [Selection];
  /** the mark of a line was pressed */
  mark: [number];
  unfold: [Fold];
  scroll: [{ top: number; left: number }];
}>();

const word = (k: keyof Words, n?: number): string => (props.words[k] ?? WORDS[k]).replace('{n}', String(n ?? ''));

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
  const last = props.lines.length - 1;
  return Math.max(2, String(n === null ? last + 1 : n(Math.max(0, last))).length);
});
const columns = computed(() => Math.max(20, Math.floor((width.value - (gutter.value + 4) * charWidth.value) / charWidth.value)));

function guess(row: Row): number {
  if (row.kind === 'space') {
    return row.rows * lineHeight.value;
  }
  const text = row.kind === 'line' ? props.lines[row.line]! : row.kind === 'inserted' ? row.at.text : '';
  return props.wrap ? Math.max(1, Math.ceil(Math.min(text.length, MAX_SHOWN) / columns.value)) * lineHeight.value : lineHeight.value;
}

function layout(): void {
  table.value = rowsOf(props.lines.length, props.blocks, props.folds);
  heights.reset(table.value.rows.length, i => guess(table.value.rows[i]!));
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
const shown = computed(() => table.value.rows.slice(from.value, to.value).map((row, i) => ({
  row, at: from.value + i,
  drawn: row.kind === 'line' ? drawnOf(props.lines[row.line] ?? '', props.piecesOf?.(row.line)) : row.kind === 'inserted' ? drawnOf(row.at.text, row.at.pieces) : [],
  cut: Math.max(0, (row.kind === 'line' ? (props.lines[row.line] ?? '').length : row.kind === 'inserted' ? row.at.text.length : 0) - MAX_SHOWN),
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
  props.lines.forEach(see);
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
  const s = { anchor: clamp(props.lines, anchor), head: clamp(props.lines, head) };
  if (!keepGoal) {
    goal = null;
  }
  if (!same(s.anchor, selection.value.anchor) || !same(s.head, selection.value.head)) {
    selection.value = s;
    emit('select', s);
  }
}

const selectedText = (): string => (isEmpty(selection.value) ? '' : textOf(props.lines, ...ordered(selection.value)));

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
    const [a, b] = wordAt(props.lines[p.line] ?? '', p.ch);
    return [{ line: p.line, ch: a }, { line: p.line, ch: b }];
  }
  if (unit === 3) {
    return [{ line: p.line, ch: 0 }, p.line + 1 < props.lines.length ? { line: p.line + 1, ch: 0 } : toLineEnd(props.lines, p)];
  }
  return [p, p];
}

function onDown(e: MouseEvent): void {
  if (e.button !== 0 || !(e.target instanceof Element) || e.target.closest('button, .me-inserted, .me-find') !== null) {
    return;
  }
  // the scrollbars are the page's own
  const b = box.value!.getBoundingClientRect();
  const zoom = zoomOf();
  if (e.clientX >= b.left + box.value!.clientWidth * zoom || e.clientY >= b.top + box.value!.clientHeight * zoom) {
    return;
  }
  e.preventDefault();
  document.getSelection()?.removeAllRanges();
  field.value?.focus({ preventScroll: true });
  const p = place(e);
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
    const edge = (gutter.value + 3) * charWidth.value;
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
  const p = clamp(props.lines, { line, ch });
  select(p);
  await reveal(p, true);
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
    return byLines(props.lines, p, dir, p.ch);
  }
  goal ??= p.ch;
  return byLines(props.lines, p, dir, goal);
}

function moved(e: KeyboardEvent, p: Pos): Pos | null {
  const all = mac ? e.metaKey : e.ctrlKey;
  const words = mac ? e.altKey : e.ctrlKey;
  const page = Math.max(1, Math.floor(height.value / lineHeight.value) - 1);
  switch (e.key) {
    case 'ArrowLeft': return mac && e.metaKey ? toLineStart(props.lines, p) : words ? byWord(props.lines, p, -1) : byChar(props.lines, p, -1);
    case 'ArrowRight': return mac && e.metaKey ? toLineEnd(props.lines, p) : words ? byWord(props.lines, p, 1) : byChar(props.lines, p, 1);
    case 'ArrowUp': return all ? (mac ? { line: 0, ch: 0 } : null) : vertical(p, -1);
    case 'ArrowDown': return all ? (mac ? clamp(props.lines, { line: Infinity, ch: 0 }) : null) : vertical(p, 1);
    case 'Home': return all ? { line: 0, ch: 0 } : toLineStart(props.lines, p);
    case 'End': return all ? clamp(props.lines, { line: Infinity, ch: 0 }) : toLineEnd(props.lines, p);
    case 'PageUp': return byLines(props.lines, p, -page, goal ??= p.ch);
    case 'PageDown': return byLines(props.lines, p, page, goal ??= p.ch);
    default: return null;
  }
}

function onKey(e: KeyboardEvent): void {
  if (e.isComposing) {
    return;
  }
  const mod = mac ? e.metaKey : e.ctrlKey;
  const key = e.key.toLowerCase();
  if (mod && !e.altKey && !e.shiftKey && key === 'a') {
    e.preventDefault();
    select(clamp(props.lines, { line: Infinity, ch: 0 }), { line: 0, ch: 0 });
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
  if (mod && !e.altKey && !e.shiftKey && key === 'c' && field.value !== null && !isEmpty(selection.value)) {
    // a browser asks for the text only when something is selected in the field
    field.value.value = ' ';
    field.value.select();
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

function search(): void {
  matches.value = finding.value ? find(props.lines, query.value, matchCase.value) : [];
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

function openFind(): void {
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
watch(() => [props.lines, props.blocks, props.folds, props.wrap] as const, ([lines], [was]) => {
  layout();
  if (lines !== was) {
    selection.value = { anchor: clamp(props.lines, selection.value.anchor), head: clamp(props.lines, selection.value.head) };
    search();
  }
});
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
  goTo, openFind, selectedText,
  focus: () => field.value?.focus({ preventScroll: true }),
  scrollTo: (at: { top?: number; left?: number }) => box.value?.scrollTo(at),
});
</script>

<template>
  <div class="me" :class="{ 'me-wrap': wrap, 'me-focused': focused }" @copy="onCopy">
    <div v-if="finding" class="me-find" role="search" @keydown.esc.stop.prevent="closeFind">
      <input ref="findField" v-model="query" type="text" :placeholder="word('find')" :aria-label="word('find')" spellcheck="false" autocomplete="off" data-me-query @input="onQuery" @keydown.enter.prevent="step($event.shiftKey ? -1 : 1)">
      <span class="me-count" aria-live="polite" data-me-count>{{ counted }}</span>
      <button type="button" :aria-pressed="matchCase" :title="word('matchCase')" @click="matchCase = !matchCase; onQuery()">Aa</button>
      <button type="button" :title="word('previous')" :aria-label="word('previous')" @click="step(-1)">↑</button>
      <button type="button" :title="word('next')" :aria-label="word('next')" @click="step(1)">↓</button>
      <button type="button" :title="word('close')" :aria-label="word('close')" @click="closeFind">✕</button>
    </div>
    <div ref="box" class="me-box" :style="{ '--me-gutter': gutter + 'ch' }" @scroll.passive="onScroll" @mousedown="onDown">
      <div ref="sheet" class="me-sheet" :style="{ height: total + 'px', minWidth: wrap ? undefined : `calc(${longest + gutter + 5} * 1ch)` }">
        <span ref="probe" class="me-probe" aria-hidden="true">0000000000</span>
        <textarea
          ref="field" class="me-field" readonly tabindex="0" :aria-label="label" autocomplete="off" autocapitalize="off" spellcheck="false" :style="{ top: scrollTop + 'px' }"
          @keydown="onKey" @focus="focused = true" @blur="focused = false"
        />
        <div class="me-rows" :style="{ transform: `translateY(${top}px)` }">
          <template v-for="s in shown" :key="s.row.key">
            <div v-if="s.row.kind === 'line'" class="me-row" :class="tints.has(s.row.line) ? 'me-tint-' + tints.get(s.row.line) : undefined" :data-me-at="s.at" :data-me-line="s.row.line">
              <span class="me-gutter">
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
