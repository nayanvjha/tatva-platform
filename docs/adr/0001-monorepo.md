# ADR 0001: one monorepo for API, worker, web and app

Date: 1 October 2026. Status: accepted.

## Context

One developer builds a NestJS API, a BullMQ worker, a Next.js web host (public profiles and admin) and an Expo app. All four share the API contract, the error codes and the design tokens.

## Decision

A pnpm 10 workspace with Turborepo at `tatva-platform/`:

- `apps/api`, `apps/worker`, `apps/web`, `apps/mobile`
- `packages/contracts` (zod schemas, error catalogue, generated OpenAPI), `packages/db` (SQL migrations, runner, Drizzle schema), `packages/core` (plain TypeScript shared by all), `packages/tokens` (design tokens)
- `infra/compose` (single-box deploy), `infra/local` (local services without Docker)

`node-linker=hoisted` keeps one React and one React Native, which Metro requires. TypeScript strict everywhere; one root ESLint config with type-aware rules; Vitest for Node packages, jest-expo for the app, Playwright for the web.

## Consequences

- A contract change is one pull request across API, web and app, and CI checks all of them.
- Shared packages compile to CommonJS so Node, Next.js and Metro all consume them.
- Installing is heavier (the app brings React Native); CI caches the pnpm store.
