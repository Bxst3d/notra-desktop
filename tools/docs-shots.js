// Скриншоты для README: тот же ui/ в Chromium, данные — демонстрационные.
// Запуск: node shots/docs-shots.js

const path = require('path');
const fs = require('fs');

let chromium;
try {
  ({ chromium } = require('playwright'));
} catch (_) {
  ({ chromium } = require(path.join(process.env.APPDATA || '', 'npm', 'node_modules', 'playwright')));
}

const ROOT = path.resolve(__dirname, '..');
const UI = 'file:///' + path.join(ROOT, 'ui', 'index.html').replace(/\\/g, '/');
const OUT = path.join(ROOT, 'docs', 'screenshots');

const NOTES = [
  {
    id: '1',
    title: 'prod is on fire',
    body: `who deployed at 3am

it was me
i deployed at 3am

rollback, blame the CDN, go to sleep`,
    created: 1765520000000,
    updated: 1765520000000,
    pinned: true,
  },
  {
    id: '2',
    title: 'css crimes',
    body: `<div>centering a div took forty minutes</div><div>flexbox works, grid works, my brain does not</div><div class="task done"><span class="box"></span><span class="txt">never touch the layout again</span></div><div class="task"><span class="box"></span><span class="txt">the z-index is load-bearing</span></div><div class="task"><span class="box"></span><span class="txt">100vh is a lie on mobile</span></div><div>next up: dark mode nobody asked for</div>`,
    created: 1765490000000,
    updated: 1765510000000,
    pinned: false,
  },
  {
    id: '3',
    title: 'standup',
    body: `yesterday: fought the build
today: fight the build
blockers: the build`,
    created: 1765400000000,
    updated: 1765400000000,
    pinned: false,
  },
  {
    id: '4',
    title: 'do not touch',
    body: `works since 2019
nobody knows why
leave it alone`,
    created: 1765300000000,
    updated: 1765300000000,
    pinned: false,
  },
];

const TG = [
  {
    id: 901,
    date: 1765515000,
    text:
      'the client wants blockchain in a todo app. i am going to https://tauri.app/start/ and pretending i did not read that',
    media: false,
    hidden: false,
  },
  { id: 902, date: 1765500000, text: 'deploy is green, nobody knows why', media: false, hidden: false },
];

function stub(theme) {
  const S = (window.__state = {
    notes: JSON.parse(JSON.stringify(window.__notes)),
    settings: { theme: window.__theme, confirm_close: true, autostart: false, proxy: '', close_to_tray: false, keys: { new: 'Ctrl+N', search: 'Ctrl+F', pin: 'Ctrl+P', delete: 'Ctrl+Delete', settings: 'Ctrl+,', capture: 'Ctrl+Alt+N' } },
    tg: JSON.parse(JSON.stringify(window.__tg)),
    calls: [],
    seq: 10,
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
            if (n) Object.assign(n, { title: args.title, body: args.body });
            return n ? copy(n) : null;
          }
          case 'delete_note':
            S.notes = S.notes.filter((x) => x.id !== args.id);
            return null;
          case 'toggle_pin':
            return null;
          case 'tg_cached':
            return { notes: copy(S.tg), set_up: true };
          case 'tg_status':
            return { connected: true, api_configured: true, count: S.tg.length };
          case 'tg_notes':
            return copy(S.tg);
          default:
            return null;
        }
      },
    },
    window: {
      getCurrentWindow: () => ({
        setTheme: () => Promise.resolve(),
        setTitle() {},
        close() {},
        minimize() {},
        toggleMaximize() {},
        onCloseRequested: async () => () => {},
      }),
    },
    app: { getVersion: async () => '1.7.0' },
  };
}

async function shot(browser, name, theme, act) {
  const page = await browser.newPage({ viewport: { width: 1402, height: 927 }, deviceScaleFactor: 1 });
  await page.addInitScript(`window.__notes=${JSON.stringify(NOTES)};window.__tg=${JSON.stringify(TG)};window.__theme=${JSON.stringify(theme)};`);
  await page.addInitScript(stub);
  await page.goto(UI);
  await page.waitForSelector('.note-item');
  await page.waitForTimeout(700);
  await page.evaluate(() => document.body.classList.remove('boot'));
  if (act) await act(page);
  await page.mouse.move(700, 780);
  await page.waitForTimeout(450);
  await page.screenshot({ path: path.join(OUT, name) });
  await page.close();
  console.log('  ' + name);
}

(async () => {
  const browser = await chromium.launch();
  console.log('снимаю:');

  await shot(browser, 'main.png', 'dark', async (p) => {
    await p.click('.note-item[data-id="2"]');
    await p.waitForTimeout(200);
  });

  await shot(browser, 'light.png', 'light', async (p) => {
    await p.click('.note-item[data-id="2"]');
    await p.waitForTimeout(200);
  });

  await shot(browser, 'settings.png', 'dark', async (p) => {
    await p.click('#btn-settings');
  });

  await shot(browser, 'telegram.png', 'dark', async (p) => {
    await p.click('.note-item.tg');
  });

  await shot(browser, 'menu.png', 'dark', async (p) => {
    await p.click('#pane-list', { button: 'right', position: { x: 150, y: 640 } });
    await p.waitForSelector('.ctx-menu');
  });

  await shot(browser, 'toast.png', 'dark', async (p) => {
    await p.click('#btn-delete');
    await p.waitForTimeout(450);
  });

  await shot(browser, 'tasks.png', 'dark', async (p) => {
    await p.click('.note-item[data-id="2"]');
    await p.waitForTimeout(200);
  });

  await browser.close();
  const old = path.join(OUT, 'pill.png');
  if (fs.existsSync(old)) fs.unlinkSync(old);
  console.log('готово');
})();
