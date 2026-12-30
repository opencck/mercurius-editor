// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { beforeAll, describe, expect, it } from 'vitest';
import { defineComponent, h, nextTick, shallowRef, type Component } from 'vue';
import Editor from '../src/Editor.vue';

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 400 });
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 800 });
});

/** An application that keeps what the editor gives it. */
async function open(start: string[], props: Record<string, unknown> = {}) {
  const lines = shallowRef<readonly string[]>(start);
  const w = mount(defineComponent({ setup: () => () => h(Editor as Component, { lines: lines.value, editable: true, ...props, onChange: (l: readonly string[]) => (lines.value = l) }) }), { attachTo: document.body });
  await nextTick();
  await nextTick();
  const field = w.find('textarea');
  const fire = async (type: string, more: Record<string, unknown>): Promise<Event> => {
    const e = Object.assign(new Event(type, { bubbles: true, cancelable: true }), more);
    field.element.dispatchEvent(e);
    await nextTick();
    return e;
  };
  return {
    w, field, lines,
    text: () => lines.value.join('\n'),
    input: (inputType: string, data: string | null = null) => fire('beforeinput', { inputType, data }),
    key: (key: string, more: Record<string, unknown> = {}) => field.trigger('keydown', { key, ...more }),
    fire,
    clip: async (type: 'paste' | 'cut', text = '', html = ''): Promise<string> => {
      const data = new DataTransfer();
      if (type === 'paste') {
        data.setData('text/plain', text);
        data.setData('text/html', html);
      }
      await fire(type, { clipboardData: data });
      return data.getData('text/plain');
    },
  };
}

describe('typing', () => {
  it('goes on after a press in another place: the field keeps its caret', async () => {
    const e = await open(['one', 'two']);
    const press = (line: number): boolean => e.w.find(`[data-me-line="${line}"] .me-text`).element.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, clientX: 1, clientY: 1 + line * 20 }));
    press(0);
    const field = e.field.element as HTMLTextAreaElement;
    expect(document.activeElement).toBe(field);
    let taken = 0;
    const was = document.getSelection.bind(document);
    document.getSelection = () => Object.assign(was()!, { removeAllRanges: () => (taken += 1) });
    field.setSelectionRange(0, 0);
    press(1);
    document.getSelection = was;
    expect(taken, 'the selection of a focused field is its caret').toBe(0);
    expect([field.selectionStart, field.selectionEnd, field.value]).toEqual([1, 1, '  ']);
  });

  it('puts characters, breaks with the indent of the line, and deletes', async () => {
    const e = await open(['  ab']);
    await e.key('End');
    await e.input('insertText', 'c');
    await e.input('insertLineBreak');
    await e.input('insertText', 'd');
    expect(e.text()).toBe('  abc\n  d');
    expect(e.w.find('[data-me-line="1"] .me-text').text()).toBe('d');
    await e.input('deleteContentBackward');
    await e.input('deleteWordBackward');
    await e.input('deleteContentBackward');
    expect(e.text()).toBe('  abc');
    await e.key('Home');
    await e.input('deleteContentForward');
    expect(e.text()).toBe('  bc');
  });

  it('several keys before the page is drawn again are all kept', async () => {
    const e = await open(['']);
    void e.input('insertText', 'a');
    void e.input('insertText', 'b');
    await e.input('insertText', 'c');
    expect(e.text()).toBe('abc');
  });

  it('replaces what is selected, takes it back and does it again, with a layout of any language', async () => {
    const e = await open(['one', 'two']);
    await e.key('ф', { code: 'KeyA', ctrlKey: true });
    await e.input('insertText', 'x');
    expect(e.text()).toBe('x');
    await e.key('я', { code: 'KeyZ', ctrlKey: true });
    expect(e.text()).toBe('one\ntwo');
    await e.key('Z', { code: 'KeyZ', ctrlKey: true, shiftKey: true });
    expect(e.text()).toBe('x');
    await e.key('z', { code: 'KeyZ', ctrlKey: true });
    await e.key('y', { code: 'KeyY', ctrlKey: true });
    expect(e.text()).toBe('x');
  });

  it('pastes the plain text only, and cuts', async () => {
    const e = await open(['ab']);
    await e.key('ArrowRight');
    await e.clip('paste', '1\r\n2', '<b>no</b>');
    expect(e.text()).toBe('a1\n2b');
    await e.key('a', { ctrlKey: true });
    expect(await e.clip('cut')).toBe('a1\n2b');
    expect(e.text()).toBe('');
  });

  it('takes a composed word when it is done', async () => {
    const e = await open(['ab']);
    await e.key('End');
    await e.fire('compositionstart', { data: '' });
    expect((await e.input('insertCompositionText', '漢')).defaultPrevented).toBe(false);
    expect(e.text()).toBe('ab');
    expect(e.field.classes()).toContain('me-composing');
    await e.fire('compositionend', { data: '漢字' });
    expect(e.text()).toBe('ab漢字');
    expect(e.field.classes()).not.toContain('me-composing');
  });

  it('indents by tab; after escape tab leaves the editor', async () => {
    const e = await open(['a', 'b'], { });
    await e.key('Tab');
    expect(e.text()).toBe('    a\nb');
    await e.key('a', { ctrlKey: true });
    await e.key('Tab');
    expect(e.text()).toBe('        a\n    b');
    await e.key('Tab', { shiftKey: true });
    expect(e.text()).toBe('    a\nb');
    await e.key('Escape');
    const tab = await e.fire('keydown', { key: 'Tab', code: 'Tab' });
    expect(tab.defaultPrevented).toBe(false);
  });

  it('a document that came from outside is not taken back', async () => {
    const e = await open(['a']);
    await e.input('insertText', 'x');
    e.lines.value = ['other'];
    await nextTick();
    await e.key('z', { ctrlKey: true });
    expect(e.text()).toBe('other');
  });

  it('replaces one find and all of them in one step', async () => {
    const e = await open(['foo bar Foo', 'foo']);
    await e.key('h', { code: 'KeyH', ctrlKey: true });
    await e.w.find('[data-me-query]').setValue('foo');
    await e.w.find('[data-me-with]').setValue('$&!');
    await e.w.find('[data-me-replace]').trigger('click');
    expect(e.text()).toBe('$&! bar Foo\nfoo');
    await e.w.find('[data-me-replace-all]').trigger('click');
    expect(e.text()).toBe('$&! bar $&!\n$&!');
    await e.key('z', { ctrlKey: true });
    expect(e.text()).toBe('$&! bar Foo\nfoo');
  });

  it('draws the line as it is when its colours are of an older one', async () => {
    const e = await open(['ab'], { piecesOf: () => [{ text: 'ab', cls: 'k' }] });
    expect(e.w.find('.me-text .k').exists()).toBe(true);
    await e.input('insertText', 'x');
    expect(e.w.find('.me-text').text()).toBe('xab');
  });

  it('changes nothing when it is not editable', async () => {
    const e = await open(['ab'], { editable: false });
    await e.input('insertText', 'x');
    await e.key('Tab');
    await e.clip('paste', 'x');
    await e.key('a', { ctrlKey: true });
    await e.clip('cut');
    await e.key('h', { code: 'KeyH', ctrlKey: true });
    expect(e.text()).toBe('ab');
    expect(e.w.find('[data-me-with]').exists()).toBe(false);
    expect(e.field.attributes('readonly')).toBeDefined();
  });
});
