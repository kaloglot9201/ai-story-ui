# Моддинг: справочник

Мод это папка в `mods/` (или один .js файл), которая подключается к программе через объект `App`.
Мод сам по себе ничего не делает: он только добавляет кнопки, оформление, команды и данные.

## Как добавить мод

* В меню ⚙ нажми «+» в ряду вкладок и выбери файлы мода (можно прямо во время игры), либо положи папку в `mods/`.
* Включи мод во вкладке «Моды»: «везде» (работает и на главной) или «в этой сессии».
* Моды сценария копируются в каждую новую сессию. Выключенный мод полностью убирает свои кнопки, стили и обработчики.

## Структура мода

```
mods/my-mod/
  manifest.json
  index.js
  style.css      (необязательно)
```

manifest.json:

```json
{ "id": "my-mod", "name": "Мой мод", "version": "1.0.0", "author": "ты",
  "description": "Что делает мод", "permissions": \["ui", "generate"],
  "js": "index.js", "css": "style.css" }
```

`id`: только a-z, 0-9, дефис и подчёркивание. `permissions` это список для показа пользователю (честное описание того, что мод использует).

Мод из одного файла: начни .js файл комментарием `/\*MOD {"id":"my-mod","name":"Мой мод"} \*/`.

Мод получает полный доступ к странице. Ставь только моды, которым доверяешь.

## Интерфейс сессии

* `App.ui.addTopButton({id, icon, title, onClick})` кнопка в верхней панели. icon: имя встроенной иконки (cube, undo, redo, gear, pencil, spark, trash, home, retry, plus), готовый `<svg>` или текст.
* `App.ui.addBottomButton({label, icon, onClick})` кнопка в нижнем ряду.
* `App.ui.addInputMode({id, label, placeholder, format})` свой режим ввода рядом с Do/Say/Story. `format(text)` возвращает итоговый текст записи (пустая строка отменяет ход).
* `App.ui.addHud({id})` возвращает `{set(text)}`: плашка сверху по центру (счётчики, статусы).
* `App.ui.onRenderEntry((el, entry, i) => {})` оформление или кнопки на каждом абзаце истории.
* `App.ui.addMenuTab({id, title, scope:"session"|"global", render(container)})` своя вкладка в меню ⚙. `render` вызывается при каждом открытии.
* `App.ui.toast(text)`, `App.ui.modal({title, render(container), buttons:\[{label, onClick}]})`, `await App.ui.prompt(title, placeholder)`, `await App.ui.choose(title, \[варианты])`.

## Интерфейс главного меню

* `App.home.addButton({icon, title, onClick})` кнопка рядом с шестерёнкой.
* `App.home.addSection({id, title, render(container)})` свой блок под рядами сессий и сценариев.
Чтобы мод работал на главной, включи его «везде».

## Оформление

* `App.style.add(css)` добавить стили (убираются при выключении мода).
* `App.style.setVars({"--accent": "#f2b35c"})` сменить цвета. Доступны: `--bg --fg --dim --line --pill --hl --sheet --btn --accent --accentfg --fs --ff --lh`.

## Генерация (скрытые запросы)

```js
const text = await App.generate({
  system: "Независимая инструкция для этого запроса",
  prompt: "Что нужно написать",
  includeStory: 2500,   // сколько токенов истории показать (0 или не указывать: не показывать)
  maxTokens: 300, temperature: 0.8, topP: 0.95,
  onChunk: (piece, all) => {},   // необязательно: потоковый вывод
});
```

Запрос не попадает в историю и не зависит от основной инструкции. Если идёт обычная генерация, запрос ждёт своей очереди (локальная модель обрабатывает один запрос за раз).
Пример «ИИ сам пишет и создаёт карточку»: см. `mods/quick-card`.

## Данные

* `App.story.get()` копия записей `\[{t:"user"|"ai", text}]`, `App.story.turns()` число твоих ходов, `App.story.add(t, text)`, `App.story.edit(i, text)`, `App.story.remove(i)`.
* `App.cards.list()`, `App.cards.add({title, type, keys, entry, pinned})`, `App.cards.update(i, patch)`, `App.cards.remove(i)`.
* `App.session.info()` (null на главной), `App.session.get(k)` и `App.session.set(k, v)` для `sys`, `persona`, `note`, `noteDepth`.
* `App.storage.get(key, default, scope)` и `App.storage.set(key, value, scope)`: scope `"session"` (по умолчанию, хранится в сессии) или `"global"`.

## Вспомогательное

* `App.util.tok(text)` грубая оценка числа токенов, `App.util.ctx()` реальный размер контекста модели (учитывает автоматическое уменьшение), `App.util.clone(obj)`, `App.util.sleep(ms)`.

## Настройки мода

Мод описывает свои настройки, а программа сама рисует их во вкладке «Настройки модов» меню ⚙ (кнопка «Настройки мода» есть и на карточке мода во вкладке «Моды»).

```js
App.settings.define({
  title: "Название блока",
  fields: \[
    { key: "show", type: "toggle", label: "Показывать", default: true },
    { key: "size", type: "slider", label: "Размер", default: 20, min: 10, max: 40, step: 1 },
    { key: "mode", type: "select", label: "Режим", default: "a", options: \["a", "b"], scope: "session" },
    { type: "button", label: "Сбросить", onClick: () => App.settings.set("size", 20) },
  ],
});
const size = App.settings.get("size");
App.settings.onChange((key, value) => { /\* применить \*/ });
```

* Типы полей: `toggle`, `slider`, `number`, `text`, `textarea`, `select`, `color`, `button`, `header`, `hint`.
* `scope: "session"` хранит значение в сессии (по умолчанию `"global"`, одно на всю программу). Поля сессии на главной недоступны.
* У поля можно задать `hint` (подсказка под полем) и `onChange(value)`.
* `App.settings.get(key)`, `App.settings.set(key, value)` и `App.settings.onChange(fn)` доступны сразу после `define`.

## События, хуки, команды

* `App.on(event, fn)`: `sessionOpen`, `sessionClose`, `inputSent` `{text}`, `turnStart`, `turnEnd` `{entry}`, `entriesChanged`.
* `App.hook("input" | "context" | "output", fn)`: функция получает текст и возвращает новый. `input` это запись игрока до отправки, `context` текст истории перед отправкой модели, `output` ответ модели до сохранения.
* `App.commands.add("/roll", (args) => {...})`: срабатывает, когда ввод начинается с этой команды (в историю не попадает).

## Ошибки

Ошибка в моде не ломает программу: она показывается уведомлением и пишется в консоль браузера (F12).

## Готовые примеры

`mods/turn-counter` (HUD со счётчиком ходов), `mods/quick-card` (кнопка и скрытая генерация карточки), `mods/amber-theme` (оформление), `mods/\_template` (заготовка для нового мода).

