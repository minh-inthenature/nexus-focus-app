import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const authMock = vi.hoisted(() => {
  const setSession = vi.fn();
  const exchangeCodeForSession = vi.fn();
  const getSession = vi.fn();
  const onAuthStateChange = vi.fn();
  const syncMeta = new Map<string, { key: string; value: string; updatedAt: string }>();
  const clearCalls: string[] = [];
  return {
    setSession,
    exchangeCodeForSession,
    getSession,
    onAuthStateChange,
    syncMeta,
    clearCalls,
  };
});

vi.mock('@/services/auth/supabase.client', () => ({
  getSupabaseClient: () => ({
    auth: {
      setSession: authMock.setSession,
      exchangeCodeForSession: authMock.exchangeCodeForSession,
      getSession: authMock.getSession,
      onAuthStateChange: authMock.onAuthStateChange,
    },
  }),
}));

vi.mock('@/services/native/capacitor.service', () => ({
  isNativeCapacitorApp: () => true,
  NATIVE_OAUTH_REDIRECT_URL: 'com.minh.vault://login-callback',
  openExternalAuthUrl: vi.fn(),
  closeExternalAuthBrowser: vi.fn().mockResolvedValue(undefined),
  parseOAuthCallbackUrl: (raw: string) => {
    const url = new URL(raw);
    const hashParams = new URLSearchParams(url.hash.replace(/^#/, ''));
    return {
      isOAuthCallback: url.protocol === 'com.minh.vault:',
      code: url.searchParams.get('code'),
      accessToken: hashParams.get('access_token'),
      refreshToken: hashParams.get('refresh_token'),
      error: url.searchParams.get('error'),
    };
  },
}));

vi.mock('@/services/storage/db', () => ({
  db: {
    sync_meta: {
      get: async (key: string) => authMock.syncMeta.get(key),
      put: async (row: { key: string; value: string; updatedAt: string }) => {
        authMock.syncMeta.set(row.key, row);
      },
      clear: async () => {
        authMock.clearCalls.push('sync_meta');
        authMock.syncMeta.clear();
      },
    },
    tables: [
      {
        clear: async () => {
          authMock.clearCalls.push('notes');
        },
      },
      {
        clear: async () => {
          authMock.clearCalls.push('sync_meta');
          authMock.syncMeta.clear();
        },
      },
    ],
    transaction: async (
      _mode: string,
      _tables: unknown,
      fn: () => Promise<unknown>,
    ) => fn(),
  },
}));

vi.mock('@/services/sync/syncEngine', () => ({
  syncEngine: {
    flushBeforeClose: vi.fn().mockResolvedValue(undefined),
  },
}));

import { SupabaseAuthService } from '../supabase-auth.service';
import {
  clearSensitiveClientStorage,
  ensureAccountIsolation,
} from '@/services/storage/accountIsolation.service';

describe('AUD-014 — OAuth PKCE hardening and auth state lifecycle', () => {
  beforeEach(() => {
    authMock.setSession.mockReset();
    authMock.exchangeCodeForSession.mockReset();
    authMock.getSession.mockReset();
    authMock.onAuthStateChange.mockReset();
    authMock.syncMeta.clear();
    authMock.clearCalls.length = 0;
  });

  it('rejects implicit token deep links and never calls setSession()', async () => {
    const svc = new SupabaseAuthService();
    await expect(
      svc.completeNativeOAuthUrl(
        'com.minh.vault://login-callback#access_token=evil&refresh_token=evil-r',
      ),
    ).rejects.toThrow(/implicit oauth/i);
    expect(authMock.setSession).not.toHaveBeenCalled();
  });

  it('always exchanges a new PKCE code even when a session already exists and deduplicates concurrent calls', async () => {
    const futureExp = Math.floor(Date.now() / 1000) + 3600;
    authMock.getSession.mockResolvedValue({
      data: {
        session: {
          user: { id: 'user-a', email: 'a@example.com' },
          expires_at: futureExp,
        },
      },
      error: null,
    });
    authMock.exchangeCodeForSession.mockResolvedValue({
      data: {
        session: {
          user: { id: 'user-b', email: 'b@example.com' },
          expires_at: futureExp,
        },
      },
      error: null,
    });

    const svc = new SupabaseAuthService();
    const [r1, r2] = await Promise.all([
      svc.completeAuthCallback('pkce-code-b'),
      svc.completeAuthCallback('pkce-code-b'),
    ]);

    expect(authMock.exchangeCodeForSession).toHaveBeenCalledTimes(1);
    expect(authMock.exchangeCodeForSession).toHaveBeenCalledWith('pkce-code-b');
    expect(r1?.user.id).toBe('user-b');
    expect(r2?.user.id).toBe('user-b');
  });

  it('ignores INITIAL_SESSION null while forwarding SIGNED_OUT', () => {
    let cb!: (event: string, session: null) => void;
    authMock.onAuthStateChange.mockImplementation((fn) => {
      cb = fn;
      return { data: { subscription: { unsubscribe: vi.fn() } } };
    });

    const listener = vi.fn();
    const svc = new SupabaseAuthService();
    svc.onAuthStateChange(listener);

    cb('INITIAL_SESSION', null);
    expect(listener).not.toHaveBeenCalled();

    cb('SIGNED_OUT', null);
    expect(listener).toHaveBeenCalledWith(null);
  });
});

describe('AUD-006 — fail-closed account isolation and sensitive storage cleanup', () => {
  beforeEach(() => {
    authMock.syncMeta.clear();
    authMock.clearCalls.length = 0;
  });

  it('clears nexus_gemini_api_key and note drafts when switching accounts', async () => {
    const lsMap = new Map<string, string>([
      ['nexus_gemini_api_key', 'secret-key-a'],
      ['nexus-local-asset-registry-v1', '{"a":1}'],
      ['nexus:note-draft:n1', 'private draft'],
      ['nexus-theme', 'dark'],
    ]);
    const ssMap = new Map<string, string>([
      ['nexus:note-draft:n2', 'session draft'],
    ]);

    const makeStorage = (map: Map<string, string>) => ({
      get length() {
        return map.size;
      },
      key: (i: number) => Array.from(map.keys())[i] ?? null,
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => {
        map.set(k, v);
      },
      removeItem: (k: string) => {
        map.delete(k);
      },
    });

    vi.stubGlobal('window', {
      localStorage: makeStorage(lsMap),
      sessionStorage: makeStorage(ssMap),
    });

    try {
      authMock.syncMeta.set('active_user_id', {
        key: 'active_user_id',
        value: 'user-a',
        updatedAt: '2026-12-20T00:00:00.000Z',
      });

      const res = await ensureAccountIsolation('user-b');
      expect(res.switchedAccount).toBe(true);
      expect(lsMap.has('nexus_gemini_api_key')).toBe(false);
      expect(lsMap.has('nexus-local-asset-registry-v1')).toBe(false);
      expect(lsMap.has('nexus:note-draft:n1')).toBe(false);
      expect(ssMap.has('nexus:note-draft:n2')).toBe(false);
      expect(lsMap.get('nexus-theme')).toBe('dark');

      // Direct call safety check
      lsMap.set('nexus_gemini_api_key', 'key-after-signout');
      clearSensitiveClientStorage();
      expect(lsMap.has('nexus_gemini_api_key')).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('fails closed in AppProviders.tsx and protects /quick-note in router.tsx', () => {
    const appProviders = fs.readFileSync(
      path.resolve(process.cwd(), 'src/app/providers/AppProviders.tsx'),
      'utf8',
    );
    const catchBlock =
      appProviders.split('ensureAccountIsolation(userId)')[1]?.split('return () =>')[0] ??
      '';
    expect(catchBlock).toContain('setIsolatedUserId(null)');
    expect(catchBlock).not.toMatch(/\.catch\([\s\S]*setIsolatedUserId\(userId\)/);

    const router = fs.readFileSync(
      path.resolve(process.cwd(), 'src/app/router.tsx'),
      'utf8',
    );
    const protectedSection = router.split('element: <ProtectedRoute />')[1] ?? '';
    expect(protectedSection).toContain("path: '/quick-note'");
  });
});
