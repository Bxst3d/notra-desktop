// Интерфейсные тесты: настоящий ui/ в Chromium, вместо Tauri — заглушка с состоянием.
// Запуск: node tests/ui.test.js   (нужен playwright, глобально или в %APPDATA%\npm)
// Код возврата 1, если хоть одна проверка провалилась.

const path = require('path');

let chromium;
try {
  ({ chromium } = require('playwright'));
} catch (_) {
  ({ chromium } = require(path.join(process.env.APPDATA || '', 'npm', 'node_modules', 'playwright')));
}

const UI = 'file:///' + path.resolve(__dirname, '..', 'ui', 'index.html').replace(/\\/g, '/');

// Состояние живёт в странице: заглушка повторяет контракт команд из src-tauri.
function stub() {
  const S = (window.__state = {
    notes: [
      { id: '1', title: 'Groceries', body: 'milk, bread', created: 1765500000000, updated: 1765500000000, pinned: false },
      { id: '2', title: 'Ideas', body: 'rewrite the search', created: 1765490000000, updated: 1765490000000, pinned: false },
    ],
    settings: { theme: 'dark', confirm_close: true, autostart: false, proxy: '', close_to_tray: false, keys: { new: 'Ctrl+N', search: 'Ctrl+F', pin: 'Ctrl+P', delete: 'Ctrl+Delete', settings: 'Ctrl+,', capture: 'Ctrl+Alt+N' } },
    calls: [],
    seq: 2,
  });
  const copy = (x) => JSON.parse(JSON.stringify(x));

  window.__TAURI__ = {
    core: {
      invoke: async (cmd, args) => {
        S.calls.push({ cmd, args });
        switch (cmd) {
          case 'list_notes':
            return copy(S.notes);
          case 'get_settings':
            return copy(S.settings);
          case 'set_settings':
            S.settings = copy(args.s);
            return copy(S.settings);
          case 'create_note': {
            S.seq += 1;
            const n = { id: String(S.seq), title: '', body: '', created: Date.now(), updated: Date.now(), pinned: false };
            S.notes.unshift(n);
            return copy(n);
          }
          case 'save_note': {
            const n = S.notes.find((x) => x.id === args.id);
            if (n) Object.assign(n, { title: args.title, body: args.body, updated: Date.now() });
            return n ? copy(n) : null;
          }
          case 'plugin:opener|open_url':
            window.__opened = args.url;
            return null;
          case 'delete_note':
            S.notes = S.notes.filter((x) => x.id !== args.id);
            return null;
          case 'restore_note': {
            const n = args.note;
            if (!S.notes.some((x) => x.id === n.id)) S.notes.push(n);
            return copy(S.notes);
          }
          case 'toggle_pin': {
            const n = S.notes.find((x) => x.id === args.id);
            if (n) n.pinned = !n.pinned;
            return n ? copy(n) : null;
          }
          case 'tg_cached':
            return { notes: [], set_up: false };
          case 'tg_status':
            return { connected: false };
          case 'plugin:clipboard-manager|read_text':
            return '';
          default:
            return null;
        }
      },
    },
    window: {
      getCurrentWindow: () => ({
        setTheme: (t) => {
          S.calls.push({ cmd: 'setTheme', args: t });
          return Promise.resolve();
        },
        setTitle() {},
        close() {},
        minimize() {},
        toggleMaximize() {},
        onCloseRequested: async () => () => {},
      }),
    },
    app: { getVersion: async () => '1.5.0' },
  };
}

const results = [];
function check(name, pass, detail) {
  results.push({ name, pass: !!pass, detail });
}

const CAPTURE_UI = UI.replace(/index\.html$/, 'capture.html');

// Заглушка окна захвата: запоминаем, что ушло в quick_note и сколько раз окно пряталось.
function stubCapture() {
  window.__saved = [];
  window.__hidden = 0;
  window.__fail = false;
  window.__TAURI__ = {
    core: {
      invoke: async (cmd, args) => {
        if (cmd === 'quick_note') {
          if (window.__fail) throw new Error('disk');
          window.__saved.push(args.body);
          return null;
        }
        return null;
      },
    },
    window: {
      getCurrentWindow: () => ({
        hide: async () => {
          window.__hidden += 1;
        },
        show: async () => {},
        setFocus: async () => {},
      }),
    },
    event: { listen: async () => () => {} },
    app: { getVersion: async () => '1.6.0' },
  };
}

async function withCapture(browser, fn) {
  const page = await browser.newPage({ viewport: { width: 520, height: 186 } });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(stubCapture);
  await page.goto(CAPTURE_UI);
  await page.waitForTimeout(120);
  try {
    await fn(page, errors);
  } finally {
    await page.close();
  }
}

