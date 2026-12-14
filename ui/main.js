/* Заметки — UI logic. Storage commands live in Rust; this file only edits, filters and renders. */

const { invoke } = window.__TAURI__.core;
const appWindow = window.__TAURI__.window.getCurrentWindow();

const $ = (id) => document.getElementById(id);
const listEl = $('note-list');

let notes = [];
let currentId = null;
let query = '';
let saveTimer = null;
let dirty = false;
let tgNotes = [];
let tgConnected = false;
let tgViewId = null;
let tgLoading = false; // first sync still on its way and nothing cached to show
let settings = { theme: 'dark', confirm_close: true, autostart: false, proxy: '' };
let settingsOpen = false; // the settings page is shown in the editor pane
let appVersion = '';
let resolveReady;
const whenReady = new Promise((r) => { resolveReady = r; }); // resolves once init is done

/* ---------- helpers ---------- */

function noteById(id) {
  return notes.find((n) => n.id === id);
}

function noteTitle(n) {
  if (n.title.trim()) return n.title.trim();
  const first = Editor.plain(n.body).trim().split('\n')[0].trim();
  return first ? first.slice(0, 60) : t('note.untitled');
}

function preview(n) {
  const text = Editor.plain(n.body).trim();
  const t = text.replace(/\s+/g, ' ');
  if (n.title.trim() && text.startsWith(n.title.trim())) {
    return t.slice(n.title.trim().length, 140).trim();
  }
  return t.slice(0, 140);
}

function fmtDate(ts) {
  const d = new Date(ts);
  const now = new Date();
  const yest = new Date(now);
  yest.setDate(now.getDate() - 1);
  const hm = d.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === now.toDateString()) return t('date.today', { time: hm });
  if (d.toDateString() === yest.toDateString()) return t('date.yesterday', { time: hm });
  if (d.getFullYear() === now.getFullYear())
    return d.toLocaleDateString(locale(), { day: 'numeric', month: 'long' });
  return d.toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' });
}

function filteredNotes() {
  if (!query) return notes;
  const q = query.toLowerCase();
  return notes.filter((n) => `${n.title} ${Editor.plain(n.body)}`.toLowerCase().includes(q));
}

/* ---------- rendering ---------- */

function renderList() {
  const filtered = filteredNotes();
  const pinned = !query ? filtered.filter((n) => n.pinned) : [];
  const rest = !query ? filtered.filter((n) => !n.pinned) : filtered;

  listEl.innerHTML = '';
  const frag = document.createDocumentFragment();

  const addSection = (label) => {
    const d = document.createElement('div');
    d.className = 'list-section';
    d.textContent = label;
    frag.appendChild(d);
  };

  const addItem = (n) => {
    const div = document.createElement('div');
    div.className = 'note-item' + (n.id === currentId ? ' selected' : '');
    div.dataset.id = n.id;
    div.setAttribute('role', 'option');
    div.innerHTML =
      '<div class="row1"><span class="n-title"></span><span class="n-date"></span></div><div class="n-preview"></div>';
    div.querySelector('.n-title').textContent = noteTitle(n);
    div.querySelector('.n-date').textContent = fmtDate(n.updated);
    div.querySelector('.n-preview').textContent = preview(n);
    frag.appendChild(div);
  };

  if (pinned.length) {
    addSection(t('list.pinned'));
    pinned.forEach(addItem);
  }
  rest.forEach(addItem);

  if (tgConnected || tgNotes.length || tgLoading) {
    const tgv = query
      ? tgNotes.filter((n) => n.text.toLowerCase().includes(query.toLowerCase()))
      : tgNotes;
    const head = document.createElement('div');
    head.className = 'list-section tg-head';
    head.innerHTML =
      '<span>Telegram · ' + tgv.length + '</span>' +
      '<button id="tg-refresh" class="tg-refresh" title="' + t('tg.refresh.title') + '" aria-label="' + t('tg.refresh.aria') + '">' +
      '<svg class="icon" viewBox="0 0 24 24"><path d="M21 12a9 9 0 1 1-2.6-6.4M21 3v6h-6"/></svg></button>';
    frag.appendChild(head);
    if (tgLoading && !tgNotes.length) {
      // skeleton rows while the messages are still on their way
      [[46, 92, 52], [68, 88, 30], [38, 90, 64], [58, 86, 44], [50, 92, 24]].forEach((w) => {
        const div = document.createElement('div');
        div.className = 'sk-item';
        div.setAttribute('aria-hidden', 'true');
        div.innerHTML =
          '<div class="sk-line"><span class="sk" style="width:' + w[0] + '%"></span><span class="sk sk-date"></span></div>' +
          '<div class="sk" style="width:' + w[1] + '%"></div><div class="sk" style="width:' + w[2] + '%"></div>';
        frag.appendChild(div);
      });
    }
    tgv.forEach((n) => {
      const div = document.createElement('div');
      div.className = 'note-item tg' + (n.id === tgViewId ? ' selected' : '');
      div.dataset.tgId = n.id;
      div.setAttribute('role', 'option');
      div.innerHTML =
        '<div class="row1"><span class="n-title">' +
        '<svg class="icon tg-mark" viewBox="0 0 24 24"><path d="M22 2 11 13"/><path d="M22 2 15 22l-4-9-9-4z"/></svg>' +
        '<span></span></span><span class="n-date"></span></div><div class="n-preview"></div>';
      const sp = tgSplit(n.text);
      div.querySelector('.n-title span').textContent = sp.title;
      div.querySelector('.n-date').textContent = fmtDate(n.date * 1000);
      div.querySelector('.n-preview').textContent = sp.rest.replace(/\s+/g, ' ').slice(0, 140);
      frag.appendChild(div);
    });
  }

  listEl.appendChild(frag);
  renderTgHead();
  $('list-count').textContent = filtered.length ? String(filtered.length) : '';
  $('list-empty').hidden = filtered.length > 0 || (tgLoading && !tgNotes.length);
  $('list-empty').querySelector('p').textContent =
    query && !filtered.length ? t('list.empty.search') : t('list.empty.none');
  if (settingsOpen) renderSettings();
}

function updateButtons() {
  const n = currentId ? noteById(currentId) : null;
  $('btn-pin').disabled = $('btn-delete').disabled = !n;
  $('btn-pin').classList.toggle('pinned', !!(n && n.pinned));
  $('btn-pin').title = n && n.pinned ? t('ctx.unpin') : t('btn.pin');
}

