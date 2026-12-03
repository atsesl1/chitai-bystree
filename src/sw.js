const prefix = 'chitai-bystree-';
const name = prefix + VERSION;
const base = self.registration.scope;
const shell = new URL('./', base).href;
const urls = new Set(ASSETS.map(asset => new URL(asset, base).href));

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(name);
    try {
      const assets = [...urls];
      for (let i = 0; i < assets.length; i += 12) {
        await Promise.all(assets.slice(i, i + 12).map(async url => {
          const response = await fetch(url, { cache: 'reload', redirect: 'error' });
          const isHtml = response.headers.get('content-type')?.includes('text/html') ?? false;
          if (!response.ok || isHtml !== (url === shell)) throw new Error('Unavailable offline asset');
          await cache.put(url, response);
        }));
      }
    } catch (error) {
      await caches.delete(name);
      throw error;
    }
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const obsolete = (await caches.keys()).filter(key => key.startsWith(prefix) && key !== name);
    await Promise.all(obsolete.map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET' || !urls.has(request.url)) return;

  event.respondWith((async () => {
    const cache = await caches.open(name);
    if (request.mode === 'navigate') {
      return fetch(request).catch(async () => (await cache.match(shell)) ?? Response.error());
    }
    return (await cache.match(request)) ?? fetch(request);
  })());
});
