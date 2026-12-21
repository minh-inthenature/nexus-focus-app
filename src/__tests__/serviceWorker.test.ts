import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

const source = readFileSync(new URL('../../public/sw.js', import.meta.url), 'utf8');
const origin = 'https://nexus.example';

interface WorkerEvent {
  request?: Pick<Request, 'url' | 'method' | 'mode' | 'headers'>;
  waitUntil: (work: Promise<unknown>) => void;
  respondWith?: (response: Promise<Response>) => void;
}

function createWorker() {
  const listeners = new Map<string, (event: WorkerEvent) => void>();
  const cache = {
    match: vi.fn().mockResolvedValue(undefined),
    put: vi.fn().mockResolvedValue(undefined),
    keys: vi.fn().mockResolvedValue([]),
    delete: vi.fn().mockResolvedValue(true),
  };
  const caches = {
    open: vi.fn().mockResolvedValue(cache),
    keys: vi.fn().mockResolvedValue(['another-app', 'nexus-shell-v0', 'nexus-shell-v1']),
    delete: vi.fn().mockResolvedValue(true),
  };
  const fetch = vi.fn().mockResolvedValue(new Response('script'));
  const claim = vi.fn().mockResolvedValue(undefined);

  runInNewContext(source, {
    self: { location: { origin }, clients: { claim }, addEventListener: listeners.set.bind(listeners) },
    caches,
    fetch,
    URL,
    Response,
  });

  function dispatch(type: string, request?: WorkerEvent['request']) {
    const respondWith = vi.fn<NonNullable<WorkerEvent['respondWith']>>();
    const work: Promise<unknown>[] = [];
    listeners.get(type)?.({ request, waitUntil: (promise) => work.push(promise), respondWith });
    return { respondWith, work };
  }

  return { cache, caches, claim, fetch, dispatch };
}

function request(path: string, mode: RequestMode = 'same-origin') {
  return { url: new URL(path, origin).href, method: 'GET', headers: new Headers(), mode };
}

describe('offline shell service worker', () => {
  it('only deletes obsolete Nexus shell caches on activation', async () => {
    const { caches, claim, dispatch } = createWorker();
    await Promise.all(dispatch('activate').work);
    expect(caches.delete).toHaveBeenCalledExactlyOnceWith('nexus-shell-v0');
    expect(claim).toHaveBeenCalledOnce();
  });

  it('bypasses OAuth callbacks and falls back to the app shell for offline routes', async () => {
    const { cache, fetch, dispatch } = createWorker();
    fetch.mockRejectedValueOnce(new Error('Offline'));
    const shell = new Response('Nexus');
    cache.match.mockResolvedValueOnce(shell);
    expect(dispatch('fetch', request('/auth/callback', 'navigate')).respondWith).not.toHaveBeenCalled();

    const { respondWith } = dispatch('fetch', request('/notes', 'navigate'));
    await expect(respondWith.mock.calls[0]?.[0]).resolves.toBe(shell);
    expect(cache.match).toHaveBeenCalledWith('/index.html');
  });

  it('returns fetched assets while keeping cache writes alive and handling write failures', async () => {
    const { cache, dispatch } = createWorker();
    cache.put.mockRejectedValueOnce(new Error('Quota exceeded'));
    const asset = request('/assets/index-hash.js');
    const { respondWith, work } = dispatch('fetch', asset);
    const response = await respondWith.mock.calls[0]?.[0];
    expect(await response?.text()).toBe('script');
    expect(cache.put).toHaveBeenCalledOnce();
    await expect(Promise.all(work)).resolves.toHaveLength(1);
  });

  it('does not cache an HTML rewrite as a build asset', async () => {
    const { cache, fetch, dispatch } = createWorker();
    const rewrite = new Response('<html></html>', {
      headers: { 'content-type': 'text/html' },
    });
    cache.match.mockResolvedValueOnce(rewrite);
    fetch.mockResolvedValueOnce(rewrite);
    const { respondWith, work } = dispatch('fetch', request('/assets/missing.js'));
    await expect(respondWith.mock.calls[0]?.[0]).resolves.toBe(rewrite);
    expect(fetch).toHaveBeenCalledOnce();
    expect(work).toHaveLength(0);
  });

  it('refreshes cached /index.html on deep SPA route navigations like /notes', async () => {
    const { cache, fetch, dispatch } = createWorker();
    const html = new Response('<html><body>Nexus</body></html>', {
      headers: { 'content-type': 'text/html' },
    });
    fetch.mockResolvedValueOnce(html);

    const { respondWith, work } = dispatch('fetch', request('/notes', 'navigate'));
    await expect(respondWith.mock.calls[0]?.[0]).resolves.toBe(html);
    await Promise.all(work);
    expect(cache.put).toHaveBeenCalledOnce();
    expect(cache.put.mock.calls[0]?.[0]).toBe('/index.html');
  });

  it('caches bundled /assets/*.wasm and trims oldest /assets/ entries above the cache limit', async () => {
    const { cache, fetch, dispatch } = createWorker();
    const overflowKeys = Array.from({ length: 122 }, (_, i) => ({
      url: new URL(`/assets/chunk-${i}.js`, origin).href,
    }));
    cache.keys.mockResolvedValueOnce(overflowKeys);
    const wasmResp = new Response('wasm-bytes', {
      headers: { 'content-type': 'application/wasm' },
    });
    fetch.mockResolvedValueOnce(wasmResp);

    const { respondWith, work } = dispatch('fetch', request('/assets/sql-wasm-browser-hash.wasm'));
    await expect(respondWith.mock.calls[0]?.[0]).resolves.toBe(wasmResp);
    await Promise.all(work);
    expect(cache.put).toHaveBeenCalledOnce();
    expect(cache.delete).toHaveBeenCalledTimes(2);
    expect(cache.delete).toHaveBeenNthCalledWith(1, overflowKeys[0]);
    expect(cache.delete).toHaveBeenNthCalledWith(2, overflowKeys[1]);
  });
});
