---
name: scaffold-project
description: Stage A. Scaffold a new project repo from a PRD (or pick one automatically). Argument is a PRD path or "auto". Run in the factory repo.
---

Argument: `$ARGUMENTS` (PRD path or `auto`). Do not ask questions; record decisions in the project's docs/decisions.md. BASE=~/Desktop/personal/portfolio.

1. **Stack check**: confirm the stack and the latest stable versions.
2. **PRD** (architect): if `auto`, choose the target from `registry/PORTFOLIO.md` gaps and write a new PRD in prds/. Otherwise expand the given PRD into the full template. Set `status: ready`.
3. **Repo** (monorepo default: pnpm workspaces + Turborepo; apps/web, apps/api only if needed, packages/shared; `split` = `<slug>-api` and `<slug>-web`, repeat steps 3-6 per repo): `mkdir $BASE/<slug>`, `git init -b main`, set the repo-local identity `git config user.name "Juan Escobar"` and `git config user.email 137965297+juanescobarsv@users.noreply.github.com` (never the work email), create the app with latest stable versions, copy `templates/project.CLAUDE.md` -> `CLAUDE.md` (+ PRD-specific additions), `.claude/agents` and `.claude/skills` ONLY (do NOT create a project `.claude/settings.json` with permissions/hooks: it triggers a per-project trust prompt that blocks the headless-to-interactive handoff; permissions and autoMode live in the global settings), `templates/github/` -> `.github/`, PRD -> `docs/prd.md`. Do NOT add a `.mcp.json` (it triggers a per-project trust prompt that blocks hands-off runs); e2e uses `pnpm test:e2e` and the cmux browser.
4. **Env**: write `.env.example`; run `scripts/inject-env.sh <slug> <KEYS...>` (ANTHROPIC_API_KEY_DEMO, plus DATABASE_URL after Neon). Create the Neon database with `scripts/neon-create.sh <slug>` (tested; writes DATABASE_URL into the project's .env, never prints it). Create the Vercel project (`scripts/with-secret.sh VERCEL_TOKEN -- vercel project add <slug>`; the CLI's own login is broken, always use the token wrapper) and add env vars with `scripts/with-secret.sh VERCEL_TOKEN,... -- vercel env add ...` (values never echoed). Set Deployment Protection ON for all deployments (ssoProtection deploymentType "all") and run scripts/vercel-protect.sh <project> then scripts/verify-private.sh <url> (expects 401/403 or a redirect to Vercel login).
   4a. **Protocol**: copy the factory's `principles/poteto-operating-protocol.md` to the project's `docs/operating-protocol.md` (the project CLAUDE.md imports it) and create an empty `docs/decision-log.tsv` with the header `timestamp\tphase\tdecision\twhy\tevidence\tresult`.
   4b. **Design**: copy `design/precision-console.md` -> `docs/design.md` and `design/tokens.css` -> `apps/web/src/app/tokens.css` (import it from globals.css after tailwind); set up Geist + Geist Mono with next/font.
5. **Install**: `pnpm install`, baseline tooling (ESLint, Prettier, Vitest, Playwright, Drizzle, Zod); confirm `pnpm build` passes.
6. `gh repo create juanescobarSV/<slug> --private --source . --push`.
7. Register in `registry/projects.json` (status "scaffolded"), write the slug to `registry/.current`, `scripts/notify.sh phase scaffolded 0.2`.
   Stop and `scripts/notify.sh block "<reason>"` only for missing credentials, uncovered spend, or a gate failing 3 times.
