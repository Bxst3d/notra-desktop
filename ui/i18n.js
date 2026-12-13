// Локализация интерфейса. Русский и английский, выбор — в настройках, по умолчанию язык системы.
// Статика в разметке помечена data-i18n / data-i18n-ph / data-i18n-title / data-i18n-aria,
// строки из скрипта берутся через t(). Склонения — Intl.PluralRules, даты — Intl.DateTimeFormat.

const I18N = {
  ru: {
    'win.close': 'Закрыть окно',
    'win.min': 'Свернуть окно',
    'win.max': 'Развернуть окно',

    'search.ph': 'Поиск',
    'search.aria': 'Поиск заметок',

    'btn.pin': 'Закрепить',
    'btn.pin.aria': 'Закрепить заметку',
    'btn.delete': 'Удалить заметку',
    'btn.new': 'Новая заметка',
    'btn.new.title': 'Новая заметка (Ctrl+N)',
    'btn.settings': 'Настройки',
    'btn.settings.title': 'Настройки (Ctrl+,)',

    'list.aria': 'Список заметок',
    'list.pinned': 'Закреплённые',
    'list.empty.search': 'Ничего не найдено',
    'list.empty.none': 'Нет заметок',

    'editor.title.ph': 'Заголовок',
    'editor.title.aria': 'Заголовок заметки',
    'editor.body.ph': 'Начните писать…',
    'editor.body.aria': 'Текст заметки',
    'editor.empty.title': 'Заметка не выбрана',
    'editor.empty.text': 'Выберите заметку слева или создайте новую',

    'note.untitled': 'Новая заметка',
    'note.media': '[медиа]',

    'settings.title': 'Настройки',
    'settings.appearance': 'Внешний вид',
    'settings.language': 'Язык',
    'settings.behavior': 'Поведение',
    'theme.dark': 'Шоколад',
    'theme.light': 'Крем',
    'theme.system': 'Система',
    'lang.system': 'Система',
    'lang.ru': 'Русский',
    'lang.en': 'English',
    'set.confirm': 'Подтверждать закрытие',
    'set.autostart': 'Запускать вместе с Windows',
    'set.proxy': 'Прокси',
    'set.proxy.sub': 'Пусто — подберётся автоматически',
    'set.proxy.aria': 'Прокси для Telegram',
    'set.disconnect': 'Отключить',
    'tg.state.connected': 'Подключено · {n}',
    'tg.state.cached': '{n} из кэша, нет связи',
    'tg.state.none': 'Не подключено',

    'tg.status.syncing': 'Telegram · синхронизация…',
    'tg.status.updated': 'Telegram · обновлено',
    'tg.status.error': 'Telegram · ошибка обновления',
    'tg.status.linkok': 'Telegram · ссылка открыта',
    'tg.status.linkfail': 'Telegram · не удалось открыть ссылку',
    'tg.status.loading': 'Telegram · загрузка…',
    'tg.refresh.title': 'Обновить',
    'tg.refresh.aria': 'Обновить Telegram',

    'ctx.cut': 'Вырезать',
    'ctx.copy': 'Копировать',
    'ctx.paste': 'Вставить',
    'ctx.selectall': 'Выделить всё',
    'ctx.copytext': 'Копировать текст',
    'ctx.copyasnote': 'Создать копию как заметку',
    'ctx.hide': 'Скрыть из списка',
    'ctx.openlink': 'Открыть ссылку',
    'ctx.openlinks': 'Открыть все ссылки ({n})',
    'ctx.pin': 'Закрепить',
    'ctx.unpin': 'Открепить',
    'ctx.delete': 'Удалить',
    'ctx.create': 'Создать',
    'ctx.pastebuffer': 'Вставить из буфера',
    'ctx.refresh': 'Обновить Telegram',
    'ctx.connect': 'Подключить Telegram',
    'ctx.settings': 'Настройки',

    'dlg.delete.title': 'Удалить заметку?',
    'dlg.delete.text': '«{title}» будет удалена безвозвратно.',
    'dlg.delete.text.plain': 'Заметка будет удалена безвозвратно.',
    'dlg.cancel': 'Отмена',
    'dlg.delete': 'Удалить',
    'dlg.close.title': 'Закрыть notra?',
    'dlg.close.text': 'Окно закроется. Все заметки уже сохранены.',
    'dlg.close': 'Закрыть',

    'tg.connect.title': 'Подключить Telegram',
    'tg.connect.sub': 'Saved Messages появятся отдельной секцией в списке',
    'tg.api.hint': 'Возьмите на my.telegram.org → API development tools. Хранится локально.',
    'tg.phone.ph': '+7 900 000-00-00',
    'tg.phone.hint': 'Код подтверждения придёт в Telegram',
    'tg.code.ph': 'Код из Telegram',
    'tg.password.ph': 'Облачный пароль (2FA)',
    'tg.login.title': 'Вход в Telegram',
    'tg.code.title': 'Код подтверждения',
    'tg.password.title': 'Облачный пароль',
    'tg.next': 'Далее',
    'tg.send': 'Отправить код',
    'tg.save': 'Сохранить',
    'tg.hint': 'Подсказка: {hint}',
    'tg.err.password': 'Неверный пароль',

    'date.today': 'Сегодня {time}',
    'date.yesterday': 'Вчера {time}',

    'tg.count': { one: 'сообщение', few: 'сообщения', many: 'сообщений', other: 'сообщений' },
  },

  en: {
    'win.close': 'Close window',
    'win.min': 'Minimize window',
    'win.max': 'Maximize window',

    'search.ph': 'Search',
    'search.aria': 'Search notes',

    'btn.pin': 'Pin',
    'btn.pin.aria': 'Pin note',
    'btn.delete': 'Delete note',
    'btn.new': 'New note',
    'btn.new.title': 'New note (Ctrl+N)',
    'btn.settings': 'Settings',
    'btn.settings.title': 'Settings (Ctrl+,)',

    'list.aria': 'List of notes',
    'list.pinned': 'Pinned',
    'list.empty.search': 'Nothing found',
    'list.empty.none': 'No notes',

    'editor.title.ph': 'Title',
    'editor.title.aria': 'Note title',
    'editor.body.ph': 'Start typing…',
    'editor.body.aria': 'Note text',
    'editor.empty.title': 'No note selected',
    'editor.empty.text': 'Pick a note on the left or create a new one',

    'note.untitled': 'New note',
    'note.media': '[media]',

    'settings.title': 'Settings',
    'settings.appearance': 'Appearance',
    'settings.language': 'Language',
    'settings.behavior': 'Behaviour',
    'theme.dark': 'Chocolate',
    'theme.light': 'Cream',
    'theme.system': 'System',
    'lang.system': 'System',
    'lang.ru': 'Русский',
    'lang.en': 'English',
    'set.confirm': 'Confirm closing',
    'set.autostart': 'Start with Windows',
    'set.proxy': 'Proxy',
    'set.proxy.sub': 'Empty — picked automatically',
    'set.proxy.aria': 'Telegram proxy',
    'set.disconnect': 'Disconnect',
    'tg.state.connected': 'Connected · {n}',
    'tg.state.cached': '{n} from cache, no connection',
    'tg.state.none': 'Not connected',

    'tg.status.syncing': 'Telegram · syncing…',
    'tg.status.updated': 'Telegram · up to date',
    'tg.status.error': 'Telegram · update failed',
    'tg.status.linkok': 'Telegram · link opened',
    'tg.status.linkfail': 'Telegram · could not open the link',
    'tg.status.loading': 'Telegram · loading…',
    'tg.refresh.title': 'Refresh',
    'tg.refresh.aria': 'Refresh Telegram',

    'ctx.cut': 'Cut',
    'ctx.copy': 'Copy',
    'ctx.paste': 'Paste',
    'ctx.selectall': 'Select all',
    'ctx.copytext': 'Copy text',
    'ctx.copyasnote': 'Copy as a note',
    'ctx.hide': 'Hide from list',
    'ctx.openlink': 'Open link',
    'ctx.openlinks': 'Open all links ({n})',
    'ctx.pin': 'Pin',
    'ctx.unpin': 'Unpin',
    'ctx.delete': 'Delete',
    'ctx.create': 'New note',
    'ctx.pastebuffer': 'Paste from clipboard',
    'ctx.refresh': 'Refresh Telegram',
    'ctx.connect': 'Connect Telegram',
    'ctx.settings': 'Settings',

    'dlg.delete.title': 'Delete this note?',
    'dlg.delete.text': '“{title}” will be deleted permanently.',
    'dlg.delete.text.plain': 'The note will be deleted permanently.',
    'dlg.cancel': 'Cancel',
    'dlg.delete': 'Delete',
    'dlg.close.title': 'Close notra?',
    'dlg.close.text': 'The window will close. Every note is already saved.',
    'dlg.close': 'Close',

    'tg.connect.title': 'Connect Telegram',
    'tg.connect.sub': 'Saved Messages will show up as a separate section',
    'tg.api.hint': 'Get it at my.telegram.org → API development tools. Stored locally.',
    'tg.phone.ph': '+1 555 000-0000',
    'tg.phone.hint': 'The confirmation code arrives in Telegram',
    'tg.code.ph': 'Code from Telegram',
    'tg.password.ph': 'Cloud password (2FA)',
    'tg.login.title': 'Sign in to Telegram',
    'tg.code.title': 'Confirmation code',
    'tg.password.title': 'Cloud password',
    'tg.next': 'Next',
    'tg.send': 'Send code',
    'tg.save': 'Save',
    'tg.hint': 'Hint: {hint}',
    'tg.err.password': 'Wrong password',

    'date.today': 'Today {time}',
    'date.yesterday': 'Yesterday {time}',

    'tg.count': { one: 'message', other: 'messages' },
  },
};

