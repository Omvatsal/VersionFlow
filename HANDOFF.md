# VersionFlow Agent Handoff

## Project

VersionFlow is a pnpm monorepo for API lifecycle and dependency intelligence.

- Frontend: `apps/web` — Next.js/React
- Backend: `apps/api` — NestJS
- Database: `packages/database` — Drizzle ORM/Postgres
- Shared contracts: `packages/contracts`
- Local API prefix: `/api/v1`

Never place database URLs, OAuth secrets, JWT secrets, or access/refresh tokens in this document or logs.

## Current product areas

- Authentication: password, Google OAuth, GitHub OAuth, access/refresh sessions, secure cookies.
- Dashboard: project metrics, registry, analytics charts, activity, dependencies, impact analysis.
- API registry: API list, manual API registration, API versions/timeline.
- Dependencies: registry, dedicated Add Dependency page, dependency graph.
- Analysis: impact analysis, breaking dependency detection, separate version history page.

## Important authentication behavior

Authentication uses the existing JWT and refresh-session architecture.

- Access and refresh credentials are issued by the API and stored in secure HTTP-only cookies.
- The frontend API client retries a request after refreshing on a 401, using a single-flight refresh flow.
- Logout revokes the session and clears auth cookies.
- Google and GitHub OAuth callbacks create VersionFlow sessions before redirecting to the frontend.
- GitHub OAuth now links a verified GitHub email to an existing VersionFlow password account instead of returning an “email already exists” conflict.
- Protected endpoints must remain guarded. Do not make `/auth/me`, organizations, projects, or analytics public.

OAuth production callback expectations:

- Google: `/api/v1/auth/google/callback`
- GitHub: `/api/v1/auth/github/callback`

If OAuth fails, inspect callback state cookies, secure/same-site settings, frontend/API origins, and whether the callback sets both VersionFlow auth cookies before redirecting.

## Chart and visual system

Charts are custom React/CSS/SVG components; no charting dependency was introduced.

Key files:

- `apps/web/components/charts/analytics-charts.tsx`
- `apps/web/components/charts/bar-chart.tsx`
- `apps/web/components/charts/donut-chart.tsx`
- `apps/web/components/charts/chart-colors.ts`
- `apps/web/components/project-analytics.tsx`
- `apps/web/components/project-dashboard.tsx`
- `apps/web/components/impact-visualizations.tsx`
- `apps/web/app/chart-theme.css`
- `apps/web/app/chart-overrides.css`
- `apps/web/app/analytics-charts.css`

Semantic palette:

- Orange: primary/highlight
- Blue: traffic, usage, informational data
- Violet: versions/dependencies/comparisons
- Emerald: healthy/successful states
- Amber: warnings and attention
- Rose: errors and breaking changes

Current visual rules:

- Dashboard growth/version/endpoint horizontal charts use a single color per chart.
- Vertical bar graphs do not glow.
- Horizontal bars and pie/donut visuals may use subtle glow.
- Dependency/network graph text and nodes should remain crisp and avoid broad glow.
- Chart tooltips use the existing `data-tooltip` styling where supported.

## Seed data

The account demo seed is:

```powershell
pnpm --filter @versionflow/database db:seed:account-demo
```

It targets the existing `om@example.com` account and the Acme organization/project. Do not print or commit the account password or database URL.

The seeded Acme ecosystem currently contains varied API/version/endpoint/dependency/activity data. The seed is intended to be idempotent and dashboard-ready.

## Useful commands

From the repository root:

```powershell
pnpm --filter @versionflow/api check-types
pnpm --filter @versionflow/database check-types
pnpm --filter @versionflow/web check-types
pnpm --filter @versionflow/web test
pnpm --filter @versionflow/web build
pnpm --filter @versionflow/database db:migrate
pnpm --filter @versionflow/database db:seed:account-demo
```

The web test suite currently has three passing tests across two test files. The production build should complete Next.js compilation, type checking, static page generation, and route optimization.

## Local environment

The API previously failed with `ERR_SOCKET_BAD_PORT` because an empty `PORT` value was coerced to `NaN`. `apps/api/src/config/env.ts` now supplies safe numeric fallbacks. Local development should use a valid API port such as `4000` and a frontend origin such as `http://localhost:3000`.

The database migration entry point is `packages/database/src/migrate.ts`. It loads `.env` from the current package or repository-relative root and requires `DATABASE_URL` unless using the local fallback.

## Known verification limits

Static checks, unit tests, production builds, local API health, and production URL availability have been exercised previously. Full browser E2E coverage is not currently established.

Before a production release, manually verify:

1. Password login, `/auth/me`, organizations, and page reload.
2. Registration and duplicate-email redirect behavior.
3. Google OAuth callback and session restoration.
4. GitHub OAuth callback for both a new email and an existing password account.
5. Logout followed by browser back/reload.
6. Add Dependency creation and registry refresh.
7. Mobile navigation and protected-route behavior.

## Handoff cautions

- Preserve unrelated user changes in a dirty worktree.
- Do not use destructive git commands such as `reset --hard` or `checkout --` without explicit authorization.
- Do not commit or push unless the user explicitly asks.
- Build/dev commands can generate `apps/web/.next-dev`, `apps/web/next-env.d.ts`, and `apps/web/tsconfig.tsbuildinfo`; keep generated artifacts out of the handoff commit.
- If a screenshot differs from source, first check whether the user is viewing a stale local/deployed build.
