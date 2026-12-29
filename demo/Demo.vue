<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue';
import { Editor, linesOf, type Block, type Fold, type Piece } from '../src/index.js';

// Documents to look at and to measure the component by; the address picks one: ?doc=big&wrap=1
const DOCS: Record<string, () => string> = {
  small: () => ['// a small file', 'function hello(name: string) {', '\tconst greeting = `Привет, ${name}`;', '', '\treturn greeting; // hidden: \u202e \u200b end', '}', '漢字とかな — wide', '😀 pair', 'x'.repeat(300)].join('\n'),
  big: () => Array.from({ length: 20000 }, (_, i) => `const value${i} = compute(${i}, "text ${i % 7}");`).join('\n').slice(0, 1024 * 1024),
  half: () => Array.from({ length: 9000 }, (_, i) => `${' '.repeat(i % 12)}return item${i} + "а${i}" // ${'слово '.repeat(i % 9)}`).join('\n').slice(0, 512 * 1024),
  long: () => 'start\n' + 'abc '.repeat(50000) + '\nend',
};
const q = new URLSearchParams(location.search);
const doc = ref(q.get('doc') ?? 'small');
const wrap = ref(q.get('wrap') === '1');
const changes = ref(q.get('changes') === '1');
const lines = shallowRef<readonly string[]>([]);
watch(doc, d => (lines.value = linesOf(DOCS[d]!())), { immediate: true });
const editable = ref(q.get('edit') === '1');
const piecesOf = (n: number): Piece[] => lines.value[n]!.split(/(\b(?:const|function|return|string)\b|"[^"]*"|\d+)/).filter(t => t !== '')
  .map(text => ({ text, ...(/^(const|function|return|string)$/.test(text) ? { cls: 'k' } : text.startsWith('"') ? { cls: 's' } : /^\d+$/.test(text) ? { cls: 'n' } : {}) }));
const marks = computed(() => new Map<number, 'added' | 'modified' | 'deleted'>(changes.value ? [[1, 'modified'], [3, 'added'], [6, 'deleted']] : []));
const blocks = computed<Block[]>(() => (changes.value ? [{ before: 1, key: 'a', lines: [{ text: 'function hello() {', no: 2 }] }, { before: 6, key: 'b', space: 2 }] : []));
const folds = shallowRef<Fold[]>(q.get('fold') === '1' ? [{ from: 20, to: 200 }] : []);
const editor = ref<{ openFind: () => void; goTo: (line: number) => Promise<void> } | null>(null);
</script>

<template>
  <div class="demo">
    <nav>
      <button v-for="(_, k) in DOCS" :key="k" @click="doc = String(k)">{{ k }}</button>
      <label><input v-model="wrap" type="checkbox"> wrap</label>
      <label><input v-model="changes" type="checkbox"> changes</label>
      <label><input v-model="editable" type="checkbox"> edit</label>
      <button @click="editor?.openFind()">find</button>
      <button @click="editor?.goTo(Math.floor(lines.length / 2))">middle</button>
    </nav>
    <main><Editor ref="editor" :lines="lines" :pieces-of="piecesOf" :wrap="wrap" :editable="editable" :marks="marks" :blocks="blocks" :folds="folds" label="demo" @unfold="folds = []" @change="lines = $event" /></main>
  </div>
</template>
