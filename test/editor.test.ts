// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { beforeAll, describe, expect, it } from 'vitest';
import { nextTick } from 'vue';
import Editor from '../src/Editor.vue';

// The test page has no layout: the box is given a height, a row is as high as the component thinks at first (20).
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 400 });
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 800 });
});

const make = async (props: Record<string, unknown>) => {
  const w = mount(Editor, { props: { lines: ['a'], ...props }, attachTo: document.body });
  await nextTick();
  await nextTick();
  return w;
};
const many = Array.from({ length: 20000 }, (_, i) => 'line ' + i);
const field = (w: Awaited<ReturnType<typeof make>>) => w.find('textarea');
const copied = (w: Awaited<ReturnType<typeof make>>): string => {
  const data = new DataTransfer();
  field(w).element.dispatchEvent(Object.assign(new Event('copy', { bubbles: true, cancelable: true }), { clipboardData: data }));
  return data.getData('text/plain');
};

describe('Editor', () => {
  it('keeps in the page only the rows that are seen', async () => {
    const w = await make({ lines: many });
    expect(w.findAll('.me-row').length).toBeLessThan(45);
    expect(w.find('.me-sheet').attributes('style')).toContain('height: 400000px');
    await (w.vm as unknown as { goTo: (n: number) => Promise<void> }).goTo(15000);
    await nextTick();
    expect(w.find('[data-me-line="15000"]').text()).toContain('line 15000');
    expect(w.find('[data-me-line="0"]').exists()).toBe(false);
  });

  it('shows markup of a file as text', async () => {
    const w = await make({ lines: ['<img src=x onerror=alert(1)>'], piecesOf: () => [{ text: '<img src=x ', cls: 'k' }, { text: 'onerror=alert(1)>', cls: 'x"y' }] });
    expect(w.find('img').exists()).toBe(false);
    expect(w.find('.me-text').text()).toBe('<img src=x onerror=alert(1)>');
    expect(w.findAll('.me-text > span').map(s => s.classes())).toEqual([['k'], []]);
  });

  it('puts a word beside a line, and answers a press on it alone', async () => {
    const w = await make({ lines: ['a', 'b', 'c'], asides: new Map([[0, { text: '<b>Ann</b>', title: 'why', press: true }], [2, { text: 'new' }]]) });
    expect(w.find('b').exists()).toBe(false);
    expect(w.findAll('.me-aside').map(a => a.text())).toEqual(['<b>Ann</b>', '', 'new']);
    expect(w.findAll('button.me-aside')).toHaveLength(1);
    await w.get('[data-me-aside="0"]').trigger('click');
    expect(w.emitted('aside')).toEqual([[0]]);
    await w.setProps({ asides: null });
    expect(w.find('.me-aside').exists()).toBe(false);
  });

  it('names a hidden character', async () => {
    const w = await make({ lines: ['a\u202eb'] });
    expect(w.find('.me-special').attributes('title')).toBe('U+202E');
    expect(w.find('.me-text').text()).not.toContain('\u202e');
  });

  it('puts the caret where the right button is pressed, and keeps a selection it is pressed on', async () => {
    const w = await make({ lines: ['one', 'two', 'three', 'four'] });
    const press = (y: number): Promise<void> => w.get('.me-box').trigger('mousedown', { button: 2, clientX: 5, clientY: y });
    await field(w).trigger('keydown', { key: 'ArrowDown', shiftKey: true });
    await field(w).trigger('keydown', { key: 'End', shiftKey: true });
    await press(25);
    expect(copied(w)).toBe('one\ntwo');
    await press(65);
    expect(w.emitted('select')!.at(-1)).toEqual([{ anchor: { line: 3, ch: 0 }, head: { line: 3, ch: 0 } }]);
    expect(document.activeElement).toBe(field(w).element);
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 5, clientY: 5 }));
    expect(copied(w), 'nothing is dragged by it').toBe('');
  });

  it('selects all, deletes what is selected and puts a text in for a menu of the application', async () => {
    const w = await make({ lines: ['one', 'two'], editable: true });
    const it = w.vm as unknown as { selectAll(): void; insert(text: string): void; selectedText(): string };
    it.selectAll();
    expect(it.selectedText()).toBe('one\ntwo');
    it.insert('');
    expect(w.emitted('change')!.at(-1)).toEqual([['']]);
    it.insert('a\r\nb');
    expect(w.emitted('change')!.at(-1)).toEqual([['a', 'b']]);
    await w.setProps({ editable: false });
    it.selectAll();
    it.insert('no');
    expect(w.emitted('change')).toHaveLength(2);
  });

  it('selects by the keyboard and copies the whole of what is selected', async () => {
    const w = await make({ lines: many });
    await field(w).trigger('keydown', { key: 'ArrowRight', shiftKey: true });
    await field(w).trigger('keydown', { key: 'ArrowDown', shiftKey: true });
    expect(copied(w)).toBe('line 0\nl');
    await field(w).trigger('keydown', { key: 'a', ctrlKey: true });
    expect(copied(w)).toBe(many.join('\n'));
  });

  it('copies a hidden character and a long line as they are', async () => {
    const lines = ['a\u200b' + 'x'.repeat(5000)];
    const w = await make({ lines });
    expect(w.find('.me-cut').text()).toContain('3002');
    await field(w).trigger('keydown', { key: 'a', ctrlKey: true });
    expect(copied(w)).toBe(lines[0]);
  });

  it('finds, counts and goes around', async () => {
    const w = await make({ lines: many });
    await field(w).trigger('keydown', { key: 'f', ctrlKey: true });
    const input = w.find('[data-me-query]');
    await input.setValue('LINE 1999');
    expect(w.find('[data-me-count]').text()).toBe('1/11');
    await input.trigger('keydown', { key: 'Enter', shiftKey: true });
    expect(w.find('[data-me-count]').text()).toBe('11/11');
    await nextTick();
    await nextTick();
    expect(w.find('[data-me-line="19999"]').exists()).toBe(true);
    await input.setValue('nothing');
    expect(w.find('[data-me-count]').text()).toBe('No matches');
    await input.trigger('keydown', { key: 'Escape' });
    expect(w.find('[data-me-query]').exists()).toBe(false);
  });

  it('draws marks, what is put in between and folds', async () => {
    const w = await make({
      lines: many.slice(0, 50), marks: new Map([[2, 'modified']]), tints: new Map([[3, 'added']]),
      blocks: [{ before: 2, key: 'b', lines: [{ text: 'was', no: 3 }] }, { before: 4, key: 's', space: 3 }], folds: [{ from: 10, to: 30 }],
    });
    await w.find('[data-me-mark="modified"]').trigger('click');
    expect(w.emitted('mark')).toEqual([[2]]);
    expect(w.find('[data-me-inserted="b"]').text()).toContain('was');
    expect(w.find('[data-me-line="3"]').classes()).toContain('me-tint-added');
    expect(w.find('.me-space').attributes('style')).toContain('60px');
    await w.find('[data-me-fold]').trigger('click');
    expect(w.emitted('unfold')).toEqual([[{ from: 10, to: 30 }]]);
    expect(w.find('[data-me-line="15"]').exists()).toBe(false);
  });

  it('keeps its place when the document is read again', async () => {
    const w = await make({ lines: ['one', 'two', 'three'] });
    await (w.vm as unknown as { goTo: (n: number, c: number) => Promise<void> }).goTo(2, 5);
    await w.setProps({ lines: ['one', 'two'] });
    await field(w).trigger('keydown', { key: 'Home', shiftKey: true });
    expect(w.emitted('select')!.at(-1)).toEqual([{ anchor: { line: 1, ch: 3 }, head: { line: 1, ch: 0 } }]);
  });
});
