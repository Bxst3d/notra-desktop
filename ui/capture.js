// Quick capture: one field, Enter saves, Esc closes. Lives in its own window.
const { invoke } = window.__TAURI__.core;
const { getCurrentWindow } = window.__TAURI__.window;
const win = getCurrentWindow();
const field = document.getElementById('cap');

async function close() {
  field.value = '';
  await win.hide();
}

async function save() {
  const text = field.value.trim();
  if (!text) {
    await close();
    return;
  }
  field.value = '';
  await win.hide();
  await invoke('quick_note', { body: text });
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

window.addEventListener('focus', () => field.focus());
field.focus();
