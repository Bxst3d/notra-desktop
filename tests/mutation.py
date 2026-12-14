# Мутационная проверка: ломаем код по одному месту и смотрим, падает ли набор тестов.
# Если после поломки тесты остаются зелёными - тест ничего не проверяет.
# Перед каждой мутацией файл копируется в .bak: если процесс убьют, следующий запуск
# восстановит исходники, а не оставит сломанный код в репозитории.
import pathlib
import re
import signal
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent

MUTATIONS = [
    ("жирность: не оборачивать выделение",
     "ui/editor.js",
     "    const frag = range.extractContents();\n    const wrap = document.createElement(tag);",
     "    const frag = range.extractContents();\n    const wrap = document.createElement('span');"),
    ("подчёркивание: команда не подключена",
     "ui/editor.js",
     '    bar.querySelector(\'[data-cmd="underline"]\').addEventListener(\'mousedown\', (e) => { e.preventDefault(); toggleInline(el, \'u\'); showBar(el); });',
     ""),
    ("ссылка: не создавать тег a",
     "ui/editor.js",
     "    const a = document.createElement('a');",
     "    const a = document.createElement('span');"),
    ("ссылка: не открывать по клику",
     "ui/editor.js",
     "        if (href && typeof openUrl === 'function') openUrl(href);",
     "        void href;"),
    ("ссылка: не снимать класс link при закрытии",
     "ui/editor.js",
     "    bar.classList.remove('link');\n",
     ""),
    ("панель: прятать, даже когда фокус в её поле",
     "ui/editor.js",
     "      if (!keepForField()) hideBar();\n    }, 150));",
     "      hideBar();\n    }, 150));"),
    ("задача: отключить зачёркивание",
     "ui/styles.css",
     ".note-body .task.done .txt::after { width: 100%; }",
     ".note-body .task.done .txt::after { width: 0; }"),
    ("задача: не переключать done по клику",
     "ui/editor.js",
     "      const done = task.classList.toggle('done');",
     "      const done = false;"),
    ("формат: не возвращать выделение после снятия",
     "ui/editor.js",
     "      if (first && last) {",
     "      if (false) {"),
    ("захват: Enter не сохраняет",
     "ui/capture.js",
     "    e.preventDefault();\n    save();",
     "    e.preventDefault();"),
    ("захват: прятать окно даже при сбое",
     "ui/capture.js",
     "    hint.textContent = 'Could not save, the text is kept';",
     "    hint.textContent = 'Could not save';\n    await win.hide();"),
    ("захват: системное меню не подавлено",
     "ui/capture.js",
     "window.addEventListener('contextmenu', (e) => e.preventDefault());",
     ""),
    ("каретка в задаче: не заводить в текст",
     "ui/editor.js",
     "      caretIntoText(el);\n      if (e.key === 'Enter' && !e.isComposing) {",
     "      if (e.key === 'Enter' && !e.isComposing) {"),
    ("починка структуры не запускается",
     "ui/editor.js",
     "      repairStructure(el);",
     ""),
    ("пустая задача: не выбрасывать",
     "ui/editor.js",
     "      if (!clean.textContent.replace(/\\u200b/g, '').trim()) {",
     "      if (false) {"),
    ("пустая задача: разрешить отметку",
     "ui/editor.js",
     "      if (!txtEl || !txtEl.textContent.replace(/\\u200b/g, '').trim()) return;  // нечего отмечать",
     ""),
    ("задача: не пересобирать содержимое",
     "ui/editor.js",
     "    rebuildTasks(root);",
     ""),
    ("вложенные задачи: не поднимать на уровень выше",
     "ui/editor.js",
     "    let nested = root.querySelector('.task .task');",
     "    let nested = null;"),
    ("каретка после задачи: остаётся в начале",
     "ui/editor.js",
     "    caretToEnd(txt);",
     ""),
    ("задача: только первый блок из выделения",
     "ui/editor.js",
     "    const hit = blocks.filter((b) => {",
     "    const hit = blocks.slice(0, 1).filter((b) => {"),
    ("Enter: остаться в задаче",
     "ui/editor.js",
     "          exitTask(task, txt);   // и Shift+Enter тоже: задача всегда одна строка",
     "          void task;"),
    ("удаление: не показывать плашку",
     "ui/main.js",
     "  if (copy) showToast(copy);",
     ""),
    ("отмена удаления: не восстанавливать",
     "ui/main.js",
     "  notes = await invoke('restore_note', { note });",
     "  notes = notes;"),
    ("сочетания: не сохранять новое",
     "ui/main.js",
     "    saveSettings({ keys: { ...settings.keys, [action]: combo } });",
     "    void combo;"),
    ("задача: не оборачивать текст без блока",
     "ui/editor.js",
     "    if (!blocks.length) {",
     "    if (false) {"),
    ("задача: не блокировать правку после отметки",
     "ui/editor.js",
     "      const done = task.classList.toggle('done');\n      setTaskEditable(task, !done);",
     "      const done = task.classList.toggle('done');"),
    ("заливка кружка: не поднимается",
     "ui/styles.css",
     ".note-body .task.done .box::after { transform: scaleY(1); }",
     ".note-body .task.done .box::after { transform: scaleY(0); }"),
    ("санитайзер: не выбрасывать script",
     "ui/editor.js",
     "        if (DROP.has(child.tagName)) {",
     "        if (false) {"),
    ("санитайзер: пропускать любые теги",
     "ui/editor.js",
     "        if (!ALLOWED.has(child.tagName)) {",
     "        if (false) {"),
    ("меню: не открывать",
     "ui/main.js",
     "function showMenu(x, y, items) {\n  closeMenu(true);",
     "function showMenu(x, y, items) {\n  return;\n  closeMenu(true);"),
    ("поиск: не фильтровать",
     "ui/main.js",
     "  return notes.filter((n) => `${n.title} ${Editor.plain(n.body)}`.toLowerCase().includes(q));",
     "  return notes;"),
    ("жирность: команда выходит сразу",
     "ui/editor.js",
     "  function toggleInline(el, tag) {\n    const range = selectionInBody(el);",
     "  function toggleInline(el, tag) {\n    return false;\n    const range = selectionInBody(el);"),
]

