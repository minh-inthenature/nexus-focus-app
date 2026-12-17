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
});
