export const corsHeaders: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':
    'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
};

/**
 * Returns CORS headers optionally restricted by comma-separated `ALLOWED_ORIGINS`
 * env var while preserving `*` fallback when unset (AUD-045).
 */
export function getCorsHeaders(req?: Request): Record<string, string> {
  const allowlistRaw =
    typeof Deno !== 'undefined' ? Deno.env.get('ALLOWED_ORIGINS') : undefined;
  if (!allowlistRaw || !req) {
    return corsHeaders;
  }
  const allowlist = allowlistRaw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (allowlist.length === 0) {
    return corsHeaders;
  }
  const origin = req.headers.get('Origin') ?? '';
  if (allowlist.includes(origin)) {
    return {
      ...corsHeaders,
      'Access-Control-Allow-Origin': origin,
      Vary: 'Origin',
    };
  }
  return {
    ...corsHeaders,
    'Access-Control-Allow-Origin': allowlist[0]!,
    Vary: 'Origin',
  };
}

export function safeDecodeURIComponent(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

export function jsonResponse(
  body: unknown,
  status = 200,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/json; charset=utf-8',
    },
  });
}

export function errorResponse(
  code: string,
  message: string,
  status = 400,
  extra?: Record<string, unknown>,
): Response {
  return jsonResponse(
    {
      code,
      message,
      ...(extra ?? {}),
    },
    status,
  );
}