function showEditor(show) {
  if (settingsOpen) return;
  $('editor').hidden = !show;
  $('editor-empty').hidden = show;
}

/* ---------- selection & editing ---------- */

/* [label](url) markdown links coming from Telegram TextUrl entities */
const MD_LINK_RE = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g;

function mdPlainify(text) {
  return text.replace(MD_LINK_RE, '$1');
}

function openUrl(url) {
  invoke('plugin:opener|open_url', { url })
    .then(() => {
      tgStatusFlash = 'opened';
      renderTgHead();
      setTimeout(() => {
        if (tgStatusFlash === 'opened') {
          tgStatusFlash = '';
          renderTgHead();
        }
      }, 2000);
    })
    .catch(() => {
      tgStatusFlash = 'open-err';
      renderTgHead();
      setTimeout(() => {
        if (tgStatusFlash === 'open-err') {
          tgStatusFlash = '';
          renderTgHead();
        }
      }, 3000);
    });
}

/* Build safe linkified content: markdown links + plain urls + text nodes */
function linkified(text) {
  const frag = document.createDocumentFragment();
  const re =
    /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s"'<>()\[\]{}]+|www\.[^\s"'<>()\[\]{}]+)/g;
  let last = 0;
  let m;
  const pushText = (t) => {
    if (t) frag.appendChild(document.createTextNode(t));
  };
  const makeAnchor = (label, href) => {
    const a = document.createElement('a');
    a.textContent = label;
    a.href = href;
    a.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      openUrl(href);
    });
    frag.appendChild(a);
  };
  while ((m = re.exec(text))) {
    if (m[1] !== undefined) {
      pushText(text.slice(last, m.index));
      makeAnchor(m[1], m[2]);
      last = m.index + m[0].length;
      continue;
    }
    let url = m[0].replace(/[.,;:!?)\]}>»"']+$/, '');
    const start = m.index;
    const end = m.index + m[0].length;
    pushText(text.slice(last, start));
    const href = url.startsWith('www.') ? 'https://' + url : url;
    makeAnchor(url, href);
    last = end;
  }
  pushText(text.slice(last));
  return frag;
}

function noteUrls(n) {
  const s = n.title + '\n' + mdPlainify(Editor.plain(n.body));
  const urls = [];
  const md = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g;
  let m;
  while ((m = md.exec(s))) urls.push(m[2]);
  const stripped = s.replace(MD_LINK_RE, ' ');
  for (const u of stripped.match(/https?:\/\/[^\s"'<>()\[\]{}]+/g) || []) {
    urls.push(u);
  }
  return urls;
}

function selectNote(id) {
  flushSave();
  const n = noteById(id);
  if (!n) return;
  leaveSettings();
  currentId = id;
  tgViewId = null;
  setEditorMode('note');
  $('note-title').value = n.title;
  $('note-body').innerHTML = Editor.toHtml(n.body);
  requestAnimationFrame(() => Editor.refresh($('note-body')));
  $('meta').textContent = fmtDate(n.updated);
  showEditor(true);
  updateButtons();

  const inner = document.querySelector('.editor-inner');
  inner.classList.remove('note-in');
  void inner.offsetWidth;
  inner.classList.add('note-in');

  renderList();
}

/* Short meaningful title for a TG message: ~44 chars of the first non-empty line,
   cut on word boundary; the full text stays in the body. */
function tgSplit(text) {
  const lines = mdPlainify(text).split('\n');
  const firstIdx = lines.findIndex((l) => l.trim());
  const first = firstIdx >= 0 ? lines[firstIdx].trim() : '';
  if (!first) return { title: t('note.media'), rest: '' };
  const words = first.split(/\s+/);
  let title = '';
  for (const w of words) {
    if ((title + ' ' + w).trim().length > 44) break;
    title = (title + ' ' + w).trim();
  }
  const used = title ? title.split(/\s+/).length : 0;
  const restWords = words.slice(used).join(' ');
  const rest = [restWords, ...lines.slice(firstIdx + 1)]
    .filter((s) => s.trim())
    .join('\n');
  if (!title) title = first.slice(0, 44); // long single token (hash/url): hard cut
  return { title: title.length < first.length ? title + '…' : title, rest };
}

function setEditorMode(mode) {
  const tg = mode === 'tg';
  $('note-title').readOnly = tg;
  $('note-body').hidden = tg;
  $('note-body-view').hidden = !tg;
}

function selectTg(id) {
  const n = tgNotes.find((x) => x.id === id);
  if (!n) return;
  flushSave();
  leaveSettings();
  currentId = null;
  tgViewId = id;
  setEditorMode('tg');
  const sp = tgSplit(n.text);
  $('note-title').value = sp.title;
  $('note-body-view').replaceChildren(linkified(n.text));
  $('meta').textContent = 'Telegram · Saved Messages · ' + fmtDate(n.date * 1000);
  showEditor(true);
  updateButtons();
  renderList();
}

function onEdit() {
  if (!currentId) return;
  dirty = true;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(persist, 400);
}

async function persist() {
  dirty = false;
  if (!currentId) return;
  const n = await invoke('save_note', {
    id: currentId,
    title: $('note-title').value,
    body: Editor.read($('note-body')),
  });
  const i = notes.findIndex((x) => x.id === n.id);
  if (i >= 0) notes[i] = n;
  $('meta').textContent = fmtDate(n.updated);
  renderList();
}

function flushSave() {
  clearTimeout(saveTimer);
  if (dirty && currentId) persist();
  dirty = false;
}

async function newNote() {
  flushSave();
  const n = await invoke('create_note');
  notes.unshift(n);
  selectNote(n.id);
  $('note-title').focus();
}

async function doDelete() {
  if (!currentId) return;
  clearTimeout(saveTimer);
  dirty = false;
  const removed = currentId;
  const gone = noteById(removed);
  const copy = gone ? JSON.parse(JSON.stringify(gone)) : null;
  await invoke('delete_note', { id: removed });
  notes = notes.filter((n) => n.id !== removed);
  currentId = null;
  const next = filteredNotes()[0];
  if (next) {
    selectNote(next.id);
  } else {
    showEditor(false);
    updateButtons();
    renderList();
  }
  if (copy) showToast(copy);
}

/* ---------- плашка «удалено» ---------- */

let undoNote = null;
let toastTimer = 0;
const TOAST_MS = 6000;

function showToast(note) {
  undoNote = note;
  const toast = $('toast');
  $('toast-text').textContent = 'Note deleted';
  toast.hidden = false;
  requestAnimationFrame(() => toast.classList.add('on'));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, TOAST_MS);
}

function hideToast() {
  const toast = $('toast');
  toast.classList.remove('on');
  clearTimeout(toastTimer);
  setTimeout(() => {
    if (!toast.classList.contains('on')) toast.hidden = true;
  }, 240);
  undoNote = null;
}

async function undoDelete() {
  const note = undoNote;
  hideToast();
  if (!note) return;
  notes = await invoke('restore_note', { note });
  renderList();
  selectNote(note.id);
}

$('toast-undo').addEventListener('click', undoDelete);
$('toast').addEventListener('pointerenter', () => clearTimeout(toastTimer));
$('toast').addEventListener('pointerleave', () => {
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, 2500);
});

