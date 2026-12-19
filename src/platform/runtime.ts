import { isNativeCapacitorApp } from '@/services/native/capacitor.service';
import type { PlatformKind, PlatformRuntimeInfo } from './types';

const ALLOWED_EXTERNAL_PROTOCOLS = new Set(['https:', 'http:', 'mailto:']);

/**
 * True only when running inside a Tauri 2 desktop WebView runtime.
 */
export function isTauriDesktop(): boolean {
  return (
    typeof window !== 'undefined' &&
    '__TAURI_INTERNALS__' in window &&
    Boolean((window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__)
  );
}

/**
 * Detects the active host runtime: Desktop (Tauri 2), Android (Capacitor), or Web/PWA.
 */
export function detectPlatformKind(): PlatformKind {
  if (isTauriDesktop()) {
    return 'desktop';
  }
  if (isNativeCapacitorApp()) {
    return 'android';
  }
  return 'web';
}

/**
 * Returns immutable runtime flags derived from `detectPlatformKind()`.
 */
export function getPlatformRuntimeInfo(
  kind: PlatformKind = detectPlatformKind(),
): PlatformRuntimeInfo {
  return {
    kind,
    isDesktop: kind === 'desktop',
    isAndroid: kind === 'android',
    isWeb: kind === 'web',
    supportsServiceWorker: kind === 'web',
  };
}

/**
 * Validates that an external URL uses an explicit safe scheme (`https:`, `http:`, `mailto:`).
 * Rejects `javascript:`, `data:`, `file:`, `vbscript:`, and malformed URLs.
 */
export function isAllowedExternalUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return ALLOWED_EXTERNAL_PROTOCOLS.has(parsed.protocol.toLowerCase());
  } catch {
    return false;
  }
}
