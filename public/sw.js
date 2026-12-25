const CACHE_PREFIX = 'nexus-shell-';
const CACHE_VERSION = 'v1';
const CACHE_NAME = `${CACHE_PREFIX}${CACHE_VERSION}`;
const MAX_ASSET_CACHE_ENTRIES = 120;
const PRECACHE_URLS = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/favicon.svg',
  '/icons/icon-192.svg',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
            .map((staleKey) => caches.delete(staleKey)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

async function matchShellCache(request) {
  try {
    const cache = await caches.open(CACHE_NAME);
    return await cache.match(request);
  } catch {
    return undefined;
  }
}

async function trimAssetCache(cache) {
  if (typeof cache.keys !== 'function' || typeof cache.delete !== 'function') {
    return;
  }
  const keys = await cache.keys();
  const assetKeys = keys.filter((req) => {
    const reqUrl = typeof req === 'string' ? req : req.url;
    try {
      return new URL(reqUrl, self.location.origin).pathname.startsWith('/assets/');
    } catch {
      return false;
    }
  });
  const overflow = assetKeys.length - MAX_ASSET_CACHE_ENTRIES;
  if (overflow <= 0) return;
  await Promise.all(assetKeys.slice(0, overflow).map((stale) => cache.delete(stale)));
}

function updateShellCache(event, request, response) {
  if (response.status === 200 && !response.redirected) {
    const copy = response.clone();
    event.waitUntil(
      caches.open(CACHE_NAME)
        .then(async (cache) => {
          await cache.put(request, copy);
          await trimAssetCache(cache);
        })
        .catch(() => undefined),
    );
  }
}

function isHtml(response) {
  return response.headers.get('content-type')?.includes('text/html');
}

async function navigate(event, url) {
  try {
    const response = await fetch(event.request);
    if (!url.search && isHtml(response)) {
      updateShellCache(event, '/index.html', response);
    }
    return response;
  } catch {
    return (await matchShellCache('/index.html')) ?? Response.error();
  }
}

async function loadAsset(event) {
  const cached = await matchShellCache(event.request);
  if (cached && !isHtml(cached)) return cached;

  const response = await fetch(event.request);
  if (!isHtml(response)) updateShellCache(event, event.request, response);
  return response;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || request.headers.has('range')) return;

  const url = new URL(request.url);
  if (
    url.origin !== self.location.origin ||
    url.pathname === '/auth' ||
    url.pathname.startsWith('/auth/')
  ) return;

  if (request.mode === 'navigate') {
    event.respondWith(navigate(event, url));
  } else if (!url.search && (
    url.pathname.startsWith('/assets/') ||
    url.pathname.startsWith('/icons/') ||
    url.pathname === '/favicon.svg' ||
    url.pathname === '/manifest.webmanifest'
  )) {
    event.respondWith(loadAsset(event));
  }
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const route =
    typeof event.notification?.data?.route === 'string' &&
    event.notification.data.route.startsWith('/')
      ? event.notification.data.route
      : '/';

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((clientList) => {
        for (const client of clientList) {
          if ('focus' in client) {
            client.focus();
            if ('navigate' in client && route) {
              return client.navigate(route).catch(() => undefined);
            }
            return undefined;
          }
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow(route);
        }
        return undefined;
      }),
  );
});