TOUCHED = sorted({rel for _, rel, _, _ in MUTATIONS})


def backup_path(rel):
    return ROOT / (rel + ".bak")


def restore_all():
    for rel in TOUCHED:
        bak = backup_path(rel)
        if bak.exists():
            (ROOT / rel).write_text(bak.read_text(encoding="utf-8"), encoding="utf-8", newline="")
            bak.unlink()


def on_signal(signum, frame):
    restore_all()
    print("\nпрервано, исходники восстановлены")
    sys.exit(130)


signal.signal(signal.SIGTERM, on_signal)
signal.signal(signal.SIGINT, on_signal)

restore_all()   # если прошлый запуск убили посреди мутации


def run_tests():
    try:
        out = subprocess.run(["node", "tests/ui.test.js"], cwd=ROOT, capture_output=True, text=True, timeout=300)
    except subprocess.TimeoutExpired:
        return 0, 0          # набор не доехал до конца — значит поломка есть
    text = out.stdout + out.stderr
    m = re.search(r"(\d+)/(\d+) проверок прошло", text)
    if m:
        return int(m.group(1)), int(m.group(2))
    return 0, 0


base_pass, base_total = run_tests()
print(f"без мутаций: {base_pass}/{base_total}\n")
if base_pass != base_total or base_pass == 0:
    print("набор уже красный — мутации бессмысленны")
    sys.exit(1)

results = []
for name, rel, old, new in MUTATIONS:
    path = ROOT / rel
    original = path.read_text(encoding="utf-8")
    if old not in original:
        results.append((name, "НЕ НАЙДЕНО В КОДЕ", base_pass, base_total))
        continue
    backup_path(rel).write_text(original, encoding="utf-8", newline="")
    path.write_text(original.replace(old, new, 1), encoding="utf-8", newline="")
    try:
        passed, total = run_tests()
    finally:
        path.write_text(original, encoding="utf-8", newline="")
        backup_path(rel).unlink(missing_ok=True)
    verdict = "ловится" if passed < base_pass else "ПРОПУЩЕНО"
    results.append((name, verdict, passed, total))

print(f"{'мутация':52} {'итог':16} тесты")
for name, verdict, passed, total in results:
    print(f"{name:52} {verdict:16} {passed}/{total}")

caught = sum(1 for r in results if r[1] == "ловится")
missed = [r[0] for r in results if r[1] != "ловится"]
print(f"\nпоймано {caught} из {len(results)}")
for m in missed:
    print("  пропущено:", m)
sys.exit(0 if caught == len(results) else 1)
