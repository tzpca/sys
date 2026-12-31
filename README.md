# Project Sys

A self-hostable portfolio and rental management system for Holding Entities,
Assets, recursive Spaces, canonical Parties, versioned Agreements, a live
Rent Roll, and a ledger-first double-entry journal with receivables, deposits,
bank reconciliation, and financial reports.

## Setup

Requires Node.js 22.

```bash
npm ci
npm run build
```

## Run

```bash
npm start
```

The server binds to `127.0.0.1` on port `3000` by default. Open
`http://127.0.0.1:3000/`. On first launch with an empty database, create the
first administrator on the First-Admin Setup screen, or run
`npm run bootstrap-admin` with `SYS_BOOTSTRAP_EMAIL` and
`SYS_BOOTSTRAP_PASSWORD`.

| Variable | Default | Purpose |
| --- | --- | --- |
| `SYS_HOST` | `127.0.0.1` | Bind host |
| `SYS_PORT` | `3000` | Bind port |
| `SYS_DB_PATH` | `data/sys-v2.sqlite` | SQLite database path (`:memory:` in unit tests) |
| `SYS_DB_DRIVER` | `sqlite` | `sqlite` or `postgres` |
| `SYS_PG_URL` | unset | PostgreSQL connection string when `SYS_DB_DRIVER=postgres` |
| `SYS_COOKIE_SECURE` | unset | Set to `1` to mark the session cookie `Secure` |
| `SYS_ATLAS_STREET_TILE_URL` | `https://tile.openstreetmap.org/{z}/{x}/{y}.png` | Street tile URL template (`{z}`, `{x}`, `{y}`) |
| `SYS_ATLAS_STREET_ATTRIBUTION` | `© OpenStreetMap contributors` | Street attribution |
| `SYS_ATLAS_STREET_MAX_ZOOM` | `19` | Street max zoom |
| `SYS_ATLAS_SATELLITE_TILE_URL` | Esri World Imagery template | Satellite tile URL template |
| `SYS_ATLAS_SATELLITE_ATTRIBUTION` | Esri attribution | Satellite attribution |
| `SYS_ATLAS_SATELLITE_MAX_ZOOM` | `19` | Satellite max zoom |
| `SYS_ATLAS_SATELLITE_ENABLED` | `1` | `0` disables Satellite |
| `SYS_ATLAS_TILE_TIMEOUT_MS` | `8000` | Time before unloaded tiles count as failed |

Tile templates must start with `https://` or `/`. Browser tile requests send only z/x/y. Deployments that must not contact third parties can point these variables at a self-hosted tile server.

Load synthetic demo data:

```bash
npm run seed
```

Demo sign-in accounts are created only when `SYS_SEED_DEMO_PASSWORD` is set.
No default credentials are committed.

## Test

```bash
npm test
npm run test:e2e
```

- [AGENTS.md](AGENTS.md): project rules
- [DESIGN.md](DESIGN.md): design guardrails
- [specs/TEMPLATE.md](specs/TEMPLATE.md): template for implementation specs
- [tests/README.md](tests/README.md): test catalog
- [openapi/openapi.yaml](openapi/openapi.yaml): OpenAPI 3.1 contract
