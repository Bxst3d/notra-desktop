// Quick capture: one field, Enter saves, Esc closes. Lives in its own window.
const { invoke } = window.__TAURI__.core;
const { getCurrentWindow } = window.__TAURI__.window;
const win = getCurrentWindow();
const field = document.getElementById('cap');
const hint = document.getElementById('cap-hint');
const HINT = hint ? hint.textContent : '';

async function close() {
  field.value = '';
  hint.textContent = HINT;
  await win.hide();
}

async function save() {
  const text = field.value.trim();
  if (!text) {
    await close();
    return;
  }
  // сначала запись, потом скрытие: если запись не прошла, текст нельзя терять
  try {
    await invoke('quick_note', { body: text });
    field.value = '';
    await win.hide();
  } catch (e) {
    hint.textContent = 'Could not save, the text is kept';
    field.focus();
  }
}

// своё меню не нужно, а виндовое в этом окне лишнее
window.addEventListener('contextmenu', (e) => e.preventDefault());

document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    save();
  } else if (e.key === 'Escape') {
    e.preventDefault();
    close();
  }
});

document.getElementById('cap-close').addEventListener('click', close);

window.addEventListener('focus', () => field.focus());
field.focus();
