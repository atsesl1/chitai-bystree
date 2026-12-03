import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';

execFileSync(process.execPath, ['native/build.mjs', '--web-only'], { stdio: 'inherit' });
const release = 'offline-dist/Установка читалки на iPhone';
const publicSite = process.argv.includes('--public');
const app = publicSite ? 'offline-dist/iphone-web' : release + '/app';
await mkdir(app + '/icons', { recursive: true });
let html = await readFile('offline-dist/reader.html', 'utf8');
html = html
  .replace("script-src 'unsafe-inline'", "script-src 'self' 'unsafe-inline'")
  .replace("img-src data: blob:", "img-src 'self' data: blob:")
  .replace("connect-src 'none'", "connect-src 'none'; worker-src 'self'; manifest-src 'self'")
  .replace('</head>', '  <link rel="manifest" href="./manifest.webmanifest">\n'
    + '  <link rel="apple-touch-icon" href="./icons/apple-touch.png">\n'
    + '  <script defer src="./install.js"></script>\n</head>')
  .replace('<span id="offline-status" hidden></span>', '<p id="offline-status" role="status">Подготавливаем офлайн-режим…</p>');
if (publicSite) {
  const { version } = JSON.parse(await readFile('package.json', 'utf8'));
  const install = '<h3>Установка на iPhone</h3>\n'
    + '    <p>В Safari откройте «Поделиться» → «На экран “Домой”», включите «Открывать как веб-приложение» и нажмите «Добавить».</p>\n'
    + '    <p>Откройте читалку с иконки при подключении к интернету и дождитесь надписи «Можно читать офлайн». Затем можно открывать скачанные PDF в авиарежиме.</p>';
  html = html.replace('<h3>Статьи из меню Safari</h3>', install + '\n    <h3>Статьи из меню Safari</h3>')
    .replace('id="offline-status" role=', `id="offline-status" data-ready="Можно читать офлайн · ${version}" data-failure="Офлайн-режим не готов. Подключитесь к интернету и обновите страницу." role=`);
}
await writeFile(app + '/index.html', html);

const assets = [
  './', './install.js', './manifest.webmanifest',
  './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch.png',
];
for (const path of assets.slice(2)) await copyFile('web/' + path.slice(2), app + path.slice(1));
await copyFile('native/lan/install.js', app + '/install.js');
const worker = await readFile('native/lan/sw.js', 'utf8');
const hash = createHash('sha256').update(worker);
for (const asset of assets) {
  hash.update(await readFile(asset === './' ? app + '/index.html' : app + asset.slice(1)));
}
await writeFile(app + '/sw.js',
  `const VERSION = '${hash.digest('hex').slice(0, 16)}';\nconst ASSETS = ${JSON.stringify(assets)};\n` + worker);
if (publicSite) {
  await copyFile('offline-dist/THIRD-PARTY.txt', app + '/THIRD-PARTY.txt');
  await writeFile(app + '/.nojekyll', '');
  console.log('Готово: ' + app);
  process.exit(0);
}
for (const path of ['start.mjs', 'Установить.command', 'Инструкция.txt']) {
  await copyFile('native/lan/' + path, release + '/' + path);
}
await copyFile('offline-dist/THIRD-PARTY.txt', release + '/THIRD-PARTY.txt');
execFileSync('/usr/bin/ditto', ['-c', '-k', '--norsrc', '--keepParent', release, 'offline-dist/chitai-bystree-iphone-offline.zip']);
console.log('Готово: offline-dist/chitai-bystree-iphone-offline.zip');
