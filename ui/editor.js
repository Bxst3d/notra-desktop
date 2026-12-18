// Редактор заметки: contenteditable вместо textarea, чтобы жирность, курсив, ссылки
// и задачи выглядели так, как будут выглядеть. В файле хранится HTML; всё, что приходит
// извне (старые заметки, вставка из буфера), проходит через белый список тегов.

const Editor = (() => {
  const ALLOWED = new Set(['B', 'STRONG', 'I', 'EM', 'U', 'S', 'DEL', 'A', 'DIV', 'BR', 'SPAN']);
  const CLASSES = new Set(['task', 'box', 'txt', 'done']);
  // эти выбрасываются вместе с содержимым, а не разворачиваются в текст
  const DROP = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'LINK', 'META', 'TEMPLATE']);

  const CHECK_SVG = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.7 8.5 7.1 10.9 11.9 5.7"/></svg>';

  // выполненные задачи нельзя править: курсор в них не встаёт
  function setTaskEditable(task, editable) {
    if (editable) task.removeAttribute('contenteditable');
    else task.setAttribute('contenteditable', 'false');
  }

  // состояние задач восстанавливается после чистки: в файле class переживает сохранение
  function refreshStrike(root) {
    for (const task of root.querySelectorAll('.task')) {
      const txt = task.querySelector('.txt');
      if (!txt) continue;
      // у блочного элемента всегда один rect: считаем строки по текстовому диапазону
      const range = document.createRange();
      range.selectNodeContents(txt);
      const lines = new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
      task.classList.toggle('multiline', lines > 1);
    }
  }

  // старые заметки могли сохранить задачу внутри задачи (или блок внутри текста задачи):
  // поднимаем такие узлы на уровень выше, иначе строка выглядит сдвинутой
  function flattenTasks(root) {
    let guard = 0;
    let nested = root.querySelector('.task .task');
    while (nested && guard++ < 100) {
      let outer = nested.parentElement;
      while (outer && !(outer.classList && outer.classList.contains('task'))) outer = outer.parentElement;
      if (!outer || outer === nested) break;
      outer.after(nested);
      nested = root.querySelector('.task .task');
    }
    for (const block of root.querySelectorAll('.task .txt > div')) {
      const task = block.closest('.task');
      if (task) task.after(block);
    }
  }

  // Задача всегда пересобирается из чистого содержимого: в старых заметках внутри
  // могли остаться пустые блоки, переносы и вложенные задачи — всё это растягивало строку.
  function rebuildTasks(root) {
    const INLINE = new Set(['B', 'STRONG', 'I', 'EM', 'U', 'S', 'DEL', 'A', 'SPAN']);
    for (const task of [...root.querySelectorAll('.task')]) {
      const txt = task.querySelector('.txt');
      if (!txt) {
        task.remove();
        continue;
      }
      const clean = document.createElement('span');
      clean.className = 'txt';
      for (const node of [...txt.childNodes]) {
        if (node.nodeType === 3) {
          const text = node.nodeValue.replace(/\s*\n\s*/g, ' ');
          if (text) clean.appendChild(document.createTextNode(text));
        } else if (node.nodeType === 1 && INLINE.has(node.tagName)) {
          clean.appendChild(node.cloneNode(true));
        }
      }
      const trim = (node, edge) => {
        if (node && node.nodeType === 3) {
          node.nodeValue = edge === 'start' ? node.nodeValue.replace(/^\s+/, '') : node.nodeValue.replace(/\s+$/, '');
        }
      };
      trim(clean.firstChild, 'start');
      trim(clean.lastChild, 'end');
      if (!clean.textContent.replace(/\u200b/g, '').trim()) {
        task.remove();          // пустая задача без текста не нужна
        continue;
      }
      const done = task.classList.contains('done');
      task.textContent = '';
      task.appendChild(makeBox());
      task.appendChild(clean);
      task.classList.toggle('done', done);
      setTaskEditable(task, !done);
    }
  }

  // Во время работы браузер иногда вставляет блок внутрь текста задачи (например, по Enter
  // в момент, когда обработчик не сработал). Такая задача выглядит сдвинутой, поэтому чиним сразу.
  function repairStructure(el) {
    if (!el.querySelector('.txt > div, .txt .task, .txt > .box')) return;
    flattenTasks(el);
    rebuildTasks(el);
  }

  function syncTasks(root) {
    flattenTasks(root);
    rebuildTasks(root);
    for (const box of root.querySelectorAll('.box')) box.innerHTML = '';
    for (const task of root.querySelectorAll('.task')) {
      // старые заметки могли сохранить два куска текста в одной задаче — склеиваем
      const parts = [...task.children].filter((c) => c.classList.contains('txt'));
      if (parts.length > 1) {
        const first = parts[0];
        for (const extra of parts.slice(1)) {
          first.appendChild(document.createTextNode(' '));
          while (extra.firstChild) first.appendChild(extra.firstChild);
          extra.remove();
        }
      }
      setTaskEditable(task, !task.classList.contains('done'));
    }
  }

  const escapeHtml = (s) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  function sanitize(html) {
    const box = document.createElement('div');
    box.innerHTML = html;
    const walk = (node) => {
      for (const child of [...node.childNodes]) {
        if (child.nodeType === 8) {
          child.remove();
          continue;
        }
        if (child.nodeType !== 1) continue;
        if (DROP.has(child.tagName)) {
          child.remove();
          continue;
        }
        if (!ALLOWED.has(child.tagName)) {
          const frag = document.createDocumentFragment();
          while (child.firstChild) frag.appendChild(child.firstChild);
          child.replaceWith(frag);
          continue;
        }
        for (const attr of [...child.attributes]) {
          const isHref = child.tagName === 'A' && attr.name === 'href';
          const isClass = attr.name === 'class' && (child.tagName === 'DIV' || child.tagName === 'SPAN');
          if (!isHref && !isClass) {
            child.removeAttribute(attr.name);
            continue;
          }
          if (isHref && !/^https?:\/\//i.test(attr.value.trim())) child.removeAttribute('href');
          if (isClass) {
            const keep = attr.value.split(/\s+/).filter((c) => CLASSES.has(c));
            if (keep.length) child.setAttribute('class', keep.join(' '));
            else child.removeAttribute('class');
          }
        }
        walk(child);
      }
    };
    walk(box);
    return box.innerHTML;
  }

  // старые заметки — обычный текст с переводами строк
  function toHtml(stored) {
    if (!stored) return '';
    if (!/<[a-z][\s\S]*>/i.test(stored)) {
      return stored
        .split('\n')
        .map((line) => (line.trim() ? '<div>' + escapeHtml(line) + '</div>' : '<div><br></div>'))
        .join('');
    }
    const box = document.createElement('div');
    box.innerHTML = sanitize(stored);
    syncTasks(box);
    return box.innerHTML;
  }

  function plain(html) {
    if (!html) return '';
    if (!/<[a-z][\s\S]*>/i.test(html)) return html;
    const box = document.createElement('div');
    box.innerHTML = html;
    // у отдельного узла нет раскладки, поэтому innerText склеивает блоки: режем по строкам сами
    const parts = [];
    for (const node of box.childNodes) {
      if (node.nodeType === 3) parts.push(node.nodeValue);
      else if (node.nodeName === 'BR') parts.push('\n');
      else parts.push(node.textContent + '\n');
    }
    return parts.join('').replace(/\u00a0/g, ' ').replace(/\u200b/g, '');
  }

  const bubble = () => document.getElementById('fmt-bar');
  let savedRange = null;

  function hideBar() {
    const bar = bubble();
    bar.classList.remove('on');
    bar.classList.remove('link');
    const field = bar.querySelector('#fmt-link');
    if (field) field.value = '';
  }

  function selectionInBody(el) {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return null;
    const range = sel.getRangeAt(0);
    return el.contains(range.commonAncestorContainer) ? range : null;
  }

  function showBar(el) {
    const range = selectionInBody(el);
    const bar = bubble();
    if (!range || range.collapsed) {
      hideBar();
      return;
    }
    const rect = range.getBoundingClientRect();
    if (!rect.width) {
      hideBar();
      return;
    }
    savedRange = range.cloneRange();
    bar.classList.add('on');
    const w = bar.offsetWidth || 168;
    const left = Math.max(10, Math.min(window.innerWidth - w - 10, rect.left + rect.width / 2 - w / 2));
    const editorTop = el.getBoundingClientRect().top;
    const above = rect.top - 46;
    const top = above < editorTop - 4 ? rect.bottom + 10 : above;
    bar.style.left = left + 'px';
    bar.style.top = top + 'px';
  }

  function restoreSelection() {
    const sel = window.getSelection();
    sel.removeAllRanges();
    if (savedRange) sel.addRange(savedRange);
  }

  // execCommand в WebView2 зависит от того, где фокус, и молча ничего не делает.
  // Поэтому разметку правим сами: результат предсказуем и его видно в тестах.
  function unwrap(node) {
    const parent = node.parentNode;
    while (node.firstChild) parent.insertBefore(node.firstChild, node);
    parent.removeChild(node);
    parent.normalize();
  }

  function toggleInline(el, tag) {
    const range = selectionInBody(el);
    if (!range || range.collapsed) return false;
    const start = range.commonAncestorContainer;
    const host = start.nodeType === 1 ? start : start.parentElement;
    const inside = host && host.closest(tag);
    if (inside && el.contains(inside)) {
      // снимаем формат и возвращаем выделение: иначе оно схлопывается и панель прячется
      const first = inside.firstChild;
      const last = inside.lastChild;
      unwrap(inside);
      if (first && last) {
        const back = document.createRange();
        back.setStartBefore(first);
        back.setEndAfter(last);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(back);
      }
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    }
    const frag = range.extractContents();
    const wrap = document.createElement(tag);
    wrap.appendChild(frag);
    range.insertNode(wrap);
    const after = document.createRange();
    after.selectNodeContents(wrap);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(after);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  }

  function insertTextAtCaret(text) {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return;
    const range = sel.getRangeAt(0);
    range.deleteContents();
    const node = document.createTextNode(text);
    range.insertNode(node);
    range.setStartAfter(node);
    range.collapse(true);
    sel.removeAllRanges();
    sel.addRange(range);
  }

  function makeBox() {
    const box = document.createElement('span');
    box.className = 'box';
    box.setAttribute('contenteditable', 'false');
    return box;
  }

  // курсор в конец текста: иначе после перестройки он падает в начало блока
  // и рисуется палкой у самого кружка
  function caretToEnd(node) {
    if (!node) return;
    const range = document.createRange();
    const last = node.lastChild;
    if (last && last.nodeType === 3) range.setStart(last, last.length);
    else {
      range.selectNodeContents(node);
      range.collapse(false);
    }
    range.collapse(true);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  }

  function toTask(block, el) {
    if (block.classList.contains('task')) return;
    if (block.parentElement !== el) return;   // вложенный блок задачей не делаем
    if (!block.textContent.replace(/\u200b/g, '').trim()) return;   // пустой строке кружок не положен
    const txt = document.createElement('span');
    txt.className = 'txt';
    while (block.firstChild) txt.appendChild(block.firstChild);
    if (!txt.firstChild) txt.appendChild(document.createTextNode('\u200b'));
    block.classList.add('task');
    block.appendChild(makeBox());
    block.appendChild(txt);
    caretToEnd(txt);
  }

  function untoTask(block) {
    if (!block.classList.contains('task')) return;
    const txt = block.querySelector('.txt');
    const box = block.querySelector('.box');
    if (txt) {
      while (txt.firstChild) block.insertBefore(txt.firstChild, txt);
      txt.remove();
    }
    if (box) box.remove();
    block.classList.remove('task', 'done', 'multiline');
    block.removeAttribute('contenteditable');
    block.normalize();
    caretToEnd(block);
  }

  // блоки редактора, которые пересекает выделение
  function selectedBlocks(el, range) {
    const blocks = [...el.children].filter((c) => c.nodeType === 1 && c.tagName === 'DIV');
    const hit = blocks.filter((b) => {
      try {
        return range.intersectsNode(b);
      } catch (_) {
        return false;
      }
    });
    if (hit.length) return hit;
    // выделения нет или оно внутри одного блока — берём блок под кареткой
    let node = range.startContainer;
    while (node && node !== el && !(node.nodeType === 1 && node.tagName === 'DIV' && node.parentElement === el)) {
      node = node.parentNode;
    }
    return node && node !== el ? [node] : [];
  }

  function wrapTask(el) {
    restoreSelection();
    const sel = window.getSelection();
    if (!sel.rangeCount) return;
    const range = sel.getRangeAt(0);
    let blocks = selectedBlocks(el, range);

    if (!blocks.length) {
      // каретка между блоками: ничего не трогаем, иначе весь текст станет одной задачей
      if (el.children.length) return;
      const div = document.createElement('div');
      while (el.firstChild) div.appendChild(el.firstChild);
      el.appendChild(div);
      blocks = [div];
    }

    const allTasks = blocks.every((b) => b.classList.contains('task'));
    for (const b of blocks) {
      if (allTasks) untoTask(b);
      else toTask(b, el);
    }
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }

  // Каретка не должна стоять в самой задаче, мимо её текста: иначе набор уходит
  // перед кружком. Если она оказалась там — заводим внутрь .txt.
  function caretIntoText(el) {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount || !sel.isCollapsed) return;
    const node = sel.anchorNode;
    const host = node && (node.nodeType === 1 ? node : node.parentElement);
    if (!host || !host.closest) return;
    const task = host.closest('.task');
    if (!task || !el.contains(task)) return;
    if (host.closest('.txt')) return;
    const txt = task.querySelector('.txt');
    if (!txt) return;
    const range = document.createRange();
    const box = task.querySelector('.box');
    const beforeBox = box && (node === task || (node === box));
    range.selectNodeContents(txt);
    range.collapse(!!beforeBox);
    sel.removeAllRanges();
    sel.addRange(range);
  }

  // Enter в задаче: круг остаётся только за этой строкой, дальше обычный абзац
  function exitTask(task, txt) {
    const sel = window.getSelection();
    const range = sel.rangeCount ? sel.getRangeAt(0) : null;
    const div = document.createElement('div');
    if (range && txt.contains(range.startContainer)) {
      const tail = document.createRange();
      tail.setStart(range.startContainer, range.startOffset);
      tail.setEndAfter(txt.lastChild || txt);
      div.appendChild(tail.extractContents());
    }
    task.after(div);
    // пустой блок без непустого текстового узла не держит каретку: браузер пишет в предыдущий
    if (!div.textContent) {
      div.textContent = '';
      div.appendChild(document.createTextNode('\u200b'));
    }
    const caret = document.createRange();
    const anchor = div.firstChild;
    if (anchor && anchor.nodeType === 3) caret.setStart(anchor, 0);
    else caret.selectNodeContents(div);
    caret.collapse(true);
    sel.removeAllRanges();
    sel.addRange(caret);
    task.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function applyLink(url, el) {
    if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
    const range = savedRange;
    if (!range || range.collapsed) return false;
    el.focus();
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    const frag = range.extractContents();
    const a = document.createElement('a');
    a.setAttribute('href', url);
    a.appendChild(frag);
    range.insertNode(a);
    const after = document.createRange();
    after.selectNodeContents(a);
    sel.removeAllRanges();
    sel.addRange(after);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  }

  function bind(el, onChange) {
    el.addEventListener('input', () => {
      repairStructure(el);
      refreshStrike(el);
      onChange();
    });

    el.addEventListener('keydown', (e) => {
      caretIntoText(el);
      if (e.key === 'Enter' && !e.isComposing) {
        // у contenteditable цель события — сам редактор, поэтому ищем по каретке
        const sel = window.getSelection();
        const node = sel && sel.anchorNode;
        const host = node ? (node.nodeType === 1 ? node : node.parentElement) : null;
        const txt = host ? host.closest('.txt') : null;
        const task = txt ? txt.closest('.task') : null;
        if (task) {
          e.preventDefault();
          exitTask(task, txt);   // и Shift+Enter тоже: задача всегда одна строка
          return;
        }
      }
      if (e.key === 'Tab') {
        e.preventDefault();
        insertTextAtCaret('\t');
        el.dispatchEvent(new Event('input', { bubbles: true }));
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && (e.key === 'b' || e.key === 'i' || e.key === 'u' || e.key === 'k')) {
        e.preventDefault();
        if (e.key === 'k') openLinkField();
        else toggleInline(el, e.key === 'b' ? 'strong' : e.key === 'i' ? 'em' : 'u');
      }
    });

    // вставка только чистым текстом: чужие стили и скрипты в заметку не попадают
    el.addEventListener('paste', (e) => {
      let text = (e.clipboardData || window.clipboardData).getData('text/plain');
      if (!text) return;
      e.preventDefault();
      caretIntoText(el);
      const inTask = (window.getSelection().anchorNode || {}).parentElement;
      if (inTask && inTask.closest && inTask.closest('.txt')) {
        text = text.replace(/\s*\n\s*/g, ' ');   // задача остаётся одной строкой
      }
      insertTextAtCaret(text);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });

    el.addEventListener('click', (e) => {
      caretIntoText(el);
      // цель клика в contenteditable — сам редактор, ссылку ищем по точке нажатия
      let link = e.target.closest && e.target.closest('a[href]');
      if (!link && document.caretRangeFromPoint) {
        const r = document.caretRangeFromPoint(e.clientX, e.clientY);
        const n = r && r.startContainer;
        const host = n ? (n.nodeType === 1 ? n : n.parentElement) : null;
        link = host && host.closest ? host.closest('a[href]') : null;
      }
      if (link && !e.ctrlKey) {
        // в заметках ссылка открывается нажатием, а не только с Ctrl
        e.preventDefault();
        const href = link.getAttribute('href');
        if (href && typeof openUrl === 'function') openUrl(href);
        return;
      }
      const box = e.target.closest('.box');
      if (!box) return;
      const task = box.closest('.task');
      if (!task) return;
      const txtEl = task.querySelector('.txt');
      if (!txtEl || !txtEl.textContent.replace(/\u200b/g, '').trim()) return;  // нечего отмечать
      const done = task.classList.toggle('done');
      setTaskEditable(task, !done);
      refreshStrike(el);
      if (!done) {
        // вернули в работу — ставим курсор в конец текста
        const txt = task.querySelector('.txt');
        if (txt) {
          const range = document.createRange();
          range.selectNodeContents(txt);
          range.collapse(false);
          const sel = window.getSelection();
          sel.removeAllRanges();
          sel.addRange(range);
        }
      }
      task.dispatchEvent(new Event('input', { bubbles: true }));
    });

    const active = () => document.activeElement;
    const keepForField = () => bar.contains(active());
    document.addEventListener('selectionchange', () => {
      if (active() === el) {
        caretIntoText(el);
        showBar(el);
      } else if (!keepForField()) hideBar();
    });
    // фокус уходит в поле ссылки — панель обязана остаться на месте
    el.addEventListener('blur', () => setTimeout(() => {
      if (!keepForField()) hideBar();
    }, 150));

    document.addEventListener('mousedown', (e) => {
      if (!bar.contains(e.target) && !el.contains(e.target)) hideBar();
    });

    const bar = bubble();
    bar.querySelector('[data-cmd="bold"]').addEventListener('mousedown', (e) => { e.preventDefault(); toggleInline(el, 'strong'); showBar(el); });
    bar.querySelector('[data-cmd="italic"]').addEventListener('mousedown', (e) => { e.preventDefault(); toggleInline(el, 'em'); showBar(el); });
    bar.querySelector('[data-cmd="underline"]').addEventListener('mousedown', (e) => { e.preventDefault(); toggleInline(el, 'u'); showBar(el); });
    bar.querySelector('[data-cmd="task"]').addEventListener('mousedown', (e) => { e.preventDefault(); wrapTask(el); hideBar(); });

    const linkBtn = bar.querySelector('[data-cmd="link"]');
    const field = bar.querySelector('#fmt-link');
    linkBtn.addEventListener('mousedown', (e) => { e.preventDefault(); openLinkField(); });
    field.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const url = field.value.trim();
        if (url) applyLink(url, el);
        const sel = window.getSelection();
        if (sel.rangeCount) sel.collapseToEnd();   // снять выделение: панель больше не нужна
        hideBar();
        el.focus();
      } else if (e.key === 'Escape') {
        hideBar();
        el.focus();
      }
    });
  }

  function openLinkField() {
    const bar = bubble();
    if (!bar.classList.contains('on')) return;
    bar.classList.add('link');
    const field = bar.querySelector('#fmt-link');
    field.value = '';
    setTimeout(() => field.focus(), 0);
  }

  return { toHtml, plain, read: (el) => sanitize(el.innerHTML).replace(/\u200b/g, ''), bind, sanitize, refresh: refreshStrike, repair: repairStructure };
})();