/* ---------- delete confirmation ---------- */

let pendingDeleteId = null;

function confirmDelete() {
  // подтверждение больше не нужно: удаление обратимо плашкой
  closeMenu();
  doDelete();
}

function closeDialog() {
  $('modal-overlay').hidden = true;
  pendingDeleteId = null;
}

$('dlg-cancel').addEventListener('click', closeDialog);
$('dlg-confirm').addEventListener('click', async () => {
  const id = pendingDeleteId;
  closeDialog();
  if (!id) return;
  currentId = id;
  await doDelete();
});
$('modal-overlay').addEventListener('pointerdown', (e) => {
  if (e.target === $('modal-overlay')) closeDialog();
});

/* ---------- context menu ---------- */

let menuEl = null;

let menuCloseTimer = 0;

// instant — когда на месте старого меню сразу открывается новое, ждать нечего
function closeMenu(instant) {
  if (!menuEl) return;
  const el = menuEl;
  menuEl = null;
  clearTimeout(menuCloseTimer);
  if (instant) {
    el.remove();
    return;
  }
  el.classList.add('closing');
  menuCloseTimer = setTimeout(() => el.remove(), 130);
}

function showMenu(x, y, items) {
  closeMenu(true);
  menuEl = document.createElement('div');
  menuEl.className = 'ctx-menu glass';
  for (const it of items) {
    if (it.sep) {
      const s = document.createElement('div');
      s.className = 'ctx-sep';
      menuEl.appendChild(s);
      continue;
    }
    const b = document.createElement('button');
    b.className = 'ctx-item' + (it.danger ? ' danger' : '');
    b.disabled = !!it.disabled;
    if (it.ico) {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('class', 'icon ctx-ico' + (it.icoClass ? ' ' + it.icoClass : ''));
      svg.setAttribute('viewBox', '0 0 24 24');
      for (const d of it.ico) {
        const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        p.setAttribute('d', d);
        svg.appendChild(p);
      }
      b.appendChild(svg);
    }
    const l = document.createElement('span');
    if (it.iconOnly) {
      b.title = it.label;
      b.setAttribute('aria-label', it.label);
      b.classList.add('icon-only');
    } else {
      l.className = 'ctx-label';
      l.textContent = it.label;
      b.appendChild(l);
    }
    b.addEventListener('click', () => {
      closeMenu();
      it.action();
    });
    menuEl.appendChild(b);
  }
  document.body.appendChild(menuEl);
  const r = menuEl.getBoundingClientRect();
  const left = Math.max(8, Math.min(x, window.innerWidth - r.width - 8));
  const top = Math.max(8, Math.min(y, window.innerHeight - r.height - 8));
  menuEl.style.left = left + 'px';
  menuEl.style.top = top + 'px';
  // растёт от точки вызова; у краёв экрана точка прижимается внутрь меню
  const ox = Math.max(0, Math.min(r.width, x - left));
  const oy = Math.max(0, Math.min(r.height, y - top));
  menuEl.style.transformOrigin = ox + 'px ' + oy + 'px';
}

async function pasteInto(field) {
  try {
    const text = await invoke('plugin:clipboard-manager|read_text');
    if (!text) return;
    const start = field.selectionStart;
    const end = field.selectionEnd;
    field.setRangeText(text, start, end, 'end');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  } catch (_) {
    /* clipboard unavailable */
  }
}

document.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  if (!$('modal-overlay').hidden) return;
  const field = e.target.closest('#note-title, #note-body, #search');
  const item = e.target.closest('.note-item');
  if (field) {
    // тело заметки — contenteditable, у него нет selectionStart: работаем с DOM-выделением
    const rich = field.isContentEditable;
    const sel = window.getSelection();
    const noSel = rich ? !sel || sel.isCollapsed : field.selectionStart === field.selectionEnd;
    showMenu(e.clientX, e.clientY, [
      { label: t('ctx.cut'), disabled: noSel, action: () => document.execCommand('cut') },
      { label: t('ctx.copy'), disabled: noSel, action: () => document.execCommand('copy') },
      {
        label: t('ctx.paste'),
        action: () => {
          if (!rich) return pasteInto(field);
          navigator.clipboard
            .readText()
            .then((text) => {
              if (text) document.execCommand('insertText', false, text.replace(/\s*\n\s*/g, ' '));
            })
            .catch(() => {});
        },
      },
      { sep: true },
      {
        label: t('ctx.selectall'),
        action: () => {
          if (!rich) return field.select();
          field.focus();
          const range = document.createRange();
          range.selectNodeContents(field);
          const s2 = window.getSelection();
          s2.removeAllRanges();
          s2.addRange(range);
        },
      },
    ]);
  } else if (item && item.classList.contains('tg')) {
    const id = Number(item.dataset.tgId);
    selectTg(id);
    const n = tgNotes.find((x) => x.id === id);
    showMenu(e.clientX, e.clientY, [
      { label: t('ctx.copytext'), action: () => copyText(n ? n.text : '') },
      { label: t('ctx.copyasnote'), action: () => tgToNote(id) },
      { sep: true },
      { label: t('ctx.hide'), action: () => tgHide(id) },
    ]);
  } else if (item) {
    if (item.dataset.id !== currentId) selectNote(item.dataset.id);
    const n = noteById(item.dataset.id);
    const urls = n ? noteUrls(n) : [];
    showMenu(e.clientX, e.clientY, [
      { label: n && n.pinned ? t('ctx.unpin') : t('ctx.pin'), action: () => togglePin() },
      ...(urls.length
        ? [
            {
              label:
                urls.length === 1
                  ? t('ctx.openlink')
                  : t('ctx.openlinks', { n: Math.min(urls.length, 5) }),
              action: () =>
                urls.slice(0, 5).forEach((u) =>
                  invoke('plugin:opener|open_url', { url: u }).catch(() => {})
                ),
            },
          ]
        : []),
      { sep: true },
      { label: t('ctx.delete'), danger: true, action: () => confirmDelete() },
    ]);
  } else if (e.target.closest('#pane-list')) {
    showCreatePill(e.clientX, e.clientY);
  }
});

