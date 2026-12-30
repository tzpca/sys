# Project Sys

A rental tracker for residential, commercial, and industrial space, including
parking spots. The application tracks rentals only; it does not bill, invoice,
or collect payments.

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
`http://127.0.0.1:3000/`. Optional environment variables:

| Variable | Default | Purpose |
| --- | --- | --- |
| `SYS_HOST` | `127.0.0.1` | Bind host |
| `SYS_PORT` | `3000` | Bind port |
| `SYS_DB_PATH` | `data/sys.db` | SQLite database path (`:memory:` in unit tests) |
| `SYS_API_TOKEN` | unset | When set, `/api/v1/*` except `/api/v1/health` requires `Authorization: Bearer <token>` |

Load synthetic demo data:

```bash
npm run seed
```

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