const LANG_KEY = 'notra.lang';
let LANG = 'ru';

function resolveLang(pref) {
  if (pref === 'ru' || pref === 'en') return pref;
  return (navigator.language || 'ru').toLowerCase().startsWith('ru') ? 'ru' : 'en';
}

function t(key, vars) {
  const dict = I18N[LANG] || I18N.ru;
  let s = dict[key];
  if (s === undefined) s = I18N.ru[key];
  if (s === undefined) return key;
  if (typeof s !== 'string') return s;
  if (vars) for (const k of Object.keys(vars)) s = s.split('{' + k + '}').join(vars[k]);
  return s;
}

function plural(n, key) {
  const rule = new Intl.PluralRules(LANG).select(n);
  const forms = I18N[LANG][key] || I18N.ru[key] || {};
  return n + ' ' + (forms[rule] || forms.other || '');
}

function locale() {
  return LANG === 'ru' ? 'ru-RU' : 'en-US';
}

function applyStatic() {
  for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
  for (const el of document.querySelectorAll('[data-i18n-ph]')) el.placeholder = t(el.dataset.i18nPh);
  for (const el of document.querySelectorAll('[data-i18n-title]')) el.title = t(el.dataset.i18nTitle);
  for (const el of document.querySelectorAll('[data-i18n-aria]')) el.setAttribute('aria-label', t(el.dataset.i18nAria));
}

function setLang(pref) {
  LANG = resolveLang(pref);
  document.documentElement.lang = LANG;
  try {
    localStorage.setItem(LANG_KEY, LANG);
  } catch (_) {}
  applyStatic();
}

// до загрузки настроек язык берём из localStorage или из системы, чтобы не мигало
setLang(localStorage.getItem(LANG_KEY) || 'system');
document.addEventListener('DOMContentLoaded', applyStatic);
