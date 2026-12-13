import { execFileSync } from 'node:child_process';
import { cp, copyFile, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { build } from 'esbuild';

const output = resolve('offline-dist');
const vendor = 'node_modules/pdfjs-dist';
await mkdir(output, { recursive: true });

const shortcut = await build({
  entryPoints: ['src/safari.js'],
  bundle: true,
  minify: true,
  write: false,
  format: 'iife',
  target: 'safari18',
  loader: { '.css': 'text' },
  charset: 'utf8',
  legalComments: 'inline',
});
const shortcutText = '/* Читай быстрее */\n' + shortcut.outputFiles[0].text;
const assets = {};
const notices = [];
for (const [kind, folder] of [
  ['cMapUrl', 'cmaps'],
  ['standardFontDataUrl', 'standard_fonts'],
  ['wasmUrl', 'wasm'],
]) {
  for (const file of await readdir(`${vendor}/${folder}`)) {
    const data = await readFile(`${vendor}/${folder}/${file}`);
    if (file.startsWith('LICENSE')) {
      notices.push(`${folder}/${file}\n${data.toString('utf8')}`);
    } else {
      assets[`${kind}/${file}`] = data.toString('base64');
    }
  }
}
notices.push(await readFile(`${vendor}/LICENSE`, 'utf8'));
notices.push(await readFile('node_modules/@mozilla/readability/LICENSE.md', 'utf8'));
await writeFile(`${output}/THIRD-PARTY.txt`, notices.join('\n\n'));
await writeFile(`${output}/safari-shortcut.txt`, shortcutText);

const standalone = await build({
  entryPoints: ['src/app.js'],
  bundle: true,
  minify: true,
  write: false,
  format: 'iife',
  platform: 'browser',
  target: 'safari18',
  charset: 'utf8',
  legalComments: 'inline',
  define: { READER_SHORTCUT: JSON.stringify(shortcutText) },
  plugins: [{
    name: 'offline-pdf',
    setup(builder) {
      builder.onResolve({ filter: /^\.\/pdf-backend\.js$/ }, () => ({
        path: resolve('native/pdf-backend.js'),
      }));
      builder.onResolve({ filter: /^reader:pdf-assets$/ }, args => ({
        path: args.path,
        namespace: 'offline',
      }));
      builder.onLoad({ filter: /.*/, namespace: 'offline' }, () => ({
        contents: JSON.stringify(assets),
        loader: 'json',
      }));
    },
  }],
});
const template = await readFile('web/index.html', 'utf8');
const sheets = [...template.matchAll(/<link rel="stylesheet" href="\.\/([^"]+\.css)"/g)];
if (!sheets.length) throw new Error('В web/index.html не найдены стили читалки.');
const styles = (await Promise.all(sheets.map(([, file]) => readFile('web/' + file, 'utf8')))).join('\n');
const contentPolicy = "default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob:; font-src data: blob:; connect-src 'none'";
const html = template
  .replace(/<link\b[^>]*>|<script type="module"[^>]*><\/script>/g, '')
  .replace('</head>', () => `  <meta http-equiv="Content-Security-Policy" content="${contentPolicy}">\n  <style>${styles}</style>\n</head>`)
  .replace(/<h3>PDF с экрана «Домой»<\/h3>[\s\S]*?(?=<h3>Статьи)/,
    '    <p>В приложении можно открывать PDF из «Файлов» и вставлять текст без подключения к интернету.</p>\n')
  .replace(/<a [^>]*href="\.\/safari-shortcut\.txt"[^>]*>.*?<\/a>/, '')
  .replace(/<[^>]+id="copy-status"/, '<textarea id="shortcut-fallback" aria-label="Скрипт для команды Safari" rows="4" readonly hidden></textarea>\n    $&')
  .replace('</body>', () => `<script>${standalone.outputFiles[0].text.replace(/<\/script/gi, '<\\/script')}</script>\n</body>`);
await writeFile(`${output}/reader.html`, html);

if (process.argv.includes('--web-only')) process.exit(0);

function run(command, args) {
  execFileSync(command, args, { stdio: 'inherit' });
}

const ios = `${output}/iPhone`;
const icon = `${ios}/Assets.xcassets/AppIcon.appiconset`;
await mkdir(icon, { recursive: true });
await cp('native/ios/Reader.xcodeproj', `${ios}/Reader.xcodeproj`, { recursive: true });
for (const file of ['Reader.xcconfig', 'PrivacyInfo.xcprivacy']) {
  await copyFile(`native/ios/${file}`, `${ios}/${file}`);
}
await copyFile('native/ReaderApp.swift', `${ios}/ReaderApp.swift`);
for (const resource of ['reader.html', 'safari-shortcut.txt', 'THIRD-PARTY.txt']) {
  await copyFile(`${output}/${resource}`, `${ios}/${resource}`);
}
await writeFile(`${ios}/Assets.xcassets/Contents.json`, '{"info":{"author":"xcode","version":1}}');
await writeFile(`${icon}/Contents.json`, JSON.stringify({
  images: [{ filename: 'AppIcon.png', idiom: 'universal', platform: 'ios', size: '1024x1024' }],
  info: { author: 'xcode', version: 1 },
}));
await writeFile(`${ios}/Установка.txt`, await readFile('native/ios/install.txt', 'utf8'));

if (process.platform === 'darwin') {
  run('/usr/bin/sips', ['-z', '1024', '1024', 'web/icons/icon-512.png', '--out', `${icon}/AppIcon.png`]);
  run('/usr/bin/ditto', ['-c', '-k', '--keepParent', ios, `${output}/chitai-bystree-iphone-xcode.zip`]);

  const mac = `${output}/Читай быстрее.app`;
  const resources = `${mac}/Contents/Resources`;
  const executable = `${mac}/Contents/MacOS`;
  await mkdir(resources, { recursive: true });
  await mkdir(executable, { recursive: true });
  await copyFile('native/mac-info.plist', `${mac}/Contents/Info.plist`);
  for (const resource of ['reader.html', 'safari-shortcut.txt', 'THIRD-PARTY.txt']) {
    await copyFile(`${output}/${resource}`, `${resources}/${resource}`);
  }
  run('/usr/bin/sips', ['-s', 'format', 'icns', 'web/icons/icon-512.png', '--out', `${resources}/Reader.icns`]);
  const architecture = process.arch === 'arm64' ? 'arm64' : 'x86_64';
  run('/usr/bin/xcrun', ['--sdk', 'macosx', 'swiftc', '-parse-as-library', '-O',
    '-module-cache-path', `${output}/.modulecache`, '-target', `${architecture}-apple-macos14.0`,
    'native/ReaderApp.swift', '-o', `${executable}/Reader`]);
  run('/usr/bin/codesign', ['--force', '--sign', '-', mac]);
  run('/usr/bin/ditto', ['-c', '-k', '--keepParent', mac, `${output}/chitai-bystree-mac.zip`]);
}
console.log(`Offline files in ${output}`);
