# references/ — референсы редактора

Репозитории-первоисточники, подключённые сабмодулями с `update = none`. Правила — как у
[индекса основного репозитория](https://github.com/opencck/mercurius/blob/master/references/README.md): версия —
коммит сабмодуля, конспект привязан к версии, обновление — запись в журнал. Конспект лежит в основном репозитории
(`docs/notes/codemirror.md`); ссылки из кода — от корня основного репозитория:
`ref: clients/ui/packages/editor/references/<репо>/<файл>@<коммит>:L<от>-L<до>`.

Получить: `git submodule update --init --checkout --depth 1`.

## Зафиксированные версии

| Репозиторий | Путь | Версия | Коммит | Дата коммита | Проверено | Конспект |
|---|---|---|---|---|---|---|
| [codemirror/view](https://github.com/codemirror/view) | [codemirror-view/](codemirror-view/) | 6.41.0 | `fbff59b` | 2026-04-15 | 2026-12-29 | `docs/notes/codemirror.md` |
| [codemirror/state](https://github.com/codemirror/state) | [codemirror-state/](codemirror-state/) | 6.6.0 | `9c80127` | 2026-04-15 | 2026-12-29 | `docs/notes/codemirror.md` |
| [codemirror/commands](https://github.com/codemirror/commands) | [codemirror-commands/](codemirror-commands/) | 6.10.3 | `5b9bac9` | 2026-04-15 | 2026-12-29 | `docs/notes/codemirror.md` |
| [codemirror/merge](https://github.com/codemirror/merge) | [codemirror-merge/](codemirror-merge/) | 6.12.1 | `3bc2693` | 2026-04-15 | 2026-12-29 | `docs/notes/codemirror.md` |

## Журнал изменений

Новые записи — сверху.

### 2026-12-29 — codemirror view, state, commands, merge: добавлены

- MIT, © Marijn Haverbeke и участники. Образец показа строк, выделения, ввода, истории правок и сравнения. Берём
  приёмы, код не копируем; пакетом не ставим.
