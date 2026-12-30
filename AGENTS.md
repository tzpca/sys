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
- Build: `npm run build` (compiles TypeScript and copies Leaflet into `public/vendor/leaflet/`)
- Start (migrations, then API + UI): `npm start` — binds `127.0.0.1:3000` by default; Map view at `#/map`; Documents vault at `#/documents`
- Seed synthetic demo data: `npm run seed`
- Unit tests: `npm test`
- End-to-end tests: `npm run test:e2e`
- Local preview: `http://127.0.0.1:3000/` after `npm start`

Runtime configuration: `SYS_HOST`, `SYS_PORT`, `SYS_DB_PATH`, optional `SYS_API_TOKEN`, optional `SYS_STREET_TILE_URL`, `SYS_SATELLITE_TILE_URL`, `SYS_DEFAULT_BASEMAP` (`street` \| `satellite` \| `offline`, default `offline`), `SYS_STORAGE_DIR` (default `data/documents`), `SYS_STORAGE_DRIVER` (default `local`), and `SYS_OCR_DRIVER` (default `local`).

## Layout

| Path | Purpose |
| --- | --- |
| `README.md` | Project overview |
| `AGENTS.md` | Project rules for contributors and agents |
| `DESIGN.md` | Design guardrails and architectural decisions |
| `specs/` | Reusable spec template and active, unmerged work |
| `tests/README.md` | Catalog of permanent automated tests |
| `.github/workflows/ci.yml` | Build, test, and privacy checks |

## Rules for this project

- Follow the v2 build workflow: full features through `@Code Planner`, trivial
  edits on the fast path.
- Code and permanent tests are the sole source of truth for what this project
  does. A feature spec is the source of truth only while its change is in
  flight. Keep `DESIGN.md` a compact (~1-page) guardrail document; update it
  in place only when architecture, constraints or hard-to-reverse decisions
  change.
- `specs/` holds only active, unmerged work. `@Code Planner` writes each spec
  once and freezes it at one commit SHA; delete the spec on merge.
- Track tasks, bugs and blockers in GitHub Issues; use the uniform handoff
  envelope and closed `state` list in
  `tzpca/agent-config/standards/handoffs.md`.
- Commit as `tzpca <370948749+tzpca@users.noreply.github.com>`.
- No personal information or secrets in code, docs, data files or commits.
- Use only synthetic data for development and tests. Never commit real tenant,
  owner, property, lease, or payment records to this public repository.

## Release

- Merge requires CI pass, `@Code Planner` review and independent QA PASS from
  `@Test`.
- Production deployments require the Owner's approval, requested through the
  Project Manager.
