// What was done to the document, to take it back and to do it again. A run of typing is one step: characters one after
// another with short rests between them.
// spec: brief/client-app.md#вкладка-файла-и-редактор (main repository)
// ref: clients/ui/packages/editor/references/codemirror-commands/src/history.ts@5b9bac9:L314-L337 (HistoryState.addChanges) — соседний ввод одного вида с перерывом до 500 мс — один шаг; отступление: правки соавторов не накладываются, документ меняет один человек
import { apply, endOf, type Change } from './edit.js';
import { same, type Selection } from './text.js';

/** `back` takes `change` back */
type Deed = { change: Change; back: Change };
type Step = { deeds: Deed[]; before: Selection; after: Selection; size: number };
export type Kind = 'type' | 'delete' | 'other';

const REST = 500;
const STEPS = 1000;
/** characters all the steps hold */
const ROOM = 8_000_000;
/** characters and what holds them */
const sizeOf = (d: Deed): number => [...d.change.text, ...d.back.text].reduce((n, l) => n + l.length + 1, 40);

export class History {
  private done: Step[] = [];
  private undone: Step[] = [];
  private size = 0;
  private last: { kind: Kind; at: number } | null = null;

  get canUndo(): boolean {
    return this.done.length > 0;
  }

  get canRedo(): boolean {
    return this.undone.length > 0;
  }

  add(deed: Deed, before: Selection, after: Selection, kind: Kind, now: number): void {
    this.undone = [];
    const step = this.done.at(-1);
    const size = sizeOf(deed);
    if (step !== undefined && this.last !== null && kind !== 'other' && kind === this.last.kind && now - this.last.at < REST && next(step.deeds.at(-1)!, deed)) {
      step.deeds.push(deed);
      step.after = after;
      step.size += size;
    } else {
      this.done.push({ deeds: [deed], before, after, size });
    }
    this.size += size;
    this.last = { kind, at: now };
    while (this.done.length > 1 && (this.done.length > STEPS || this.size > ROOM)) {
      this.size -= this.done.shift()!.size;
    }
  }

  clear(): void {
    [this.done, this.undone, this.size, this.last] = [[], [], 0, null];
  }

  undo(lines: readonly string[]): { lines: readonly string[]; selection: Selection } | null {
    const step = this.done.pop();
    if (step === undefined) {
      return null;
    }
    this.size -= step.size;
    this.undone.push(step);
    this.last = null;
    return { lines: step.deeds.reduceRight<readonly string[]>((l, d) => apply(l, d.back), lines), selection: step.before };
  }

  redo(lines: readonly string[]): { lines: readonly string[]; selection: Selection } | null {
    const step = this.undone.pop();
    if (step === undefined) {
      return null;
    }
    this.size += step.size;
    this.done.push(step);
    this.last = null;
    return { lines: step.deeds.reduce<readonly string[]>((l, d) => apply(l, d.change), lines), selection: step.after };
  }
}

/** The second change goes on where the first one stopped, on the same line. */
function next(a: Deed, b: Deed): boolean {
  return b.change.text.length === 1 && b.change.from.line === b.change.to.line && (same(b.change.from, endOf(a.change)) || same(b.change.to, a.change.from));
}
