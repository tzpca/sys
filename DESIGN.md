# Project Sys — Design

**Code and permanent tests are the sole source of truth for what the project
does.** This document records compact design guardrails and is owned by
`@Code Planner`. Update it in place only when architecture, constraints, or
hard-to-reverse decisions change.

## Design principles

- Use one consistent model for residential, commercial, and industrial space,
  including parking spots; keep type-specific rules only where needed.
- Prefer data integrity and preserve rental history over overwriting or silently
  deleting past records.
- Store money as exact amounts with an explicit currency; never use binary
  floating-point values for money.
- Keep the interface accessible, and keep the implementation simple with few
  dependencies.
- Collect and expose only the information necessary to track rentals.

## Goals & Non-goals

**Goals**

- Track rentals of residential, commercial, and industrial space, including
  parking spots, with consistent and trustworthy records.

**Non-goals**

- Publicly exposing rental records or providing unauthenticated access to tenant
  information.

## Architecture & Module Boundaries

Separate the user interface, rental domain logic, and persistence layer. All
changes to stored rental data go through the domain logic, which enforces
validation and consistency. The storage implementation must not leak into the
user interface.

## Hard Constraints & Invariants

- **Accessibility:** Aim for WCAG 2.1 AA: keyboard-operable controls, labelled
  form fields, sufficient contrast, and status that is not conveyed by color
  alone. Support both desktop and mobile screen sizes.
- **Performance:** Keep the interface responsive as rental history grows, and
  define measurable performance targets with the first implementation.
- **Privacy and security:** No personal information or secrets in the
  repository, logs, or tests. Store rental data outside this public repository,
  restrict access to authorized users, and use synthetic data for testing.
- **Data integrity:** Every rental must refer to an existing rentable space.
  An exclusive rentable space must not have overlapping active rentals.
  Monetary and historical records must survive schema migrations.
- **Stack and dependencies:** The stack has not been chosen. `@Code Planner`
  selects it in the first implementation spec. Do not send rental data to
  third-party services without the Owner's approval.

## Testing & CI

- Unit tests: `tests/unit/` — `npm test` once the application is set up
- E2E tests: `tests/e2e/` — `npm run test:e2e` once the application is set up
- Test catalog: `tests/README.md`
- CI: `.github/workflows/ci.yml`

## Active Decisions

None yet. Record hard-to-reverse architectural choices here with an ID, date,
decision, rejected alternatives, and status. When a decision is reversed, mark
it as superseded and move it to an archived-decisions section.
