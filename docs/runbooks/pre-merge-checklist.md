# Local pre-merge check list (while GitHub Actions is off)

Written for G-26 (26 Nov 2026). GitHub Actions does not run on this account (billing, TD-69), so Railway skips automatic deploys and nothing checks a push. Until the founder turns CI back on, run these by hand before pushing to `main`. Run only one `pnpm check` at a time across all worktrees.

1. `git fetch origin main && git merge origin/main`, and check that no migration or seed number repeats (`ls packages/db/migrations packages/db/seeds | sort | uniq -d -w4`).
2. Type checks for the packages you touched: `npx tsc --noEmit -p apps/api` (and worker, web, mobile as touched; add `NODE_OPTIONS=--max-old-space-size=8192` for api and worker).
3. Tests for what you touched, plus the coverage suites when routes changed: `apps/api` `route-coverage`, `rate-limit-coverage`, `admin-rbac-matrix`, `admin-audit-coverage`; `packages/db` `migrator.test.ts` when a seed or migration changed.
4. Lint the files you changed: `npx eslint <files>`.
5. Push, then deploy by hand (`docs/deploy.md`, "Manual deploy while CI is off"): staging first, check `/api/v1/health/ready` and the changed pages, then production.
