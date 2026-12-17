const CACHE_PREFIX = 'nexus-shell-';
const CACHE_NAME = `${CACHE_PREFIX}v1`;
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

function updateShellCache(event, request, response) {
  if (response.status === 200 && !response.redirected) {
    const copy = response.clone();
    event.waitUntil(
      caches.open(CACHE_NAME)
        .then((cache) => cache.put(request, copy))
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
    if (url.pathname === '/' && !url.search && isHtml(response)) {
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