function showCreatePill(x, y) {
  // три строки: создать, вставить, обновить Telegram. Отключение живёт в настройках
  const items = [
    { label: t('ctx.create'), ico: ['M12 5v14', 'M5 12h14'], action: () => newNote() },
    {
      label: t('ctx.pastebuffer'),
      ico: ['M9 3h6v3H9z', 'M7 5H6a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1h-1'],
      action: () => pasteAsNote(),
    },
  ];
  const plane = ['M22 2 11 13', 'M22 2 15 22l-4-9-9-4z'];
  const refresh = ['M21 12a9 9 0 1 1-2.6-6.4', 'M21 3v6h-6'];
  if (tgConnected) {
    items.push({ label: t('ctx.refresh'), ico: refresh, action: () => syncTg(true) });
  } else {
    items.push({ label: t('ctx.connect'), ico: plane, action: () => openTgModal() });
  }
  items.push({ sep: true });
  items.push({
    label: t('ctx.settings'),
    ico: [
      'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z',
      'M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z',
    ],
    icoClass: 'gear',
    action: () => openSettings(),
  });
  showMenu(x, y, items);
}

async function pasteAsNote() {
  let text = '';
  try {
    text = (await invoke('plugin:clipboard-manager|read_text')) || '';
  } catch (_) {
    /* clipboard unavailable */
  }
  if (!text.trim()) {
    newNote();
    return;
  }
  const n = await invoke('create_note');
  const lines = text.trim().split('\n');
  const title = lines[0].trim().slice(0, 60);
  const body = lines.slice(1).join('\n');
  const saved = await invoke('save_note', { id: n.id, title, body });
  notes.unshift(saved);
  selectNote(saved.id);
  const bodyEl = $('note-body');
  bodyEl.focus();
  bodyEl.setSelectionRange(bodyEl.value.length, bodyEl.value.length);
}

$('list-scroll').addEventListener('click', (e) => {
  if (e.target.closest('.note-item')) return;
  showCreatePill(e.clientX, e.clientY);
});

async function copyText(text) {
  try {
    await invoke('plugin:clipboard-manager|write_text', { text });
  } catch (_) {
    /* clipboard unavailable */
  }
}

async function tgToNote(id) {
  const n = tgNotes.find((x) => x.id === Number(id));
  if (!n) return;
  const created = await invoke('create_note');
  const sp = tgSplit(n.text);
  const saved = await invoke('save_note', {
    id: created.id,
    title: sp.title.slice(0, 60),
    body: n.text,
  });
  notes.unshift(saved);
  selectNote(saved.id);
}

function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms)),
  ]);
}

let tgSyncing = false;
let tgStatusFlash = ''; // '' | 'syncing' | 'updated' | 'error'

/* keep the section header in sync with the sync state (survives re-renders) */
function renderTgHead() {
  const head = document.querySelector('.tg-head');
  if (!head) return;
  const span = head.querySelector('span');
  const btn = head.querySelector('#tg-refresh');
  if (btn) btn.classList.toggle('spinning', tgSyncing || tgLoading);
  head.classList.toggle('error', tgStatusFlash === 'error' || tgStatusFlash === 'open-err');
  if (tgStatusFlash === 'syncing') span.textContent = t('tg.status.syncing');
  else if (tgStatusFlash === 'updated') span.textContent = t('tg.status.updated');
  else if (tgStatusFlash === 'error') span.textContent = t('tg.status.error');
  else if (tgStatusFlash === 'opened') span.textContent = t('tg.status.linkok');
  else if (tgStatusFlash === 'open-err') span.textContent = t('tg.status.linkfail');
  else if (tgLoading && !tgNotes.length) span.textContent = t('tg.status.loading');
  else span.textContent = 'Telegram · ' + tgNotes.length;
}

async function syncTg(force = false, interactive = true) {
  if (tgSyncing) return;
  tgSyncing = true;
  if (interactive) {
    tgStatusFlash = 'syncing';
    renderTgHead();
  }
  try {
    const st = await withTimeout(invoke('tg_status'), 8000);
    tgConnected = st.connected;
    const list = await withTimeout(invoke('tg_notes', { force }), 30000);
    tgNotes = list;
    if (tgViewId !== null && !tgNotes.find((x) => x.id === tgViewId)) {
      tgViewId = null;
      if (!currentId) showEditor(false);
    }
    if (interactive) tgStatusFlash = 'updated';
  } catch (e) {
    if (interactive) tgStatusFlash = 'error';
  }
  tgLoading = false; // the first sync settled: skeletons give way to notes, or to nothing
  tgSyncing = false;
  renderList();
  if (interactive && tgStatusFlash === 'updated') {
    setTimeout(() => {
      if (tgStatusFlash === 'updated') {
        tgStatusFlash = '';
        renderTgHead();
      }
    }, 2500);
  } else if (interactive && tgStatusFlash === 'error') {
    setTimeout(() => {
      if (tgStatusFlash === 'error') {
        tgStatusFlash = '';
        renderTgHead();
      }
    }, 3500);
  }
}

async function tgHide(id) {
  try {
    tgNotes = await invoke('tg_hide', { id: Number(id) });
    if (tgViewId === Number(id)) {
      tgViewId = null;
      if (!currentId) showEditor(false);
    }
    renderList();
  } catch (_) {}
}

async function tgDisconnect() {
  try {
    await invoke('tg_disconnect');
    tgConnected = false;
    tgNotes = [];
    tgLoading = false;
    tgViewId = null;
    if (!currentId) showEditor(false);
    renderList();
  } catch (_) {}
}

