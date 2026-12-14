import { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, ShieldCheck } from 'lucide-react';
import type { OAuthAuthorizationDetails } from '@supabase/supabase-js';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { LoadingState } from '@/components/common/LoadingState';
import { Button } from '@/components/ui/button';
import { getSupabaseClient } from '@/services/auth/supabase.client';

export const OAUTH_POST_LOGIN_REDIRECT_KEY = 'nexus_post_login_redirect';

/**
 * Supabase OAuth 2.1 Authorization & Consent screen used by external MCP
 * clients (such as ChatGPT) to obtain user-scoped, RLS-enforced tokens.
 */
export function OAuthConsentPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const authorizationId = searchParams.get('authorization_id')?.trim() ?? '';

  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [details, setDetails] = useState<OAuthAuthorizationDetails | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function loadAuthorization() {
      if (!authorizationId) {
        setErrorMessage('Missing authorization_id parameter in URL.');
        setLoading(false);
        return;
      }

      const supabase = getSupabaseClient();
      if (!supabase) {
        setErrorMessage(
          'Supabase authentication is not configured in this environment.',
        );
        setLoading(false);
        return;
      }

      const {
        data: { session },
      } = await supabase.auth.getSession();

      if (cancelled) return;

      if (!session) {
        try {
          sessionStorage.setItem(
            OAUTH_POST_LOGIN_REDIRECT_KEY,
            `/oauth/consent?authorization_id=${encodeURIComponent(authorizationId)}`,
          );
        } catch {
          // Ignore storage unavailability
        }
        navigate('/login', {
          replace: true,
          state: {
            from: `/oauth/consent?authorization_id=${encodeURIComponent(authorizationId)}`,
          },
        });
        return;
      }

      const { data, error } =
        await supabase.auth.oauth.getAuthorizationDetails(authorizationId);

      if (cancelled) return;

      if (error) {
        setErrorMessage(error.message);
        setLoading(false);
        return;
      }

      if (!data) {
        setErrorMessage('Unable to retrieve OAuth authorization request.');
        setLoading(false);
        return;
      }

      if ('redirect_url' in data && data.redirect_url) {
        window.location.assign(data.redirect_url);
        return;
      }

      if ('authorization_id' in data) {
        setDetails(data);
      } else {
        setErrorMessage('Unexpected authorization response from Supabase.');
      }
      setLoading(false);
    }

    void loadAuthorization();

    return () => {
      cancelled = true;
    };
  }, [authorizationId, navigate]);

  const handleDecision = async (decision: 'approve' | 'deny') => {
    if (!authorizationId || submitting) return;
    const supabase = getSupabaseClient();
    if (!supabase) {
      setErrorMessage('Supabase client is unavailable.');
      return;
    }

    setSubmitting(true);
    setErrorMessage(null);

    try {
      const result =
        decision === 'approve'
          ? await supabase.auth.oauth.approveAuthorization(authorizationId, {
              skipBrowserRedirect: true,
            })
          : await supabase.auth.oauth.denyAuthorization(authorizationId, {
              skipBrowserRedirect: true,
            });

      if (result.error) {
        setErrorMessage(result.error.message);
        setSubmitting(false);
        return;
      }

      if (result.data?.redirect_url) {
        window.location.assign(result.data.redirect_url);
        return;
      }

      setErrorMessage('Authorization completed without a redirect URL.');
      setSubmitting(false);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Authorization request failed.',
      );
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-background">
        <LoadingState label="Verifying authorization request…" />
      </main>
    );
  }

  if (errorMessage) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-background px-6 text-foreground">
        <div className="w-full max-w-md space-y-4 rounded-lg border border-border bg-card p-6">
          <div className="flex items-start gap-2.5">
            <AlertCircle
              className="mt-0.5 h-4 w-4 shrink-0 text-destructive"
              aria-hidden="true"
            />
            <div className="space-y-1">
              <h1 className="text-sm font-semibold">
                OAuth Authorization Error
              </h1>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {errorMessage}
              </p>
            </div>
          </div>
          <Button variant="outline" size="sm" asChild>
            <Link to="/">Return to Nexus</Link>
          </Button>
        </div>
      </main>
    );
  }

  const scopes = (details?.scope ?? 'openid email profile')
    .split(/\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-6 py-12 text-foreground">
      <div className="w-full max-w-md space-y-5 rounded-lg border border-border bg-card p-7">
        <div className="flex items-start gap-3">
          <div className="rounded-md border border-border bg-muted/50 p-2">
            <ShieldCheck className="h-5 w-5 text-foreground" aria-hidden="true" />
          </div>
          <div className="space-y-1">
            <h1 className="text-base font-semibold tracking-tight">
              Authorize Nexus MCP Access
            </h1>
            <p className="text-xs leading-relaxed text-muted-foreground">
              <strong className="font-medium text-foreground">
                {details?.client?.name || 'External MCP Client'}
              </strong>{' '}
              is requesting permission to read and update your Nexus workspace
              data.
            </p>
          </div>
        </div>

        <div className="space-y-2 rounded-md border border-border bg-muted/30 p-3.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-muted-foreground">Signed in as</span>
            <span className="font-medium text-foreground">
              {details?.user?.email || 'Authenticated user'}
            </span>
          </div>
          {details?.redirect_uri ? (
            <div className="flex items-center justify-between gap-2">
              <span className="text-muted-foreground">Redirect target</span>
              <span className="truncate font-mono text-[11px] text-muted-foreground">
                {details.redirect_uri}
              </span>
            </div>
          ) : null}
        </div>

        <div className="space-y-2">
          <p className="text-xs font-medium text-foreground">
            Requested permissions
          </p>
          <ul className="space-y-1.5 text-xs text-muted-foreground">
            {scopes.map((scope) => (
              <li key={scope} className="flex items-center gap-2">
                <CheckCircle2
                  className="h-3.5 w-3.5 shrink-0 text-emerald-500"
                  aria-hidden="true"
                />
                <span className="font-mono text-[11px] text-foreground">
                  {scope}
                </span>
              </li>
            ))}
            <li className="flex items-center gap-2">
              <CheckCircle2
                className="h-3.5 w-3.5 shrink-0 text-emerald-500"
                aria-hidden="true"
              />
              <span>
                Read &amp; update your own notes, tasks, calendar, habits, skills,
                and focus sessions (enforced by Supabase RLS)
              </span>
            </li>
          </ul>
        </div>

        <div className="flex items-center gap-3 pt-1">
          <Button
            type="button"
            variant="outline"
            className="flex-1"
            disabled={submitting}
            onClick={() => void handleDecision('deny')}
          >
            Deny
          </Button>
          <Button
            type="button"
            className="flex-1"
            disabled={submitting}
            onClick={() => void handleDecision('approve')}
          >
            {submitting ? 'Authorizing…' : 'Approve access'}
          </Button>
        </div>
      </div>
    </main>
  );
}
