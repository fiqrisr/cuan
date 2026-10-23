# Spec: Spending Changes by Category

## Objective

Help people understand meaningful changes in their spending beyond the category totals already shown on Cuan’s dashboard. For the dashboard’s selected date range and account, show the three categories with the largest spending increases and the three with the largest decreases, compared with the immediately preceding period of equal length.

### User story

As a Cuan user, I want to see which categories’ spending increased or decreased, by how much and by what percentage, so I can understand what changed without manually comparing totals.

## Tech Stack

- Backend: Bun, Elysia.js, TypeBox DTOs, Drizzle ORM, Cloudflare D1 (SQLite).
- Frontend: React 19, TypeScript, TanStack Query, Eden Treaty, Tailwind CSS v4, `@cuan/ui`, `react-i18next` (English and Indonesian).
- Tests: `bun:test`; backend integration tests use the ephemeral D1 test proxy.

## Commands

```bash
# Backend integration tests
cd core && bun run test

# Frontend tests and lint
cd web && bun test
cd web && bun run lint

# Frontend TypeScript validation and production build
cd web && bun run build

# Workspace validation
moon check --all
```

## Project Structure

```text
core/src/modules/transaction/
  transaction.dto.ts              → Extend dashboard stats response DTO with spending changes
  transaction.types.ts            → Extend dashboard stats response types
  transaction.service.ts          → Aggregate selected and prior-period expense totals by category

core/tests/
  transaction.test.ts             → Integration coverage for comparison windows and category deltas

web/src/modules/dashboard/
  types.ts                        → Dashboard response types
  hooks/use-get-dashboard-stats-query.ts
                                  → Existing query for account/date-filtered dashboard stats
  components/                     → Render ranked increase and decrease lists
  pages/dashboard-page.tsx        → Place insights alongside existing dashboard analytics

web/src/core/locales/
  en.json                         → English labels and empty states
  id.json                         → Indonesian labels and empty states

docs/specs/
  spending-insights.md            → This specification
```

## Code Style & Data Contract

Follow the repository’s Biome conventions (2 spaces, single quotes, trailing commas), feature-module structure, explicit TypeBox request/response DTOs, and `type` aliases instead of interfaces. Keep the existing dashboard stats endpoint and its account/date filters; do not add a database table or change the schema.

Extend the existing stats response with two ranked lists. Each entry includes its category identity and label, totals for both periods, signed amount change, and percentage change. A zero prior-period total has no mathematically defined percentage, so return `null` and render the localized “New” label.

```typescript
export type CategorySpendingChange = {
  id: number | null;
  label: string;
  currentAmount: number;
  previousAmount: number;
  amountChange: number;
  percentageChange: number | null;
};

export type SpendingChanges = {
  increases: CategorySpendingChange[];
  decreases: CategorySpendingChange[];
};
```

- Include expense transactions only; apply the same account filter to both periods.
- Compare categories present in either period, treating a missing category total as zero.
- `amountChange` is current minus previous; `percentageChange` is `(current - previous) / previous * 100` when previous is nonzero. Decreases therefore have negative values; a new category’s percentage is `null`.
- Rank each list by the absolute amount change, largest first, and return at most three nonzero changes in each list. Increase entries have positive changes; decrease entries have negative changes. Ties use category label ascending for deterministic order.
- The current period is the dashboard’s inclusive `from`–`to` range. The previous period ends one calendar day before `from` and has the same number of inclusive calendar days. For example, a current range of May 10–May 16 compares against May 3–May 9.
- Keep amount calculations consistent with existing dashboard stats and the project’s decimal-safe money handling requirements; do not introduce unrounded floating-point calculations.

## Testing Strategy

- Backend integration tests using the existing ephemeral D1 setup should verify equal-length, adjacent date windows; account scoping; expense-only category totals; the union of categories across periods; positive and negative signed deltas; percentage calculations; `null` percentage for a zero baseline; ranking, tie ordering, and the three-item cap; empty data and unchanged categories.
- Frontend `bun:test` coverage should verify rendering of both ranked lists, amount and percentage labels, the localized “New” state, loading/empty states, and dashboard filter changes updating the insight data.
- Add all user-facing strings to both English and Indonesian locale files.
- Run backend integration tests, frontend tests, frontend lint/build, and workspace validation as listed above.

## Boundaries

- **Always do**:
  - Use the existing dashboard date range and selected account for the current period, and the same account plus an adjacent equal-length period for the comparison.
  - Keep the feature focused on expense-by-category changes; do not duplicate existing category totals.
  - Show up to three increases and three decreases, with amount and percentage change; represent an undefined percentage as “New.”
  - Follow existing `@cuan/ui` surface and semantic design tokens, accessible interaction patterns, and English/Indonesian localization.
  - Preserve money precision according to the project’s money-storage conventions.
- **Ask first**:
  - Changing the database schema, adding dependencies, or changing CI configuration.
  - Changing the dashboard’s existing date-range semantics or adding new date-range controls.
- **Never do**:
  - Include income transactions in spending comparisons.
  - Calculate a percentage by dividing by a zero baseline.
  - Silently compare non-adjacent or unequal-length date periods.
  - Use client-side guesses or truncated transaction lists instead of authoritative stats data.

## Success Criteria

- [ ] The existing dashboard stats response includes ranked `increases` and `decreases` category lists.
- [ ] Both comparison periods use the selected account and expense transactions only.
- [ ] The previous period is immediately adjacent to and equal in inclusive calendar-day length to the current period.
- [ ] Each category’s amount change equals current-period spending minus previous-period spending; percentage change uses the previous-period amount as its denominator.
- [ ] Categories with no prior-period spending display “New” instead of a numeric or infinite percentage.
- [ ] The response includes at most three nonzero increases and three nonzero decreases, ranked by absolute amount change with deterministic tie ordering.
- [ ] The dashboard clearly distinguishes increases from decreases and displays each category’s amount and percentage change.
- [ ] Empty and unchanged comparisons have a clear localized empty state, and all new visible strings exist in English and Indonesian.
- [ ] Backend and frontend tests cover the comparison calculations and UI states, and all listed validation commands pass.

## Open Questions

None. Assumptions confirmed during the interview: top three per direction; a zero prior-period baseline uses “New” for the percentage.