// Тема прошлого запуска ставится до первой отрисовки, иначе окно мигает светлым.
// Вынесено из index.html в отдельный файл: строгий CSP запрещает встроенные скрипты.
try {
  document.documentElement.dataset.theme = localStorage.getItem('tasks.theme') || 'dark';
} catch (_) {}