/* ---------- settings & theme ---------- */

const THEME_KEY = 'tasks.theme'; // the effective theme, read before the first paint (index.html)

function applyTheme(pref) {
  const eff =
    pref === 'system' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : pref;
  document.documentElement.dataset.theme = eff;
  try {
    localStorage.setItem(THEME_KEY, eff);
  } catch (_) {}
  // the window theme is what drives Mica and the webview's own colors
  if (appWindow.setTheme) appWindow.setTheme(pref === 'system' ? null : pref).catch(() => {});
}

matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
  if (settings.theme === 'system') applyTheme('system');
});



function openSettings() {
  flushSave();
  currentId = null;
  tgViewId = null;
  settingsOpen = true;
  $('editor').hidden = true;
  $('editor-empty').hidden = true;
  $('settings').hidden = false;
  $('set-proxy').value = settings.proxy;
  $('settings-error').textContent = '';
  updateButtons();
  renderList();
  $('settings').scrollTop = 0;
}

function leaveSettings() {
  settingsOpen = false;
  $('settings').hidden = true;
}

function closeSettings() {
  leaveSettings();
  const first = filteredNotes()[0];
  if (first) selectNote(first.id);
  else if (tgNotes.length) selectTg(tgNotes[0].id);
  else showEditor(false);
}

const KEY_LABELS = {
  new: 'New note',
  search: 'Search',
  pin: 'Pin note',
  delete: 'Delete note',
  settings: 'Settings',
  capture: 'Quick capture, works anywhere',
};
const DEFAULT_KEYS = {
  new: 'Ctrl+N',
  search: 'Ctrl+F',
  pin: 'Ctrl+P',
  delete: 'Ctrl+Delete',
  settings: 'Ctrl+,',
  capture: 'Ctrl+Alt+N',
};
let capturingKey = '';

function comboOf(e) {
  const parts = [];
  if (e.ctrlKey || e.metaKey) parts.push('Ctrl');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  let key = e.key;
  if (key.length === 1) key = key.toUpperCase();
  if (key === ' ') key = 'Space';
  if (['Control', 'Alt', 'Shift', 'Meta'].includes(key)) return '';
  parts.push(key);
  return parts.join('+');
}

function renderKeys() {
  const box = $('keys-list');
  if (!box) return;
  if (!settings.keys || !Object.keys(settings.keys).length) settings.keys = { ...DEFAULT_KEYS };
  box.innerHTML = '';
  for (const [action, label] of Object.entries(KEY_LABELS)) {
    const row = document.createElement('div');
    row.className = 'set-row key-row';
    const text = document.createElement('div');
    text.className = 'set-text';
    const span = document.createElement('span');
    span.className = 'set-label';
    span.textContent = label;
    text.appendChild(span);
    const chip = document.createElement('button');
    chip.className = 'key-chip';
    chip.textContent = settings.keys[action] || '—';
    chip.addEventListener('click', () => startKeyCapture(action, chip));
    row.append(text, chip);
    box.appendChild(row);
  }
}

function startKeyCapture(action, chip) {
  capturingKey = action;
  chip.classList.add('capturing');
  chip.textContent = 'Press keys…';
  const onKey = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'Escape') {
      document.removeEventListener('keydown', onKey, true);
      capturingKey = '';
      chip.classList.remove('capturing');
      renderKeys();
      return;
    }
    const combo = comboOf(e);
    if (!combo) return; // модификатор сам по себе — ждём дальше
    document.removeEventListener('keydown', onKey, true);
    capturingKey = '';
    chip.classList.remove('capturing');
    const taken = Object.entries(settings.keys).find(([a, k]) => k === combo && a !== action);
    if (taken) {
      $('settings-error').textContent = `${combo} is already used for ${KEY_LABELS[taken[0]] || taken[0]}`;
      renderKeys();
      return;
    }
    $('settings-error').textContent = '';
    saveSettings({ keys: { ...settings.keys, [action]: combo } });
  };
  document.addEventListener('keydown', onKey, true);
}

function renderSettings() {
  const order = ['dark', 'light', 'system'];
  $('seg-theme').style.setProperty('--i', String(Math.max(0, order.indexOf(settings.theme))));
  $('seg-theme').style.setProperty('--drag', '0px');
  $('seg-theme').querySelectorAll('.seg-btn').forEach((b) => {
    b.setAttribute('aria-pressed', String(b.dataset.value === settings.theme));
  });
  $('sw-confirm').setAttribute('aria-checked', String(settings.confirm_close));
  $('sw-tray').setAttribute('aria-checked', String(!!settings.close_to_tray));
  renderKeys();
  $('sw-autostart').setAttribute('aria-checked', String(settings.autostart));
  $('tg-state').textContent = tgConnected
    ? t('tg.state.connected', { n: plural(tgNotes.length, 'tg.count') })
    : tgNotes.length
      ? t('tg.state.cached', { n: plural(tgNotes.length, 'tg.count') })
      : t('tg.state.none');
  $('tg-off').hidden = !(tgConnected || tgNotes.length);
  $('app-version').textContent = appVersion;
}

async function saveSettings(patch) {
  const next = { ...settings, ...patch };
  settings = next;
  if (patch.theme) applyTheme(next.theme);
  renderSettings();
  try {
    settings = await invoke('set_settings', { s: next });
    $('settings-error').textContent = '';
  } catch (e) {
    $('settings-error').textContent = String(e);
    try {
      settings = await invoke('get_settings');
    if (!settings.keys || !Object.keys(settings.keys).length) settings.keys = { ...DEFAULT_KEYS }; // back to what is really stored
      if (patch.theme) applyTheme(settings.theme);
    } catch (_) {}
  }
  renderSettings();
}

/* сегмент темы: пилюлю можно тащить мышью, как в iOS — она едет за курсором
   и прилипает к ближайшему делению при отпускании */
const segEl = $('seg-theme');
const segItems = () => [...segEl.querySelectorAll('.seg-btn')];
let segDrag = null;

segEl.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  const r = segEl.getBoundingClientRect();
  const pad = 3;
  segDrag = { startX: e.clientX, r, pad, w: (r.width - pad * 2) / segItems().length };
  segEl.classList.add('dragging');
  segEl.setPointerCapture(e.pointerId);
});

