# Nexus Remote MCP Server — ChatGPT Integration Guide

This guide walks through deploying the **Nexus Remote MCP Server** (`mcp-server/`), configuring **Supabase Auth as an OAuth 2.1 Server**, and connecting your Nexus workspace to **ChatGPT**.

---

## Architecture Summary

- **Transport**: Streamable HTTP (`POST /mcp`, `GET /mcp`, `DELETE /mcp`) via `@modelcontextprotocol/sdk`.
- **OAuth 2.1 + RLS**: ChatGPT authenticates via Supabase Auth OAuth 2.1 (`/.well-known/oauth-protected-resource` + PKCE + consent at `/oauth/consent`). Every MCP request validates the caller's Bearer token via `supabase.auth.getUser(token)` and creates a per-request **user-scoped Supabase client** (`SUPABASE_ANON_KEY` + user JWT), so Postgres Row Level Security (`auth.uid() = user_id`) enforces strict data isolation.
- **Offline-First Sync Integrity**: All MCP writes increment monotonic `revision` integers and `updated_at` timestamps in Postgres (`public.notes`, `public.tasks`, `public.calendar_events`, etc.) without hard deletes, so Nexus's browser Dexie sync engine (`syncExecutor.ts`) pulls and reconciles updates cleanly.
- **Audit & Safeguards**: Write tools enforce Zod validation, payload limits, sliding-window rate limiting (`30 writes/min` default), optimistic `expectedRevision` checks, and append-only logging to `public.mcp_audit_logs`.

---

## Step 1: Apply the Supabase Audit Log Migration

Run the new migration in the Supabase SQL Editor or via CLI (`supabase db push`):

- `supabase/migrations/20261214000001_mcp_audit_logs.sql`

Verify in **Database → Tables** that `public.mcp_audit_logs` has Row Level Security enabled with `SELECT` and `INSERT` policies only (`auth.uid() = user_id`).

---

## Step 2: Enable Supabase OAuth 2.1 Server

1. Deploy the latest Nexus web app (`src/features/auth/OAuthConsentPage.tsx` adds `/oauth/consent`).
2. In your **Supabase Dashboard → Authentication → OAuth Server**:
   - **Enable OAuth 2.1 Server**.
   - **Enable Dynamic Client Registration (DCR)** (recommended so ChatGPT can register automatically via OAuth 2.1 / CIMD).
   - Set **Authorization / Consent Path** (or Consent URL) to:
     `https://<your-nexus-web-domain>/oauth/consent`
3. Verify your Supabase OAuth metadata endpoint resolves:
   `https://<your-project-ref>.supabase.co/.well-known/oauth-authorization-server/auth/v1`

---

## Step 3: Deploy `mcp-server/` to Production

### Option A — Deploy on Vercel (Recommended)

1. Create a new Vercel project pointing to this repository with **Root Directory** set to `mcp-server`.
2. Add Environment Variables in **Vercel Project → Settings → Environment Variables**:
   - `SUPABASE_URL`: `https://<your-project-ref>.supabase.co`
   - `SUPABASE_ANON_KEY`: Your Supabase public `anon` key *(never use `service_role`)*
   - `MCP_PUBLIC_URL`: `https://<your-mcp-vercel-domain>` (no trailing slash)
   - `MCP_ALLOWED_ORIGINS`: `https://chatgpt.com,https://chat.openai.com,https://<your-nexus-web-domain>`
   - `DEFAULT_TIMEZONE`: `Asia/Ho_Chi_Minh` (or your preferred IANA timezone)
3. Deploy and verify:
   - `GET https://<your-mcp-vercel-domain>/health` → `200 OK`
   - `GET https://<your-mcp-vercel-domain>/.well-known/oauth-protected-resource` → JSON pointing `authorization_servers` to Supabase `/auth/v1`
   - `POST https://<your-mcp-vercel-domain>/mcp` (without token) → `401 Unauthorized` with `WWW-Authenticate` header

### Option B — Deploy via Docker (Railway / Fly.io / Render)

```bash
cd mcp-server
docker build -t nexus-mcp-server .
docker run -p 3001:3001 \
  -e SUPABASE_URL="https://<your-project-ref>.supabase.co" \
  -e SUPABASE_ANON_KEY="<your-anon-key>" \
  -e MCP_PUBLIC_URL="https://<your-mcp-domain>" \
  nexus-mcp-server
```

---

## Step 4: Connect to ChatGPT

1. Open **ChatGPT → Settings → Apps & Connectors** (enable **Developer mode** if custom MCP connectors require it).
2. Click **Create / Add Custom Connector**:
   - **Name**: `Nexus Workspace`
   - **MCP Server URL**: `https://<your-mcp-domain>/mcp`
   - **Authentication**: `OAuth`
3. Save and click **Connect**:
   - ChatGPT discovers `/.well-known/oauth-protected-resource` → redirects to Supabase OAuth → opens `https://<your-nexus-web-domain>/oauth/consent`.
   - Sign in with your Nexus Google account if prompted, review the permissions, and click **Approve access**.
4. Test in a ChatGPT conversation:
   - *"What is on my Nexus schedule today and what tasks are overdue?"* → invokes `get_workspace_overview` / `get_calendar_events` / `list_tasks`.
   - *"Add a 1-hour study block tomorrow at 19:00 for Linear Algebra."* → invokes `create_calendar_event`.

---

## Exposed Tools Reference

### Read-Only Tools (8)
- `get_workspace_overview` — Daily summary across tasks, expanded recurring calendar events, habits, skills, focus minutes, and recent notes
- `search_notes` — Keyword/folder/favorite search across active `public.notes`
- `read_note` — Full note content & `revision`
- `list_tasks` — Filterable task list (status, priority, overdue, dates, skill)
- `get_calendar_events` — Recurring-expanded (`RRULE` + `exdates`) local-timezone events & daily `freeSlotsByDate`
- `list_habits` — Active habits, today's completion, and current streak
- `get_skills_progress` — Learning roadmaps & syllabus topic progress
- `get_focus_sessions` — Trailing focus timer history & totals

### Guarded Write Tools (8)
- `create_note`, `update_note` (`append` / `replace`, `expectedRevision`)
- `create_task`, `update_task` (`expectedRevision`, `completed_at` sync)
- `create_calendar_event`, `update_calendar_event` (`RRULE` + range checks, `expectedRevision`)
- `log_habit_checkin`
- `upsert_skill_topic`
