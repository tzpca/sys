# Test Catalog

<!-- Starter template from tzpca/agent-config/templates/TESTS_README_TEMPLATE.md.
     Keep this file up to date in the same PR whenever permanent tests are
     added, changed, or removed. -->

Plain-English inventory of every permanent automated test that runs in GitHub
Actions CI for this repository.

## Permanent automated tests

| Test file | Type | What it verifies (plain English) | Owner |
| --- | --- | --- | --- |
| `.github/workflows/ci.yml` | CI | Tracked files contain no detected secrets or personal information | `@Code` |
| `.github/workflows/ci.yml` | CI | Commit authors and committers use GitHub noreply email addresses | `@Code` |

No application unit or end-to-end tests exist yet.

## Manual-only or intentionally not automated

- None identified yet.

## How to run

- Unit tests: `npm test` (after the application and its test scripts are added)
- End-to-end tests: `npm run test:e2e` (after the application and its test scripts are added)
- CI workflow: `.github/workflows/ci.yml`