segEl.addEventListener('pointermove', (e) => {
  if (!segDrag) return;
  const { r, pad, w } = segDrag;
  const max = w * (segItems().length - 1);
  const x = Math.max(0, Math.min(max, e.clientX - r.left - pad - w / 2));
  const base = Number(getComputedStyle(segEl).getPropertyValue('--i')) || 0;
  segEl.style.setProperty('--drag', x - base * w + 'px');
});

function segRelease(e) {
  if (!segDrag) return;
  const { r, pad, w } = segDrag;
  segDrag = null;
  segEl.classList.remove('dragging');
  try {
    segEl.releasePointerCapture(e.pointerId);
  } catch (_) {}
  const idx = Math.max(0, Math.min(segItems().length - 1, Math.floor((e.clientX - r.left - pad) / w)));
  segEl.style.setProperty('--drag', '0px');
  segEl.style.setProperty('--i', String(idx));
  const value = segItems()[idx].dataset.value;
  if (value !== settings.theme) saveSettings({ theme: value });
  else renderSettings();
}

segEl.addEventListener('pointerup', segRelease);
segEl.addEventListener('pointercancel', segRelease);
// отпускание за пределами окна не должно оставлять пилюлю висеть где попало
segEl.addEventListener('lostpointercapture', (e) => segRelease(e));
window.addEventListener('blur', () => {
  if (!segDrag) return;
  segEl.style.setProperty('--drag', '0px');
  segEl.classList.remove('dragging');
  segDrag = null;
});
$('sw-confirm').addEventListener('click', () => saveSettings({ confirm_close: !settings.confirm_close }));
$('sw-autostart').addEventListener('click', () => saveSettings({ autostart: !settings.autostart }));
$('sw-tray').addEventListener('click', () => saveSettings({ close_to_tray: !settings.close_to_tray }));
$('keys-reset').addEventListener('click', () => saveSettings({ keys: { ...DEFAULT_KEYS } }));
$('set-proxy').addEventListener('change', (e) => saveSettings({ proxy: e.target.value }));
$('tg-off').addEventListener('click', () => tgDisconnect());

/* ---------- telegram connect modal ---------- */

let tgStep = 'api';

function openTgModal() {
  if (tgConnected) return;
  tgStep = 'api';
  $('tg-overlay').hidden = false;
  $('tg-error').textContent = '';
  showTgStep();
}

function showTgStep() {
  ['api', 'phone', 'code', 'password'].forEach((s) => {
    $('tg-step-' + s).hidden = s !== tgStep;
  });
  const titles = {
    api: t('tg.connect.title'),
    phone: t('tg.login.title'),
    code: t('tg.code.title'),
    password: t('tg.password.title'),
  };
  $('tg-title').textContent = titles[tgStep];
  $('tg-next').textContent =
    tgStep === 'api' ? t('tg.save') : tgStep === 'phone' ? t('tg.send') : t('tg.next');
  const focusMap = { api: 'tg-api-id', phone: 'tg-phone', code: 'tg-code', password: 'tg-password' };
  setTimeout(() => $(focusMap[tgStep]).focus(), 50);
}

function tgSetError(msg) {
  $('tg-error').textContent = msg || '';
}

function closeTgModal() {
  $('tg-overlay').hidden = true;
}

async function tgConnectedDone() {
  tgConnected = true;
  closeTgModal();
  await syncTg();
}

async function tgNext() {
  tgSetError('');
  const btn = $('tg-next');
  btn.disabled = true;
  try {
    if (tgStep === 'api') {
      await invoke('tg_setup', { apiId: $('tg-api-id').value, apiHash: $('tg-api-hash').value });
      tgStep = 'phone';
      showTgStep();
    } else if (tgStep === 'phone') {
      await invoke('tg_request_code', { phone: $('tg-phone').value });
      tgStep = 'code';
      showTgStep();
    } else if (tgStep === 'code') {
      const r = await invoke('tg_verify', { code: $('tg-code').value });
      if (r.need_password) {
        tgStep = 'password';
        $('tg-hint').textContent = r.hint ? t('tg.hint', { hint: r.hint }) : '';
        showTgStep();
      } else {
        await tgConnectedDone();
      }
    } else if (tgStep === 'password') {
      const r = await invoke('tg_verify_password', { password: $('tg-password').value });
      if (r.need_password) {
        tgSetError(t('tg.err.password'));
        $('tg-password').value = '';
        $('tg-password').focus();
      } else {
        await tgConnectedDone();
      }
    }
  } catch (e) {
    tgSetError(String(e));
  }
  btn.disabled = false;
}

$('tg-cancel').addEventListener('click', closeTgModal);
$('tg-next').addEventListener('click', tgNext);
$('tg-overlay').addEventListener('pointerdown', (e) => {
  if (e.target === $('tg-overlay')) closeTgModal();
});

document.addEventListener('pointerdown', (e) => {
  if (menuEl && !menuEl.contains(e.target)) closeMenu();
}, true);

$('list-scroll').addEventListener('scroll', closeMenu, { passive: true });
window.addEventListener('blur', closeMenu);

async function togglePin() {
  if (!currentId) return;
  flushSave();
  const n = await invoke('toggle_pin', { id: currentId });
  const i = notes.findIndex((x) => x.id === n.id);
  if (i >= 0) notes[i] = n;
  updateButtons();
  renderList();
}

/* ---------- events ---------- */

$('btn-close').addEventListener('click', () => openQuit());
$('btn-min').addEventListener('click', () => appWindow.minimize());
$('btn-max').addEventListener('click', () => appWindow.toggleMaximize());

let quitting = false;

async function openQuit() {
  $('quit-overlay').hidden = false;
  $('q-confirm').focus();
}

function closeQuit() {
  $('quit-overlay').hidden = true;
}

// close without asking: the pending edit reaches the disk before the window goes away
async function quitNow() {
  quitting = true;
  clearTimeout(saveTimer);
  if (dirty && currentId) await persist().catch(() => {});
  dirty = false;
  await appWindow.close();
}

$('q-cancel').addEventListener('click', closeQuit);
$('q-confirm').addEventListener('click', () => {
  closeQuit();
  quitNow();
});
$('quit-overlay').addEventListener('pointerdown', (e) => {
  if (e.target === $('quit-overlay')) closeQuit();
});

