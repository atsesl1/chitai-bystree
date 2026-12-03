import { createHash } from 'node:crypto';
import { cp, copyFile, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { build } from 'esbuild';

await rm('dist', { recursive: true, force: true });
await cp('web', 'dist', { recursive: true });
await mkdir('dist/src', { recursive: true });
await mkdir('dist/vendor', { recursive: true });

const appModules = ['app.js', 'player.js', 'dom.js', 'text.js', 'pdf.js', 'pdf-text.js', 'pdf-backend.js', 'reading-plan.js', 'prepare.js', 'bookmark.js', 'library.js', 'recent.js'];
await Promise.all(appModules.map(file => copyFile(`src/${file}`, `dist/src/${file}`)));

const pdf = 'node_modules/pdfjs-dist';
for (const name of ['pdf', 'pdf.worker']) {
  await copyFile(`${pdf}/legacy/build/${name}.min.mjs`, `dist/vendor/${name}.mjs`);
}
for (const folder of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
  await cp(`${pdf}/${folder}`, `dist/vendor/${folder}`, { recursive: true });
}
await copyFile(`${pdf}/LICENSE`, 'dist/vendor/PDFJS-LICENSE');
await copyFile('node_modules/@mozilla/readability/LICENSE.md', 'dist/vendor/READABILITY-LICENSE');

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
await writeFile('dist/safari-shortcut.txt', '/* Читай быстрее */\n' + shortcut.outputFiles[0].text);

const files = (await readdir('dist', { recursive: true, withFileTypes: true }))
  .filter(entry => entry.isFile())
  .map(entry => entry.parentPath.replace(/^dist\/?/, '') + '/' + entry.name)
  .map(path => path.replace(/^\//, ''))
  .sort();
const worker = await readFile('src/sw.js', 'utf8');
const hash = createHash('sha256').update(worker);
for (const file of files) hash.update(file).update(await readFile(`dist/${file}`));
const assets = files.map(file => file === 'index.html' ? './' : `./${file}`);
await writeFile('dist/sw.js',
  `const VERSION = '${hash.digest('hex').slice(0, 16)}';\nconst ASSETS = ${JSON.stringify(assets)};\n` + worker);
console.log(`Built dist/ with ${files.length + 1} files`);