async function withPage(browser, fn) {
  const page = await browser.newPage({ viewport: { width: 1100, height: 700 } });
  page.setDefaultTimeout(5000);   // сломанное приложение должно падать быстро, а не через 30 секунд
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.addInitScript(stub);
  await page.goto(UI);
  await page.waitForSelector('.note-item');
  try {
    await fn(page, errors);
  } finally {
    await page.close();
  }
}

(async () => {
  const browser = await chromium.launch();

  await withPage(browser, async (p, errors) => {
    const count = await p.locator('.note-item').count();
    const selected = await p.locator('.note-item.selected').count();
    const title = await p.inputValue('#note-title');
    check('список: две заметки, первая открыта', count === 2 && selected === 1 && title === 'Groceries', { count, selected, title });
    check('старт без ошибок в консоли', errors.length === 0, errors.join(' | '));
  });

  await withPage(browser, async (p) => {
    await p.fill('#search', 'Ideas');
    await p.waitForTimeout(120);
    const filtered = await p.locator('.note-item').count();
    const first = await p.locator('.note-item .n-title').first().textContent();
    await p.fill('#search', '');
    await p.waitForTimeout(120);
    const back = await p.locator('.note-item').count();
    check('поиск фильтрует и очищается', filtered === 1 && first === 'Ideas' && back === 2, { filtered, first, back });
  });

  await withPage(browser, async (p) => {
    await p.click('#note-body');
    await p.keyboard.press('Control+n');
    await p.waitForTimeout(150);
    const count = await p.locator('.note-item').count();
    const focused = await p.evaluate(() => document.activeElement.id);
    check('Ctrl+N создаёт заметку и ставит курсор в заголовок', count === 3 && focused === 'note-title', { count, focused });
  });

  await withPage(browser, async (p) => {
    await p.click('#btn-pin');
    await p.waitForTimeout(150);
    const section = await p.locator('.list-section').first().textContent().catch(() => '');
    const pinned = await p.evaluate(() => window.__state.notes.find((n) => n.id === '1').pinned);
    check('закреп уводит заметку в раздел Pinned', pinned === true && section === 'Pinned', { pinned, section });
  });

  await withCapture(browser, async (p) => {
    // поле в фокусе сразу, Enter сохраняет обрезанный текст и прячет окно
    const focused = await p.evaluate(() => document.activeElement && document.activeElement.id);
    await p.fill('#cap', '  купить кофе  ');
    await p.keyboard.press('Enter');
    await p.waitForTimeout(200);
    const res = await p.evaluate(() => ({ saved: window.__saved, hidden: window.__hidden, text: document.getElementById('cap').value }));
    check(
      'захват: фокус в поле, Enter сохраняет и прячет',
      focused === 'cap' && res.saved.length === 1 && res.saved[0] === 'купить кофе' && res.hidden === 1 && res.text === '',
      { focused, res }
    );
  });

  await withCapture(browser, async (p) => {
    // пустое поле ничего не создаёт, но окно закрывается
    await p.fill('#cap', '   ');
    await p.keyboard.press('Enter');
    await p.waitForTimeout(200);
    const res = await p.evaluate(() => ({ saved: window.__saved.length, hidden: window.__hidden }));
    check('захват: пустое поле не создаёт заметку', res.saved === 0 && res.hidden === 1, res);
  });

  await withCapture(browser, async (p) => {
    // Esc закрывает и очищает, Shift+Enter переносит строку вместо сохранения
    await p.fill('#cap', 'черновик');
    await p.keyboard.press('Escape');
    await p.waitForTimeout(150);
    const esc = await p.evaluate(() => ({ saved: window.__saved.length, hidden: window.__hidden, text: document.getElementById('cap').value }));

    await p.fill('#cap', 'первая');
    await p.keyboard.press('Shift+Enter');
    await p.keyboard.type('вторая');
    await p.waitForTimeout(150);
    const shift = await p.evaluate(() => ({ saved: window.__saved.length, text: document.getElementById('cap').value }));
    check(
      'захват: Esc закрывает, Shift+Enter переносит строку',
      esc.saved === 0 && esc.hidden === 1 && esc.text === '' && shift.saved === 0 && shift.text === 'первая\nвторая',
      { esc, shift }
    );
  });

  await withCapture(browser, async (p) => {
    // сбой записи не теряет текст и не закрывает окно
    await p.evaluate(() => {
      window.__fail = true;
    });
    await p.fill('#cap', 'важное');
    await p.keyboard.press('Enter');
    await p.waitForTimeout(200);
    const res = await p.evaluate(() => ({
      hidden: window.__hidden,
      text: document.getElementById('cap').value,
      hint: document.getElementById('cap-hint').textContent,
    }));
    check('захват: при сбое текст остаётся, окно открыто', res.hidden === 0 && res.text === 'важное' && /Could not save/.test(res.hint), res);
  });

  await withCapture(browser, async (p) => {
    // крестик закрывает, системное меню подавлено
    const menuPrevented = await p.evaluate(() => {
      const e = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
      document.getElementById('cap').dispatchEvent(e);
      return e.defaultPrevented;
    });
    await p.click('#cap-close');
    await p.waitForTimeout(150);
    const hidden = await p.evaluate(() => window.__hidden);
    check('захват: крестик закрывает, системного меню нет', menuPrevented && hidden === 1, { menuPrevented, hidden });
  });

  await withPage(browser, async (p) => {
    // удаление сразу, без диалога, с плашкой и отменой
    const before = await p.locator('.note-item').count();
    await p.click('#btn-delete');
    await p.waitForTimeout(250);
    const gone = await p.locator('.note-item').count();
    const toastOn = await p.evaluate(() => {
      const t = document.getElementById('toast');
      return !t.hidden && t.classList.contains('on');
    });
    const dialogGone = await p.evaluate(() => document.getElementById('modal-overlay').hidden);
    await p.click('#toast-undo');
    await p.waitForTimeout(300);
    const back = await p.locator('.note-item').count();
    check(
      'удаление сразу и отменяется плашкой',
      before === 2 && gone === 1 && toastOn && dialogGone && back === 2,
      { before, gone, toastOn, dialogGone, back }
    );
  });

  await withPage(browser, async (p) => {
    // сочетание из настроек реально удаляет заметку
    await p.evaluate(() => {
      document.getElementById('note-body').focus();
    });
    await p.keyboard.press('Control+Delete');
    await p.waitForTimeout(250);
    const gone = await p.locator('.note-item').count();
    check('Ctrl+Delete удаляет заметку', gone === 1, { gone });
  });

  await withPage(browser, async (p) => {
    // вкладка сочетаний: строки подписаны, смена сохраняется
    await p.click('#btn-settings');
    await p.waitForTimeout(200);
    const rows = await p.evaluate(() =>
      [...document.querySelectorAll('#keys-list .key-row')].map((r) => r.querySelector('.set-label').textContent)
    );
    const before = await p.evaluate(() => document.querySelector('#keys-list .key-chip').textContent);
    await p.click('#keys-list .key-chip');
    await p.keyboard.press('Control+Shift+J');
    await p.waitForTimeout(250);
    const after = await p.evaluate(() => ({
      chip: document.querySelector('#keys-list .key-chip').textContent,
      saved: window.__state.settings.keys.new,
    }));
    check(
      'сочетания подписаны и меняются',
      rows.length === 6 && before === 'Ctrl+N' && after.chip === 'Ctrl+Shift+J' && after.saved === 'Ctrl+Shift+J',
      { rows, before, after }
    );
  });

  await withPage(browser, async (p) => {
    await p.click('#pane-list', { button: 'right', position: { x: 100, y: 300 } });
    await p.waitForSelector('.ctx-menu');
    const labels = await p.locator('.ctx-item').allTextContents();
    const hints = await p.locator('.ctx-kbd').count();
    const inside = await p.evaluate(() => {
      const r = document.querySelector('.ctx-menu').getBoundingClientRect();
      return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight;
    });
    check(
      'меню по правому клику: четыре строки без подсказок клавиш',
      labels.length === 4 && hints === 0 && inside &&
        labels.join('|') === 'New note|Paste from clipboard|Connect Telegram|Settings',
      { labels, hints, inside }
    );
  });

  await withPage(browser, async (p) => {
    await p.click('#btn-settings');
    await p.waitForTimeout(150);
    const visible = await p.evaluate(() => !document.getElementById('settings').hidden);
    const version = await p.textContent('#app-version');
    const mark = await p.locator('.brand-word').count();
    const idx = await p.evaluate(() => document.getElementById('seg-theme').style.getPropertyValue('--i'));
    check('настройки: версия, знак, тема на месте', visible && version === '1.5.0' && mark === 1 && idx === '0', {
      visible,
      version,
      mark,
      idx,
    });

    await p.click('.seg-btn[data-value="light"]');
    await p.waitForTimeout(200);
    const theme = await p.evaluate(() => document.documentElement.dataset.theme);
    const saved = await p.evaluate(() => window.__state.settings.theme);
    const windowTheme = await p.evaluate(() => window.__state.calls.filter((c) => c.cmd === 'setTheme').pop().args);
    check('переключение темы сохраняется и уходит в окно', theme === 'light' && saved === 'light' && windowTheme === 'light', {
      theme,
      saved,
      windowTheme,
    });

    await p.keyboard.press('Escape');
    await p.waitForTimeout(150);
    const closed = await p.evaluate(() => document.getElementById('settings').hidden);
    check('Escape закрывает настройки', closed === true, { closed });
  });

  await withPage(browser, async (p) => {
    await p.click('#pane-list', { position: { x: 100, y: 400 } });
    await p.keyboard.press('ArrowDown');
    await p.waitForTimeout(150);
    const second = await p.inputValue('#note-title');
    await p.keyboard.press('ArrowUp');
    await p.waitForTimeout(150);
    const first = await p.inputValue('#note-title');
    check('стрелки ходят по списку', second === 'Ideas' && first === 'Groceries', { second, first });
  });

  await withPage(browser, async (p) => {
    await p.fill('#search', 'Ideas');
    await p.waitForTimeout(120);
    await p.keyboard.press('Escape');
    await p.waitForTimeout(150);
    const value = await p.inputValue('#search');
    const count = await p.locator('.note-item').count();
    check('Escape очищает поиск и возвращает список', value === '' && count === 2, { value, count });
  });

  await withPage(browser, async (p) => {
    await p.click('#note-body');
    await p.keyboard.press('End');
    await p.keyboard.press('Tab');
    await p.waitForTimeout(120);
    const body = await p.evaluate(() => document.getElementById('note-body').innerText);
    // отступ — символ табуляции: так он одинаково работает в начале и в середине строки
    check('Tab делает отступ в тексте', body.includes('\t'), { body: JSON.stringify(body) });
  });

  await withPage(browser, async (p) => {
    // жирность через выделение и панель над ним
    await p.evaluate(() => {
      const el = document.getElementById('note-body');
      el.focus();
      const range = document.createRange();
      range.selectNodeContents(el.firstChild);
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    });
    await p.waitForTimeout(150);
    const barOn = await p.evaluate(() => document.getElementById('fmt-bar').classList.contains('on'));
    await p.click('#fmt-bar [data-cmd="bold"]');
    await p.waitForTimeout(150);
    const bold = await p.evaluate(() => !!document.querySelector('#note-body b, #note-body strong'));
    check('выделение вызывает панель, жирность ставится', barOn && bold, { barOn, bold });
  });

  await withPage(browser, async (p) => {
    // кружок задачи: толстая рамка и никакого роста геометрии при наведении
    await p.evaluate(() => {
      const el = document.getElementById('note-body');
      el.focus();
      const range = document.createRange();
      range.selectNodeContents(el.firstChild);
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    });
    await p.waitForTimeout(150);
    await p.click('#fmt-bar [data-cmd="task"]');
    await p.waitForTimeout(250);
    await p.hover('#note-body .task .box');
    await p.waitForTimeout(300);
    const hov = await p.evaluate(() => {
      const cs = getComputedStyle(document.querySelector('#note-body .task .box'));
      return { border: cs.borderTopWidth, transform: cs.transform, overflow: cs.overflow };
    });
    check('кружок толстый и не растёт при наведении', hov.border === '2px' && hov.transform === 'none', hov);

    // выполненную задачу нельзя править и в ней не мигает каретка
    await p.click('#note-body .task .box');
    await p.waitForTimeout(300);
    const before = await p.evaluate(() => document.querySelector('#note-body .task .txt').textContent);
    await p.click('#note-body .task.done .txt');
    await p.keyboard.type('ZZZ');
    await p.waitForTimeout(200);
    const lock = await p.evaluate(() => {
      const task = document.querySelector('#note-body .task.done');
      return {
        editable: task.getAttribute('contenteditable'),
        text: task.querySelector('.txt').textContent,
        caret: getComputedStyle(task).caretColor,
      };
    });
    check(
      'выполненная задача не редактируется',
      lock.editable === 'false' && lock.text === before && !lock.text.includes('ZZZ') && lock.caret === 'rgba(0, 0, 0, 0)',
      { before, lock }
    );
  });

  await withPage(browser, async (p) => {
    // пустая заметка: текст лежит прямо в редакторе, без блока — задача всё равно должна встать
    await p.evaluate(() => {
      document.getElementById('note-body').innerHTML = '';
    });
    await p.click('#note-body');
    await p.keyboard.type('пустая заметка');
    await p.waitForTimeout(150);
    await p.keyboard.press('Control+a');
    await p.waitForTimeout(200);
    await p.click('#fmt-bar [data-cmd="task"]');
    await p.waitForTimeout(250);
    const res = await p.evaluate(() => {
      const task = document.querySelector('#note-body .task');
      return {
        count: document.querySelectorAll('#note-body .task').length,
        text: task ? (task.querySelector('.txt') || {}).textContent : null,
      };
    });
    check('задача ставится и в пустой заметке, где текст без блока', res.count === 1 && res.text === 'пустая заметка', res);
  });

  await withPage(browser, async (p) => {
    // Enter внутри задачи: круг остаётся за этой строкой, дальше обычный абзац
    await p.evaluate(() => {
      const el = document.getElementById('note-body');
      el.focus();
      const range = document.createRange();
      range.selectNodeContents(el.firstChild);
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    });
    await p.waitForTimeout(150);
    await p.click('#fmt-bar [data-cmd="task"]');
    await p.waitForTimeout(200);
    await p.click('#note-body .task .txt');
    await p.keyboard.press('End');
    await p.keyboard.press('Enter');
    await p.keyboard.type('обычная строка');
    await p.waitForTimeout(250);
    const res = await p.evaluate(() => {
      const tasks = [...document.querySelectorAll('#note-body .task')];
      const kids = [...document.getElementById('note-body').children];
      const last = kids[kids.length - 1];
      return {
        tasks: tasks.length,
        taskText: tasks[0] ? tasks[0].querySelector('.txt').textContent : null,
        lastTag: last ? last.tagName : null,
        lastTask: last ? last.classList.contains('task') : null,
        lastText: last ? last.textContent.replace(/\u200b/g, '') : null,
      };
    });
    check(
      'Enter закрывает задачу: следующая строка без кружка',
      res.tasks === 1 &&
        res.taskText === 'milk, bread' &&
        res.lastTag === 'DIV' &&
        res.lastTask === false &&
        res.lastText === 'обычная строка',
      res
    );
  });

  await withPage(browser, async (p) => {
    // после превращения строки в задачу курсор стоит в конце текста, а не палкой у кружка
    await p.evaluate(() => {
      document.getElementById('note-body').innerHTML = '<div>вфывыфв</div>';
      const el = document.getElementById('note-body');
      el.focus();
      const r = document.createRange();
      r.selectNodeContents(el.firstChild);
      const s = getSelection();
      s.removeAllRanges();
      s.addRange(r);
    });
    await p.waitForTimeout(150);
    await p.click('#fmt-bar [data-cmd="task"]');
    await p.waitForTimeout(250);
    const caret = await p.evaluate(() => {
      const s = getSelection();
      const n = s.anchorNode;
      const host = n && (n.nodeType === 1 ? n : n.parentElement);
      const txt = document.querySelector('#note-body .task .txt');
      return {
        host: host && host.className,
        offset: s.anchorOffset,
        length: n && n.textContent ? n.textContent.replace(/\u200b/g, '').length : -1,
        inText: !!(txt && host && txt.contains(host)),
      };
    });
    check('курсор после задачи стоит в конце текста', caret.inText && caret.offset === caret.length && caret.length > 0, caret);
  });

  await withPage(browser, async (p) => {
    // каретку в саму задачу не пускаем: текст не может уйти перед кружком
    await p.evaluate(() => {
      document.getElementById('note-body').innerHTML =
        '<div class="task"><span class="box"></span><span class="txt">вфыв</span></div>';
      const el = document.getElementById('note-body');
      el.focus();
      const task = el.querySelector('.task');
      const r = document.createRange();
      r.setStart(task, 0);
      r.collapse(true);
      const s = getSelection();
      s.removeAllRanges();
      s.addRange(r);
    });
    await p.waitForTimeout(200);
    await p.keyboard.type('X');
    await p.waitForTimeout(200);
    const res = await p.evaluate(() => {
      const task = document.querySelector('#note-body .task');
      return {
        firstChild: task.firstChild && task.firstChild.className,
        text: task.querySelector('.txt').textContent.replace(/\u200b/g, ''),
      };
    });
    check('набор не уходит перед кружком', res.firstChild === 'box' && res.text === 'Xвфыв', res);
  });

  await withPage(browser, async (p) => {
    // вложенная задача чинится на месте: кружки выравниваются в одну колонку
    const res = await p.evaluate(() => {
      const body = document.getElementById('note-body');
      body.innerHTML =
        '<div class="task"><span class="box"></span><span class="txt">первая<div class="task"><span class="box"></span><span class="txt">вложенная</span></div></span></div><div>обычная</div>';
      // чиним не прямым вызовом, а обычным событием ввода: проверяем, что починка подключена
      body.dispatchEvent(new Event('input', { bubbles: true }));
      const circles = [...body.querySelectorAll('.task > .box')].map((b) => Math.round(b.getBoundingClientRect().left));
      return {
        nested: body.querySelectorAll('.txt .task, .txt .box, .txt > div').length,
        tasks: body.querySelectorAll('.task').length,
        aligned: new Set(circles).size,
      };
    });
    check(
      'вложенная задача разбирается и кружки выравниваются',
      res.nested === 0 && res.tasks === 2 && res.aligned === 1,
      res
    );
  });

  await withPage(browser, async (p) => {
    // пустая задача не создаётся и не отмечается
    const res = await p.evaluate(() => {
      const box = document.createElement('div');
      box.innerHTML = Editor.toHtml(
        '<div class="task"><span class="box"></span><span class="txt"></span></div><div>обычная строка</div>'
      );
      return { html: box.innerHTML, tasks: box.querySelectorAll('.task').length };
    });
    check('пустая задача при загрузке выбрасывается', res.tasks === 0 && res.html.includes('обычная строка'), res);

    // попытка отметить задачу без текста ничего не делает
    const tick = await p.evaluate(() => {
      document.getElementById('note-body').innerHTML =
        '<div class="task"><span class="box"></span><span class="txt"> </span></div>';
      const task = document.querySelector('#note-body .task');
      task.querySelector('.box').click();
      return task.classList.contains('done');
    });
    check('кружок без текста не заполняется', tick === false, { done: tick });
  });

  await withPage(browser, async (p) => {
    // мусор внутри задачи (пустые блоки, переносы, br) не должен растягивать строку
    const res = await p.evaluate(() => {
      const cases = [
        '<div class="task"><span class="box"></span><span class="txt"><div><br></div><div><br></div>йуайвфв</span></div>',
        '<div class="task"><span class="box"></span><span class="txt">йуайвфв</span><div><br></div><div><br></div></div>',
        '<div class="task"><span class="box"></span><span class="txt"><br><br>йуайвфв</span></div>',
        '<div class="task"><span class="box"></span><span class="txt">\n\n\nйуайвфв</span></div>',
      ];
      const body = document.getElementById('note-body');
      return cases.map((html) => {
        body.innerHTML = Editor.toHtml(html);
        const task = document.querySelector('#note-body .task');
        return {
          height: Math.round(task.getBoundingClientRect().height),
          text: task.querySelector('.txt').textContent,
        };
      });
    });
    const ok = res.every((r) => r.height < 40 && r.text === 'йуайвфв');
    check('мусор в задаче схлопывается в одну строку', ok, res);
  });

  await withPage(browser, async (p) => {
    // задача, сохранённая внутри задачи, при загрузке поднимается на уровень выше
    const res = await p.evaluate(() => {
      const nested =
        '<div class="task"><span class="box"></span><span class="txt">я</span></div>' +
        '<div class="task"><span class="box"></span><span class="txt">уцалцо<div class="task"><span class="box"></span><span class="txt">вложенная</span></div></span></div>';
      const box = document.createElement('div');
      box.innerHTML = Editor.toHtml(nested);
      const body = document.getElementById('note-body');
      body.innerHTML = box.innerHTML;
      const circles = [...document.querySelectorAll('#note-body .task > .box')].map((b) =>
        Math.round(b.getBoundingClientRect().left)
      );
      return {
        nested: document.querySelectorAll('#note-body .task .task').length,
        tasks: document.querySelectorAll('#note-body .task').length,
        aligned: new Set(circles).size,
        circles,
      };
    });
    check(
      'вложенная задача при загрузке становится обычной и всё выровнено',
      res.nested === 0 && res.tasks === 3 && res.aligned === 1,
      res
    );
  });

  await withPage(browser, async (p) => {
    // две выделенные строки превращаются в две задачи и стоят ровно
    await p.evaluate(() => {
      document.getElementById('note-body').innerHTML = '<div>первая</div><div>вторая</div>';
      const body = document.getElementById('note-body');
      const r = document.createRange();
      r.setStart(body.firstChild.firstChild, 0);
      r.setEnd(body.lastChild.firstChild, body.lastChild.firstChild.length);
      const s = getSelection();
      s.removeAllRanges();
      s.addRange(r);
    });
    await p.waitForTimeout(150);
    await p.click('#fmt-bar [data-cmd="task"]');
    await p.waitForTimeout(250);
    const res = await p.evaluate(() => {
      const tasks = [...document.querySelectorAll('#note-body .task')];
      const boxes = tasks.map((t) => Math.round(t.querySelector('.box').getBoundingClientRect().left));
      const texts = tasks.map((t) => Math.round(t.querySelector('.txt').getBoundingClientRect().left));
      return { count: tasks.length, boxes, texts };
    });
    check(
      'выделение из двух строк даёт две выровненные задачи',
      res.count === 2 && new Set(res.boxes).size === 1 && new Set(res.texts).size === 1,
      res
    );
  });

  await withPage(browser, async (p) => {
    // ссылка открывается нажатием, а не только с Ctrl
    await p.evaluate(() => {
      document.getElementById('note-body').innerHTML = '<div><a href="https://example.com">ссылка</a></div>';
    });
    await p.waitForTimeout(150);
    await p.click('#note-body a');
    await p.waitForTimeout(200);
    const opened = await p.evaluate(() => window.__opened || null);
    check('ссылка в заметке открывается нажатием', opened === 'https://example.com', { opened });
  });

  await withPage(browser, async (p) => {
    // повторное нажатие снимает формат, но панель и выделение остаются на месте
    await p.evaluate(() => {
      const el = document.getElementById('note-body');
      el.focus();
      const r = document.createRange();
      r.selectNodeContents(el.firstChild);
      const s = getSelection();
      s.removeAllRanges();
      s.addRange(r);
    });
    await p.waitForTimeout(150);
    await p.click('#fmt-bar [data-cmd="bold"]');
    await p.waitForTimeout(200);
    await p.click('#fmt-bar [data-cmd="bold"]');
    await p.waitForTimeout(250);
    const res = await p.evaluate(() => ({
      on: document.getElementById('fmt-bar').classList.contains('on'),
      bold: !!document.querySelector('#note-body strong'),
      sel: getSelection().toString(),
    }));
    check('после снятия формата панель и выделение не пропадают', res.on && !res.bold && res.sel.length > 0, res);
  });

  await withPage(browser, async (p) => {
    // подчёркивание и курсив: та же механика, что у жирности
    await p.evaluate(() => {
      const el = document.getElementById('note-body');
      el.focus();
      const range = document.createRange();
      range.selectNodeContents(el.firstChild);
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    });
    await p.waitForTimeout(150);
    await p.click('#fmt-bar [data-cmd="underline"]');
    await p.waitForTimeout(150);
    const u = await p.evaluate(() => !!document.querySelector('#note-body u'));
    await p.click('#fmt-bar [data-cmd="italic"]');
    await p.waitForTimeout(150);
    const em = await p.evaluate(() => !!document.querySelector('#note-body em'));
    // повторный клик снимает формат
    await p.click('#fmt-bar [data-cmd="underline"]');
    await p.waitForTimeout(150);
    const uOff = await p.evaluate(() => !!document.querySelector('#note-body u'));
    check('подчёркивание и курсив ставятся и снимаются', u && em && !uOff, { u, em, uOff });
  });

  await withPage(browser, async (p) => {
    // задача: кнопка в панели, клик по кружку ставит галочку и зачёркивает
    await p.evaluate(() => {
      const el = document.getElementById('note-body');
      el.focus();
      const range = document.createRange();
      range.selectNodeContents(el.firstChild);
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    });
    await p.waitForTimeout(150);
    await p.click('#fmt-bar [data-cmd="task"]');
    await p.waitForTimeout(200);
    const made = await p.evaluate(() => !!document.querySelector('#note-body .task'));
    await p.click('#note-body .task .box');
    await p.waitForTimeout(450);
    const done = await p.evaluate(() => {
      const task = document.querySelector('#note-body .task');
      const txt = task.querySelector('.txt');
      const after = getComputedStyle(txt, '::after');
      const box = task.querySelector('.box');
      return {
        done: task.classList.contains('done'),
        width: after.width,
        opacity: getComputedStyle(txt).opacity,
        fill: getComputedStyle(box, '::after').transform,
        shadow: getComputedStyle(box).boxShadow,
      };
    });
    check(
      'задача создаётся, кружок заливается, текст зачёркивается',
      made &&
        done.done &&
        parseFloat(done.width) > 20 &&
        done.fill === 'matrix(1, 0, 0, 1, 0, 0)' &&   // заливка поднялась на всю высоту
        done.shadow === 'none',   // тень обрезалась краем редактора и выглядела как кривой круг
      { made, done }
    );
  });

  await withPage(browser, async (p) => {
    // выделение -> ссылка -> Enter: панель не должна исчезать, пока набираешь адрес
    await p.evaluate(() => {
      const el = document.getElementById('note-body');
      el.focus();
      const range = document.createRange();
      range.selectNodeContents(el.firstChild);
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    });
    await p.waitForTimeout(150);
    await p.click('#fmt-bar [data-cmd="link"]');
    await p.waitForTimeout(200);
    const whileTyping = await p.evaluate(() => document.getElementById('fmt-bar').classList.contains('on'));
    await p.fill('#fmt-link', 'example.com');
    await p.keyboard.press('Enter');
    await p.waitForTimeout(250);
    const after = await p.evaluate(() => {
      const a = document.querySelector('#note-body a');
      const bar = document.getElementById('fmt-bar');
      return { href: a && a.getAttribute('href'), on: bar.classList.contains('on'), link: bar.classList.contains('link') };
    });
    await p.waitForTimeout(600);            // автосохранение через 400 мс
    const stored = await p.evaluate(() => (window.__state.notes.find((n) => n.id === '1') || {}).body || '');
    check(
      'ссылка вставляется, панель не пропадает при вводе',
      whileTyping && after.href === 'https://example.com' && !after.on && !after.link && stored.includes('href="https://example.com"'),
      { whileTyping, after, stored: stored.slice(0, 90) }
    );

    // после ссылки панель возвращается в обычный вид и задача снова работает
    await p.evaluate(() => {
      const el = document.getElementById('note-body');
      el.focus();
      const range = document.createRange();
      range.selectNodeContents(el.lastChild);
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    });
    await p.waitForTimeout(150);
    const buttons = await p.evaluate(() =>
      [...document.querySelectorAll('#fmt-bar .fmt-btn')].filter((b) => b.offsetParent !== null).length
    );
    await p.click('#fmt-bar [data-cmd="task"]');
    await p.waitForTimeout(200);
    const task = await p.evaluate(() => !!document.querySelector('#note-body .task'));
    check('после ссылки панель в обычном режиме и задача ставится', buttons === 5 && task, { buttons, task });

    // и контекстное меню по списку всё ещё открывается
    await p.click('#pane-list', { button: 'right', position: { x: 120, y: 380 } });
    await p.waitForTimeout(250);
    const menu = await p.evaluate(() => !!document.querySelector('.ctx-menu'));
    check('контекстное меню открывается после работы с текстом', menu, { menu });
  });

  await withPage(browser, async (p) => {
    // санитайзер: скрипты, обработчики и javascript: в href не должны переживать загрузку
    const cleaned = await p.evaluate(() => {
      const html = Editor.toHtml(
        '<div onclick="steal()">a</div><script>bad()</script><img src=x onerror="bad()">' +
          '<a href="javascript:alert(1)">evil</a><a href="https://ok.example">good</a>'
      );
      const box = document.createElement('div');
      box.innerHTML = html;
      const tags = [...box.querySelectorAll('*')].map((e) => e.tagName);
      const attrs = [...box.querySelectorAll('*')].flatMap((e) => [...e.attributes].map((a) => a.name));
      return { html, tags, attrs, text: box.textContent };
    });
    check(
      'разметка чистится: чужие теги, обработчики и javascript: не переживают загрузку',
      !cleaned.tags.includes('SCRIPT') &&
        !cleaned.tags.includes('IMG') &&
        !cleaned.attrs.some((a) => a.startsWith('on')) &&
        !/javascript:/i.test(cleaned.html) &&
        !cleaned.text.includes('bad()') &&
        cleaned.html.includes('href="https://ok.example"') &&
        cleaned.text.includes('evil'),
      cleaned
    );
  });

  await withPage(browser, async (p) => {
    // у пользователя может быть отключена анимация в Windows — зачёркивание обязано появиться
    await p.emulateMedia({ reducedMotion: 'reduce' });
    await p.evaluate(() => {
      const el = document.getElementById('note-body');
      el.focus();
      const range = document.createRange();
      range.selectNodeContents(el.firstChild);
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    });
    await p.waitForTimeout(150);
    await p.click('#fmt-bar [data-cmd="task"]');
    await p.waitForTimeout(200);
    await p.click('#note-body .task .box');
    await p.waitForTimeout(150);
    const strike = await p.evaluate(() => {
      const txt = document.querySelector('#note-body .task .txt');
      return { done: txt.closest('.task').classList.contains('done'), width: parseFloat(getComputedStyle(txt, '::after').width) };
    });
    check('при выключенных анимациях зачёркивание всё равно видно', strike.done && strike.width > 20, strike);
  });

  await withPage(browser, async (p) => {
    const stray = await p.evaluate(() => ({
      emoji: /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(document.body.innerText),
      emptyTitles: [...document.querySelectorAll('.n-title')].filter((e) => !e.textContent.trim()).length,
    }));
    check('в интерфейсе нет эмодзи и пустых заголовков', stray.emoji === false && stray.emptyTitles === 0, stray);
  });

  await browser.close();

  const failed = results.filter((r) => !r.pass);
  for (const r of results) {
    const mark = r.pass ? 'ok  ' : 'FAIL';
    console.log(`${mark} ${r.name}${r.pass ? '' : '  ' + JSON.stringify(r.detail)}`);
  }
  console.log(`\n${results.length - failed.length}/${results.length} проверок прошло`);
  process.exitCode = failed.length ? 1 : 0;
})();
