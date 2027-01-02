# AGENTS.md — Project Sys

Project rules for `tzpca/sys`. Org-wide rules live in `tzpca/agent-config`
(`AGENTS.md`, `roster.yaml`, `workflows/build-workflow.md`). If this file
conflicts with a direct instruction from the Owner, the Owner's instruction
wins.

## Project

- **Purpose:** A rental tracker for residential, commercial, and industrial space, including parking spots.
- **Owner bot:** `project-sys`
- **Live site / preview:** none
- **Design:** `DESIGN.md`
- **Specs:** `specs/` (active, unmerged work only; merged specs are deleted)

## Setup and commands

Requires Node.js 22.

- Install: `npm ci`
- Build: `npm run build` (generates API types, compiles TypeScript, and builds the `web/` Vite SPA into `dist/web/`)
- Start (migrations, then API + UI): `npm start` — binds `127.0.0.1:3000` by default
- First administrator: First-Admin Setup screen, or `npm run bootstrap-admin` with `SYS_BOOTSTRAP_EMAIL` and `SYS_BOOTSTRAP_PASSWORD`
- Seed synthetic demo data: `npm run seed` (demo users only when `SYS_SEED_DEMO_PASSWORD` is set)
- Unit tests: `npm test`
- End-to-end tests: `npm run test:e2e`
- Local preview: `http://127.0.0.1:3000/` after `npm start`

Runtime configuration: `SYS_HOST`, `SYS_PORT`, `SYS_DB_PATH` (default `data/sys-v2.sqlite`), `SYS_DB_DRIVER` (`sqlite` \| `postgres`), optional `SYS_PG_URL`, optional `SYS_COOKIE_SECURE`, Atlas tile settings `SYS_ATLAS_STREET_TILE_URL`, `SYS_ATLAS_STREET_ATTRIBUTION`, `SYS_ATLAS_STREET_MAX_ZOOM`, `SYS_ATLAS_SATELLITE_TILE_URL`, `SYS_ATLAS_SATELLITE_ATTRIBUTION`, `SYS_ATLAS_SATELLITE_MAX_ZOOM`, `SYS_ATLAS_SATELLITE_ENABLED`, and `SYS_ATLAS_TILE_TIMEOUT_MS`, and vault/OCR settings `SYS_VAULT_DIR`, `SYS_VAULT_ENCRYPTION_KEY` or `SYS_VAULT_ENCRYPTION_KEY_FILE`, optional `SYS_VAULT_PREVIOUS_KEYS`, optional `SYS_VAULT_SIGNING_KEY`, `SYS_OCR_ADAPTER` (`local` \| `fixture` \| `none`), and `SYS_OCR_TIMEOUT_MS`. Tile templates must start with `https://` or `/`. Browser tile requests carry only z/x/y; use a self-hosted tile server when a deployment must not contact third parties. Vault keys stay in runtime configuration, never in the repository.

## Layout

| Path | Purpose |
| --- | --- |
| `README.md` | Project overview |
| `AGENTS.md` | Project rules for contributors and agents |
| `DESIGN.md` | Design guardrails and architectural decisions |
| `specs/` | Reusable spec template and active, unmerged work |
| `tests/README.md` | Catalog of permanent automated tests |
| `.github/workflows/ci.yml` | Build, test, and privacy checks |
| `src/` | Fastify API, domain modules, and persistence |
| `web/` | React + TypeScript + Vite SPA |
| `openapi/openapi.yaml` | OpenAPI 3.1 contract |

## Rules for this project

- Follow the v2 build workflow in `tzpca/agent-config/workflows/build-workflow.md`. The
  full path uses a frozen spec and independent QA by `@Test`. The fast path (copy/doc
  tweaks, CI/config tweaks, test-only fixes, small single-concern bugfixes) goes Project
  Manager → Code → Code Planner, with no spec and no `@Test`.
- Code and permanent tests are the sole source of truth for what this project
  does. A feature spec is the source of truth only while its change is in
  flight. Keep `DESIGN.md` a compact (~1-page) guardrail document; update it
  in place only when architecture, constraints or hard-to-reverse decisions
  change.
- `specs/` holds only active, unmerged full-path work. `@Code Planner` writes each spec
  once and freezes it at one commit SHA; delete the spec on merge. Fast-path changes use
  the intake Issue and have no spec file.
- Track tasks, bugs and blockers in GitHub Issues; use the uniform handoff
  envelope and closed `state` list in
  `tzpca/agent-config/standards/handoffs.md`.
- Commit as `tzpca <370948749+tzpca@users.noreply.github.com>`.
- No personal information or secrets in code, docs, data files or commits.
- Use only synthetic data for development and tests. Never commit real tenant,
  owner, property, lease, or payment records to this public repository.

## Release

- Merge requires green CI and `@Code Planner` review. The full path also requires independent QA
  PASS from `@Test`; the fast path does not.
- On the full path, `@Test` must not re-run suites that CI already passed on the exact PR head SHA;
  its independent QA covers checks that CI does not cover.
- Production deployments require the Owner's approval, requested through the
  Project Manager.
