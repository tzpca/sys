# Project Sys

A self-hostable portfolio and rental management system for Holding Entities,
Assets, recursive Spaces, canonical Parties, versioned Agreements, a live
Rent Roll, and a ledger-first double-entry journal with receivables, deposits,
bank reconciliation, and financial reports.

When a leased space is split or merged with occupancy continued, Rent Roll,
space-filtered ledger reports, and Space or Asset dossiers resolve the
continued agreement from `space_lineage_continuity` at read time. Historical
`agreement_spaces` rows stay on the original space. Each successor row shows
the full agreement amounts; Rent Roll `totalsByCurrency` counts each agreement
once.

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
| `SYS_REQUIRE_POSTGRES` | unset | Set to `1` to fail closed unless the process is using PostgreSQL |
| `SYS_COOKIE_SECURE` | unset | Set to `1` to mark the session cookie `Secure` |
| `SYS_ATLAS_STREET_TILE_URL` | `https://tile.openstreetmap.org/{z}/{x}/{y}.png` | Street tile URL template (`{z}`, `{x}`, `{y}`) |
| `SYS_ATLAS_STREET_ATTRIBUTION` | `© OpenStreetMap contributors` | Street attribution |
| `SYS_ATLAS_STREET_MAX_ZOOM` | `19` | Street max zoom |
| `SYS_ATLAS_SATELLITE_TILE_URL` | Esri World Imagery template | Satellite tile URL template |
| `SYS_ATLAS_SATELLITE_ATTRIBUTION` | Esri attribution | Satellite attribution |
| `SYS_ATLAS_SATELLITE_MAX_ZOOM` | `19` | Satellite max zoom |
| `SYS_ATLAS_SATELLITE_ENABLED` | `1` | `0` disables Satellite |
| `SYS_ATLAS_TILE_TIMEOUT_MS` | `8000` | Time before unloaded tiles count as failed |
| `SYS_VAULT_DIR` | `data/vault` | Encrypted document storage directory (mode 0700) |
| `SYS_VAULT_ENCRYPTION_KEY` | unset | Base64 32-byte AES-256-GCM key; required to store or read files |
| `SYS_VAULT_ENCRYPTION_KEY_FILE` | unset | Path to a file containing the encryption key |
| `SYS_VAULT_PREVIOUS_KEYS` | unset | Comma-separated `keyId:base64` keys used only to read older objects |
| `SYS_VAULT_SIGNING_KEY` | unset | Base64 32-byte HMAC key for signed file URLs; derived from the encryption key if unset |
| `SYS_VAULT_MAX_UPLOAD_BYTES` | `10485760` | Maximum upload size |
| `SYS_VAULT_URL_TTL_SECONDS` | `120` | Signed URL lifetime, maximum 300 |
| `SYS_OCR_ADAPTER` | `local` | `local`, `fixture`, or `none` |
| `SYS_OCR_TIMEOUT_MS` | `60000` | OCR timeout |
| `SYS_OCR_LANG_PATH` | bundled English data | Optional local trained-data directory |
| `SYS_ALERT_THRESHOLDS` | `30,14,7,0` | Days before a due date that in-app alerts appear |

Tile templates must start with `https://` or `/`. Browser tile requests send only z/x/y. Deployments that must not contact third parties can point these variables at a self-hosted tile server.

Generate a vault key with `openssl rand -base64 32`. Store it outside the repository. Losing the key makes stored files unreadable. Back up the database, `SYS_VAULT_DIR`, and the key together. Restore the key first, then the vault directory, then the database. To rotate, set the new key as `SYS_VAULT_ENCRYPTION_KEY` and move the old key to `SYS_VAULT_PREVIOUS_KEYS`; existing objects remain readable without re-encryption. Scanned PDFs need `pdftoppm` from poppler-utils; without it those files stay in the Triage Inbox for manual review. Default OCR is local and does not call a cloud service.

Load synthetic demo data:

```bash
npm run seed
```

Demo sign-in accounts are created only when `SYS_SEED_DEMO_PASSWORD` is set.
No default credentials are committed.

To reset a local demo database, stop the server, delete the local SQLite file
(`data/sys-v2.sqlite` unless `SYS_DB_PATH` is set) and the local Vault directory
(`data/vault` unless `SYS_VAULT_DIR` is set), rebuild with `npm run build`, then
run `npm run seed`. Seeding never overwrites a database that already has data.

Monetary amounts are integer minor units in the JavaScript safe-integer range
(`Number.MIN_SAFE_INTEGER` through `Number.MAX_SAFE_INTEGER`). SQLite remains the
default database. PostgreSQL stores money in `BIGINT` columns.

Apply migrations without starting the server:

```bash
npm run build
npm run migrate
```

To run the unit and integration suite against a local PostgreSQL database:

```bash
SYS_DB_DRIVER=postgres SYS_PG_URL=postgresql://sys_ci@127.0.0.1:5432/sys_ci SYS_REQUIRE_POSTGRES=1 npm run migrate
SYS_DB_DRIVER=postgres SYS_PG_URL=postgresql://sys_ci@127.0.0.1:5432/sys_ci SYS_REQUIRE_POSTGRES=1 npm run test:postgres
```

GitHub Actions runs the same PostgreSQL checks in the `postgres-test` job.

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
