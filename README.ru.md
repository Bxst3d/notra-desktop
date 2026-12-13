# notra

[English](README.md) · **Русский**

<p align="center">
  <img src="docs/screenshots/main.png" width="760" alt="Главное окно notra">
</p>

**notra** — заметки для Windows, в которых рядом лежат свои записи и Saved Messages из Telegram. Мысль, отправленная себе в мессенджер, оказывается в том же списке, что и набранная здесь: не нужно помнить, куда что записал. Бэкенд на Rust (Tauri 2), интерфейс на системном WebView2, около 15 МБ, запуск мгновенный. Всё хранится на диске: аккаунтов, облака и аналитики нет.

## Возможности

- Автосохранение при вводе. Несохранённый текст дописывается на диск при закрытии, переключении заметки и потере фокуса окном.
- Отступы клавишей Tab, Shift+Tab снимает отступ. Выделенный фрагмент из нескольких строк сдвигается целиком.
- Поиск по заголовкам и тексту, закрепление заметок отдельной секцией.
- Telegram: сообщения из Saved Messages попадают в список с коротким заголовком, полный текст открывается в редакторе. Ссылки, включая встроенные в слова, открываются в браузере. Сообщение можно скрыть из списка, в Telegram оно остаётся. Пока идёт синхронизация, список уже показывает кэш.
- Темы «Шоколад» (тёмная) и «Крем» (светлая), либо как в системе.
- Язык интерфейса: русский или английский, по умолчанию как в Windows.
- Настройки: тема, подтверждение при закрытии, запуск вместе с Windows, прокси для Telegram.
- Стеклянные контекстные меню и диалоги поверх Mica.

## Скриншоты

<p align="center">
  <img src="docs/screenshots/light.png" width="330" alt="Светлая тема «Крем»">
  &nbsp;&nbsp;
  <img src="docs/screenshots/settings.png" width="330" alt="Настройки">
</p>
<p align="center">
  <img src="docs/screenshots/telegram.png" width="330" alt="Сообщение из Telegram со ссылкой">
  &nbsp;&nbsp;
  <img src="docs/screenshots/menu.png" width="330" alt="Меню создания по правому клику">
</p>
<p align="center">
  <img src="docs/screenshots/dialog.png" width="420" alt="Диалог удаления">
</p>

## Горячие клавиши

| Клавиши | Действие |
|---|---|
| `Ctrl+N` или `Ctrl+T` | Новая заметка |
| `Ctrl+F` | Перейти к поиску |
| `Ctrl+,` | Настройки |
| `Ctrl+W` | Закрыть приложение с сохранением |
| `Tab` / `Shift+Tab` | Отступ / снять отступ |
| `↑` / `↓` | Переход по списку заметок |
| `Esc` | Закрыть меню, диалог или настройки, очистить поиск |
| `Enter` в диалоге | Подтвердить |

## Установка

Скачайте установщик `notra_<версия>_x64-setup.exe` из [Releases](../../releases). Установка идёт без прав администратора: ярлык появляется в меню «Пуск», деинсталлятор в «Установка и удаление программ». Установщик сам поставит WebView2 Runtime, если его нет в системе.

У установщика нет цифровой подписи, поэтому SmartScreen может показать предупреждение. Нажмите «Подробнее» и «Выполнить в любом случае».

Portable-версия: распакуйте `notra-<версия>-portable.zip` в любое место и запустите `notra.exe`. Данные она так же держит в `%APPDATA%`.

notra рассчитан на Windows 11 x64: стеклянный фон построен на эффекте Mica. Windows 10 не проверялась.

## Telegram

1. Откройте [my.telegram.org](https://my.telegram.org) и создайте приложение в разделе API development tools. Вам выдадут `api_id` и `api_hash`.
2. В notra кликните по пустому месту в списке и выберите «Подключить Telegram».
3. Вставьте `api_id` и `api_hash`, затем введите номер телефона, код из Telegram и облачный пароль, если он установлен.

Каждый пользователь подключается со своим `api_id`. В коде приложения ключей нет.

## Приватность

Заметки, настройки и кэш сообщений лежат в `%APPDATA%\app.notra.desktop` в виде обычного JSON. Сессия Telegram и ключи API хранятся там же и зашифрованы средствами Windows (DPAPI): прочитать их можно только из-под вашей учётной записи на этом компьютере.

Приложение обменивается данными только с серверами Telegram во время синхронизации, напрямую или через заданный прокси. Аналитики и облачной синхронизации нет.

| Файл | Что внутри |
|---|---|
| `notes.json`, `notes.json.bak` | Заметки и копия на одно сохранение назад |
| `settings.json` | Настройки |
| `telegram.json` | Кэш сообщений из Saved Messages |
| `telegram_settings.json` | Прокси, который сработал в прошлый раз |
| `telegram.session.enc`, `telegram_api.enc` | Сессия и ключи Telegram, зашифрованы DPAPI |

Если `notes.json` повреждён, приложение возьмёт копию из `notes.json.bak`, а битый файл сохранит рядом как `notes.corrupt.json`.

## Сборка из исходников

Нужны Rust stable (MSVC) и WebView2 Runtime.

```bash
cd src-tauri
cargo build --release              # бинарь: target/release/notra.exe
cargo test --release               # тесты хранилища, шифрования и разбора Telegram
cargo tauri build --bundles nsis   # установщик, нужен tauri-cli
```

Интерфейс проверяется отдельно, в обычном Chromium: вместо Tauri подставляется заглушка с состоянием, поэтому тесты идут без сборки приложения.

```bash
node tests/ui.test.js              # 13 проверок: список, поиск, меню, темы, языки, диалоги
```

Нужен `playwright` (`npm i -g playwright && npx playwright install chromium`).

`tauri-cli` ставится командой `cargo install tauri-cli --version "^2" --locked`. Иконка перегенерируется утилитой без зависимостей:

```bash
cargo run --manifest-path tools/icongen/Cargo.toml -- src-tauri/icons
```

## Технологии

- [Tauri 2](https://v2.tauri.app/): окно, IPC, хранение. Плагины clipboard-manager и opener.
- [grammers](https://github.com/Lonami/grammers) для MTProto.
- Vanilla HTML/CSS/JS, без сборщиков и npm-зависимостей.
- Шрифты: [Golos Text](https://fonts.google.com/specimen/Golos+Text) для интерфейса и [Fraunces](https://fonts.google.com/specimen/Fraunces) для логотипа, оба SIL OFL (`ui/fonts/OFL.txt`, `ui/fonts/OFL-fraunces.txt`). Логотип в подвале настроек — контуры, вынутые из Fraunces, а не текст.
- Иконка приложения — собственный PNG/ICO-энкодер на std (`tools/icongen`).

## Лицензия

[MIT](LICENSE). Шрифт Golos Text — [SIL OFL](ui/fonts/OFL.txt).