// Alt+F4 and the close button ask first while the setting is on; either way the pending edit is saved
appWindow.onCloseRequested((event) => {
  if (quitting) return;
  event.preventDefault();
  if (settings.confirm_close) openQuit();
  else quitNow();
});

$('btn-new').addEventListener('click', (e) => { e.currentTarget.blur(); newNote(); });
$('btn-create').addEventListener('click', () => newNote());
$('btn-pin').addEventListener('click', (e) => { e.currentTarget.blur(); togglePin(); });
$('btn-settings').addEventListener('click', (e) => { e.currentTarget.blur(); openSettings(); });
$('btn-delete').addEventListener('click', (e) => { e.currentTarget.blur(); confirmDelete(); });

// лупа вздрагивает при нажатии на поле поиска: один короткий затухающий жест
{
  const searchIcon = document.querySelector('.search-wrap .icon');
  const shudder = () => {
    searchIcon.classList.remove('shake');
    void searchIcon.getBoundingClientRect(); // перезапуск анимации без реflow-паузы
    searchIcon.classList.add('shake');
  };
  $('search').addEventListener('pointerdown', shudder);
  searchIcon.addEventListener('animationend', () => searchIcon.classList.remove('shake'));
}

listEl.addEventListener('click', (e) => {
  if (e.target.closest('#tg-refresh')) {
    e.stopPropagation(); // don't let the click reach the list pill-menu handler
    syncTg(true);
    return;
  }
  const tgItem = e.target.closest('.note-item.tg');
  if (tgItem) { selectTg(Number(tgItem.dataset.tgId)); return; }
  const item = e.target.closest('.note-item');
  if (!item) return;
  if (item.dataset.id === currentId) {
    $('note-body').focus();
  } else {
    selectNote(item.dataset.id);
  }
});

$('note-title').addEventListener('input', onEdit);
Editor.bind($('note-body'), onEdit);

$('search').addEventListener('input', (e) => {
  query = e.target.value.trim();
  renderList();
});
$('search').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    const first = filteredNotes()[0];
    if (first) selectNote(first.id);
    e.preventDefault();
  } else if (e.key === 'Escape') {
    if (query) {
      query = '';
      e.target.value = '';
      renderList();
    }
    e.target.blur();
    e.stopPropagation();
  }
});

document.addEventListener('keydown', (e) => {
  if (!$('quit-overlay').hidden) {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeQuit();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      $('q-confirm').click();
    }
    return;
  }
  if (!$('tg-overlay').hidden) {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeTgModal();
    } else if (e.key === 'Enter' && document.activeElement.tagName === 'INPUT') {
      e.preventDefault();
      tgNext();
    }
    return;
  }
  if (!$('modal-overlay').hidden) {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeDialog();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      $('dlg-confirm').click();
    } else if (e.key === 'Tab') {
      e.preventDefault();
      (document.activeElement === $('dlg-confirm') ? $('dlg-cancel') : $('dlg-confirm')).focus();
    }
    return;
  }
  if (e.key === 'Escape') closeMenu();

  if (settingsOpen && e.key === 'Escape') {
    closeSettings();
    return;
  }
  const combo = comboOf(e);
  const action = Object.entries(settings.keys || {}).find(([, k]) => k === combo)?.[0] || '';

  if (action === 'settings') {
    e.preventDefault();
    if (settingsOpen) closeSettings();
    else openSettings();
    return;
  }
  if (capturingKey) return;

  const inField =
    document.activeElement === $('note-title') ||
    document.activeElement === $('note-body') ||
    document.activeElement === $('search');

  if (action === 'new' || (e.ctrlKey && e.code === 'KeyT')) {
    e.preventDefault();
    newNote();
  } else if ((e.ctrlKey || e.metaKey) && e.code === 'KeyW') {
    e.preventDefault();
    quitNow();
  } else if (action === 'search') {
    e.preventDefault();
    $('search').focus();
  } else if (action === 'pin' && currentId) {
    e.preventDefault();
    togglePin();
  } else if (action === 'delete' && currentId) {
    e.preventDefault();
    doDelete();
  } else if (!inField && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
    const arr = filteredNotes();
    if (!arr.length) return;
    const idx = arr.findIndex((n) => n.id === currentId);
    const next = Math.min(arr.length - 1, Math.max(0, idx + (e.key === 'ArrowDown' ? 1 : -1)));
    if (arr[next] && arr[next].id !== currentId) {
      e.preventDefault();
      selectNote(arr[next].id);
    }
  }
});

/* tray and the quick capture window live outside this page: they talk through events */
// трей зовёт это напрямую, событиями окно может не поймать
window.__tray = (what) => {
  if (what === 'new') newNote();
  else if (what === 'settings') openSettings();
};

async function listenExternal() {
  const ev = window.__TAURI__ && window.__TAURI__.event;
  if (!ev || !ev.listen) return;
  await ev.listen('tray:new', () => newNote());
  await ev.listen('tray:settings', () => openSettings());
  await ev.listen('notes:changed', async () => {
    try {
      notes = await invoke('list_notes');
      renderList();
      if (currentId && !noteById(currentId)) {
        currentId = null;
        showEditor(false);
        updateButtons();
      }
    } catch (_) {}
  });
}
listenExternal();

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') flushSave();
});

window.addEventListener('blur', flushSave);

/* ---------- init ---------- */

window.__uitest = (mode) => {
  if (window.__uitestRan) return;
  window.__uitestRan = true;
  __runUitest(mode);
};

