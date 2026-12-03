import { execFileSync, spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:https';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { isIPv4 } from 'node:net';
import { networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: {
  host: { type: 'string' },
  port: { type: 'string', default: '8443' },
  'no-reveal': { type: 'boolean' },
} });

function privateIP(address) {
  return isIPv4(address) && /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(address);
}

function findMacIP() {
  const interfaces = networkInterfaces();
  for (const name of Object.keys(interfaces).filter(name => /^en\d+$/.test(name)).sort()) {
    const match = interfaces[name].find(({ address, internal }) => !internal && privateIP(address));
    if (match) return match.address;
  }
}

const address = values.host ?? findMacIP();
const port = Number(values.port);
if (!address || !privateIP(address) || !Number.isInteger(port) || port < 1024 || port > 65535) {
  console.error('Подключите Mac к домашнему Wi-Fi и запустите установщик снова.');
  process.exit(1);
}

let hostname;
try {
  const local = execFileSync('/usr/sbin/scutil', ['--get', 'LocalHostName'], { encoding: 'utf8' }).trim();
  if (/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(local)) hostname = local + '.local';
} catch {}

const origin = `https://${hostname ?? address}:${port}/`;
const setupFiles = await mkdtemp(join(tmpdir(), 'chitai-iphone-'));
const knownFiles = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/install.js', ['install.js', 'text/javascript; charset=utf-8']],
  ['/sw.js', ['sw.js', 'text/javascript; charset=utf-8']],
  ['/manifest.webmanifest', ['manifest.webmanifest', 'application/manifest+json']],
  ...['icon-192.png', 'icon-512.png', 'apple-touch.png'].map(name => [
    '/icons/' + name, ['icons/' + name, 'image/png'],
  ]),
]);

function openssl(...args) {
  return execFileSync('/usr/bin/openssl', args, {
    cwd: setupFiles, stdio: ['ignore', 'pipe', 'pipe'],
  });
}

async function createIdentity() {
  const name = 'Chitai Bystree ' + randomBytes(4).toString('hex');
  await writeFile(join(setupFiles, 'ca.cnf'), `[req]
distinguished_name = dn
prompt = no
x509_extensions = ca
[dn]
CN = ${name}
[ca]
basicConstraints = critical,CA:TRUE,pathlen:0
keyUsage = critical,keyCertSign,cRLSign
subjectKeyIdentifier = hash
`);
  await writeFile(join(setupFiles, 'server.cnf'), `[server]
basicConstraints = critical,CA:FALSE
keyUsage = critical,digitalSignature,keyEncipherment
extendedKeyUsage = serverAuth
authorityKeyIdentifier = keyid,issuer
subjectAltName = IP:${address}${hostname ? ',DNS:' + hostname : ''}
`);
  openssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '2',
    '-config', 'ca.cnf', '-keyout', 'ca.key', '-out', 'ca.pem');
  try {
    openssl('req', '-new', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-subj',
      '/CN=' + (hostname ?? address), '-keyout', 'server.key', '-out', 'server.csr');
    openssl('x509', '-req', '-in', 'server.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key',
      '-set_serial', '0x' + randomBytes(16).toString('hex'), '-days', '1', '-sha256',
      '-extfile', 'server.cnf', '-extensions', 'server', '-out', 'server.pem');
  } finally {
    await rm(join(setupFiles, 'ca.key'), { force: true });
  }

  const certificate = openssl('x509', '-in', 'ca.pem', '-outform', 'DER');
  const uuid = randomUUID();
  const profile = join(setupFiles, name + '.mobileconfig');
  const icon = await readFile(new URL('./app/icons/apple-touch.png', import.meta.url));
  await writeFile(profile, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>PayloadType</key><string>Configuration</string>
<key>PayloadVersion</key><integer>1</integer>
<key>PayloadIdentifier</key><string>local.chitaibystree.${uuid}</string>
<key>PayloadUUID</key><string>${uuid}</string>
<key>PayloadDisplayName</key><string>${name}</string>
<key>PayloadDescription</key><string>Временный сертификат для установки с Mac и иконка читалки на экране «Домой».</string>
<key>PayloadContent</key><array><dict>
<key>PayloadType</key><string>com.apple.security.root</string>
<key>PayloadVersion</key><integer>1</integer>
<key>PayloadIdentifier</key><string>local.chitaibystree.${uuid}.certificate</string>
<key>PayloadUUID</key><string>${randomUUID()}</string>
<key>PayloadDisplayName</key><string>${name}</string>
<key>PayloadCertificateFileName</key><string>Chitai-Bystree.cer</string>
<key>PayloadContent</key><data>${certificate.toString('base64')}</data>
</dict><dict>
<key>PayloadType</key><string>com.apple.webClip.managed</string>
<key>PayloadVersion</key><integer>1</integer>
<key>PayloadIdentifier</key><string>local.chitaibystree.${uuid}.reader</string>
<key>PayloadUUID</key><string>${randomUUID()}</string>
<key>PayloadDisplayName</key><string>Читай быстрее</string>
<key>Label</key><string>Читай быстрее</string>
<key>URL</key><string>${origin}</string>
<key>Icon</key><data>${icon.toString('base64')}</data>
<key>FullScreen</key><true/>
<key>IsRemovable</key><true/>
<key>Precomposed</key><true/>
</dict></array>
</dict></plist>
`);
  return {
    name, profile,
    key: await readFile(join(setupFiles, 'server.key')),
    cert: await readFile(join(setupFiles, 'server.pem')),
  };
}

try {
  const identity = await createIdentity();
  const contents = new Map();
  for (const [url, [file, type]] of knownFiles) {
    contents.set(url, { data: await readFile(new URL('./app/' + file, import.meta.url)), type });
  }
  const server = createServer({ key: identity.key, cert: identity.cert }, (request, response) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405, { Allow: 'GET, HEAD' }).end();
      return;
    }
    const asset = contents.get(request.url.split('?')[0]);
    if (!asset) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, {
      'Content-Type': asset.type,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    response.end(request.method === 'GET' ? asset.data : undefined);
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, address, resolve);
  });
  console.log(`Оставьте это окно открытым до завершения установки.
1. Отправьте файл профиля на свой iPhone через AirDrop:
   ${identity.profile}
2. Установите профиль в настройках iPhone и включите полное доверие для ${identity.name}.
3. Запустите «Читай быстрее» с новой иконки на iPhone.
   Если иконка не появилась или адрес не открылся, добавьте страницу вручную через Safari:
   ${origin}${hostname ? '\n   Запасной адрес: https://' + address + ':' + port + '/' : ''}
   Когда появится «Можно читать офлайн», проверьте PDF в авиарежиме.`);
  if (!values['no-reveal']) {
    const finder = spawn('/usr/bin/open', ['-R', identity.profile], { stdio: 'ignore' });
    finder.on('error', () => {});
    finder.unref();
  }
  await new Promise(resolve => {
    process.once('SIGINT', resolve);
    process.once('SIGTERM', resolve);
  });
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
} catch (error) {
  console.error('Не удалось запустить установщик:', error.stderr?.toString().trim() || error.message);
  process.exitCode = 1;
} finally {
  await rm(setupFiles, { recursive: true, force: true });
}
