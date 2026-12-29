# mercurius-editor

[English](README.md) | **Русский** | [中文](README.cn.md)

Просмотрщик и редактор текста клиентских приложений [Меркуриуса](https://github.com/opencck/mercurius): компонент
Vue 3 без других зависимостей.

- В странице — только видимые строки: 20 000 строк открываются и прокручиваются сразу, с переносом и без.
- Своё выделение мышью и клавиатурой, копирование, поиск, переход к строке.
- Пометки у номеров строк, фон строк, текст между строками и свёрнутые места — для показа изменений.
- Скрытые знаки и знаки, меняющие порядок текста, показываются метками с кодами.
- Разметка документа никогда не рисуется; работает при строгой политике безопасности содержимого.

## Использование

```
npm install git+https://github.com/opencck/mercurius-editor.git#<коммит>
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

`piecesOf` даёт куски строки с их классами: подсветка принадлежит приложению. Цвета — переменные `--me-*` из
[editor.css](src/editor.css). Пакет поставляется исходниками, собирает их приложение.

## Разработка

`npm run check` — типы, линтер, тесты. `npm run demo` — страница для просмотра. Референсы при установке не
скачиваются: `git submodule update --init --checkout --depth 1`. Устройство — [BRIEF.md](BRIEF.md).

## Лицензия

MIT