function __runUitest(mode) {
  (async () => {
    await whenReady; // the list is loaded and the first note is selected
    // a throwaway note with an edit that is still inside the autosave debounce
    const pendingEdit = async () => {
      const n = await invoke('create_note');
      notes.unshift(n);
      selectNote(n.id);
      $('note-title').value = 'UITEST-CTRLW';
      $('note-body').value = 'saved-on-close';
      $('note-body').dispatchEvent(new Event('input', { bubbles: true }));
    };
    if (!notes.length) {
      const n = await invoke('create_note');
      notes.unshift(n);
      renderList();
      selectNote(n.id);
      $('note-title').value = 'Покупки';
      $('note-body').value = '— Кофе в зёрнах\n— Фильтр для воды';
      renderList();
    }
    if (mode === 'menu') {
      setTimeout(() => {
        const r = listEl.querySelector('.note-item').getBoundingClientRect();
        showMenu(r.right + 60, r.top + 60, [
          { label: 'Открепить', action: () => {} },
          { sep: true },
          { label: 'Удалить', danger: true, action: () => {} },
        ]);
      }, 200);
    } else if (mode === 'create-menu') {
      setTimeout(() => showCreatePill(160, 320), 200);
    } else if (mode === 'focus') {
      setTimeout(() => {
        showEditor(true);
        $('note-body').focus();
      }, 200);
    } else if (mode === 'dialog') {
      setTimeout(() => confirmDelete(), 200);
    } else if (mode === 'tg-modal') {
      setTimeout(() => openTgModal(), 200);
    } else if (mode === 'quit') {
      setTimeout(() => openQuit(), 200);
      // end-to-end check: confirm must actually destroy the window
      setTimeout(() => $('q-confirm').click(), 1500);
    } else if (mode === 'link-test') {
      setTimeout(async () => {
        try {
          await invoke('plugin:opener|open_url', { url: 'https://example.com' });
          appWindow.setTitle('LINK OK');
        } catch (e) {
          appWindow.setTitle('LINK ERR: ' + e);
        }
      }, 800);
    } else if (mode === 'tg-open') {
      await syncTg();
      if (tgNotes.length) setTimeout(() => selectTg(tgNotes[0].id), 200);
    } else if (mode === 'tg-link-click') {
      await syncTg();
      setTimeout(() => {
        const n = tgNotes.find((x) => /https?:\/\//.test(x.text));
        if (!n) {
          tgStatusFlash = 'open-err';
          renderTgHead();
          return;
        }
        selectTg(n.id);
        setTimeout(() => {
          const a = document.querySelector('.note-body-view a');
          if (a) a.click();
        }, 300);
      }, 300);
    } else if (mode === 'tg-hide') {
      await syncTg();
      if (tgNotes.length) setTimeout(() => tgHide(tgNotes[0].id), 200);
    } else if (mode === 'tg-cache-check') {
      await new Promise((r) => setTimeout(r, 1500));
      appWindow.setTitle(`TGCACHE n=${tgNotes.length} loading=${tgLoading}`);
    } else if (mode === 'tg-skeleton') {
      await new Promise((r) => setTimeout(r, 1200));
      tgSyncing = true; // hold the state for the screenshot: the background sync stays out
      tgLoading = true;
      tgNotes = [];
      tgConnected = true;
      renderList();
      $('list-scroll').scrollTop = $('list-scroll').scrollHeight; // bring the section into view
    } else if (mode === 'settings' || mode.startsWith('theme-')) {
      await new Promise((r) => setTimeout(r, 1200));
      if (mode !== 'settings') await saveSettings({ theme: mode.slice(6) }); // theme-light | theme-system | theme-dark
      openSettings();
    } else if (mode === 'tab-view') {
      await new Promise((r) => setTimeout(r, 1200));
      const n = await invoke('create_note'); // throwaway note for a screenshot; its id goes to the title
      notes.unshift(n);
      selectNote(n.id);
      $('note-title').value = 'План на неделю';
      $('note-body').value =
        'Понедельник\n\tКупить кофе в зёрнах\n\tПозвонить мастеру\n\t\tСогласовать время\nВторник\n\tСдать отчёт';
      appWindow.setTitle('TABVIEW ' + n.id);
    } else if (mode === 'tab') {
      await new Promise((r) => setTimeout(r, 1200));
      const n = await invoke('create_note'); // throwaway note, deleted below
      notes.unshift(n);
      selectNote(n.id);
      const el = $('note-body');
      el.focus();
      const key = (shiftKey) =>
        el.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Tab', code: 'Tab', shiftKey, bubbles: true, cancelable: true })
        );
      const steps = [];
      const check = (name, want) =>
        steps.push(el.value === want ? name + ':ok' : name + ':FAIL ' + JSON.stringify(el.value));
      el.value = 'a\nb\nc';
      el.setSelectionRange(0, 0);
      key(false);
      check('caret', '\ta\nb\nc');
      document.execCommand('undo');
      check('undo', 'a\nb\nc');
      el.value = 'a\nb\nc';
      el.setSelectionRange(3, el.value.length);
      key(false);
      check('multi', 'a\n\tb\n\tc');
      el.setSelectionRange(el.value.length, el.value.length);
      key(true);
      check('unindent', 'a\n\tb\nc');
      el.value = '    x';
      el.setSelectionRange(5, 5);
      key(true);
      check('spaces', 'x');
      el.value = 'b';
      el.setSelectionRange(1, 1);
      key(true);
      check('noop', 'b');
      clearTimeout(saveTimer);
      dirty = false;
      await doDelete();
      appWindow.setTitle('TAB ' + steps.join(' | '));
    } else if (mode === 'ctrl-w') {
      await pendingEdit();
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'w', code: 'KeyW', ctrlKey: true, bubbles: true, cancelable: true })
      );
    } else if (mode === 'close-x') {
      // the close button / Alt+F4 path with the confirmation switched off
      await saveSettings({ confirm_close: false });
      await pendingEdit();
      appWindow.close();
    }
  })();
};

(async function init() {
  notes = await invoke('list_notes');
  try {
    settings = await invoke('get_settings');
    appVersion = await window.__TAURI__.app.getVersion();
  } catch (_) {
    /* settings stay at their defaults */
  }
  applyTheme(settings.theme);
  // один проход жестов по иконкам при старте; дальше они отзываются на наведение
  document.body.classList.add('boot');
  setTimeout(() => document.body.classList.remove('boot'), 3400);
  try {
    // cached messages render at once; the network sync catches up on its own
    const cached = await invoke('tg_cached');
    tgNotes = cached.notes;
    tgConnected = cached.set_up;
    tgLoading = cached.set_up && !tgNotes.length;
  } catch (_) {
    /* telegram init failed — stays disconnected */
  }
  setInterval(() => syncTg(false, false), 60000); // background poll: silent
  setTimeout(() => syncTg(false, false), 4000); // give the background reconnect a moment, then re-sync
  if (notes.length) {
    selectNote(notes[0].id);
  } else {
    showEditor(false);
    updateButtons();
    renderList();
  }
  resolveReady();
})();
