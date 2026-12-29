# mercurius-editor

**English** | [Русский](README.ru.md) | [中文](README.cn.md)

The text viewer and editor of the [Mercurius](https://github.com/opencck/mercurius) clients: a Vue 3 component without
other dependencies.

- Only the rows on the screen are in the page: 20,000 lines open and scroll at once, with or without wrapping.
- Own selection by mouse and keyboard, copying, search, going to a line.
- Editing with undo, paste as plain text, indents, search and replace; the application keeps the text.
- Marks and words beside the line numbers (who wrote a line), tinted lines, text put in between the lines and folds — for showing changes.
- Hidden characters and those that turn the order of the text around are shown as marks with their codes.
- No markup of a document is ever rendered; works under a strict content security policy.

## Use

```
npm install git+https://github.com/opencck/mercurius-editor.git#<commit>
```

```vue
<script setup lang="ts">
import { Editor, linesOf } from '@opencck/mercurius-editor';
import '@opencck/mercurius-editor/style.css';
</script>

<template>
  <Editor :lines="linesOf(text)" :pieces-of="n => coloured[n]" wrap />
</template>
```

With `editable` the changed lines come with the event `change`; give the same array back in `lines`. `formatOf(text)`
tells the line breaks and the byte order mark, which the lines do not keep.

`piecesOf` gives the pieces of a line with their classes: highlighting belongs to the application. Colours are the
`--me-*` variables of [editor.css](src/editor.css). The package ships its sources; the application builds them.

## Develop

`npm run check` — types, lint, tests. `npm run demo` — a page to look at. The references are not fetched on install:
`git submodule update --init --checkout --depth 1`. How it is made — [BRIEF.md](BRIEF.md) (in Russian).

## License

MIT
