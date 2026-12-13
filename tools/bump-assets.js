// Проставляет в ui/index.html версии ассетов по их содержимому.
// Без этого WebView2 держит старые css и js по тому же адресу, и правки не доезжают
// до приложения, хотя в исходниках они есть. Запускается перед сборкой.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const UI = path.join(__dirname, '..', 'ui');
const HTML = path.join(UI, 'index.html');
const ASSETS = ['styles.css', 'theme-boot.js', 'i18n.js', 'editor.js', 'main.js'];

let html = fs.readFileSync(HTML, 'utf8');
let changed = 0;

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
  console.log(`${name.padEnd(14)} ${hash}`);
}

fs.writeFileSync(HTML, html);
console.log(changed ? `обновлено ссылок: ${changed}` : 'ссылки уже актуальны');
