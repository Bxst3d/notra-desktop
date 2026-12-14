// Проставляет в ui/index.html версии ассетов по их содержимому.
// Без этого WebView2 держит старые css и js по тому же адресу, и правки не доезжают
// до приложения, хотя в исходниках они есть. Запускается перед сборкой.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const UI = path.join(__dirname, '..', 'ui');
const HTML = path.join(UI, 'index.html');
const ASSETS = ['styles.css', 'theme-boot.js', 'i18n.js', 'editor.js', 'main.js', 'capture.js'];

let changed = 0;

for (const page of ['index.html', 'capture.html']) {
const file = path.join(UI, page);
if (!fs.existsSync(file)) continue;
let html = fs.readFileSync(file, 'utf8');
const before = html;

for (const name of ASSETS) {
  const file = path.join(UI, name);
  if (!fs.existsSync(file)) continue;
  const hash = crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex').slice(0, 8);
  const re = new RegExp(name.replace(/\./g, '\\.') + '\\?v=[\\w]+', 'g');
  const next = html.replace(re, `${name}?v=${hash}`);
  if (next !== html) {
    html = next;
    changed += 1;
  } else if (!html.includes(`${name}?v=`)) {
    // ссылка без версии — добавим
    html = html.replace(new RegExp(name + '(?=["\'])', 'g'), `${name}?v=${hash}`);
    changed += 1;
  }
  console.log(`${page.padEnd(13)} ${name.padEnd(14)} ${hash}`);
}

if (html !== before) changed += 1;
fs.writeFileSync(file, html);
}
console.log(changed ? `обновлено страниц: ${changed}` : 'ссылки уже актуальны');
