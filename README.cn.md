# mercurius-editor

[English](README.md) | [Русский](README.ru.md) | **中文**

[Mercurius](https://github.com/opencck/mercurius) 客户端的文本查看器和编辑器：一个除 Vue 3 外没有其他依赖的组件。

- 页面中只有屏幕上可见的行：20,000 行可立即打开并滚动，支持自动换行。
- 自有的鼠标和键盘选择、复制、搜索、跳转到指定行。
- 可编辑：撤销、以纯文本粘贴、缩进、查找与替换；文本由应用保存。
- 行号旁的标记和文字（某行由谁编写）、行底色、行间插入的文本以及折叠——用于显示更改。
- 隐藏字符和改变文本顺序的字符会显示为带代码的标记。
- 从不渲染文档中的标记；可在严格的内容安全策略下工作。

## 使用

```
npm install git+https://github.com/opencck/mercurius-editor.git#<提交>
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

启用 `editable` 后，修改后的行通过 `change` 事件给出，请将同一数组传回 `lines`。`formatOf(text)` 给出换行符和字节顺序标记，行数组不保存它们。

`piecesOf` 返回一行的各个片段及其类名：语法高亮由应用负责。颜色是 [editor.css](src/editor.css) 中的 `--me-*` 变量。
软件包以源码形式提供，由应用构建。

## 开发

`npm run check` — 类型、代码检查、测试。`npm run demo` — 演示页面。安装时不会下载参考仓库：
`git submodule update --init --checkout --depth 1`。实现说明见 [BRIEF.md](BRIEF.md)（俄文）。

## 许可证

MIT
