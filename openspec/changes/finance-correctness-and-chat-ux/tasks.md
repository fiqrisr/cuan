# Tasks

## 1. Money foundation and migration

- [x] 1.1 Add a shared exact money utility in `core/src/lib` with a four-decimal integer scale: parse decimal string/number inputs, reject non-positive transaction amounts and precision above four digits, reject values above the safe integer bound, format trimmed decimal strings, add/subtract/compare units, and convert display numbers. Add focused unit tests for 0.1 + 0.2, negative balances, trailing-zero formatting, precision rejection, and max-bound rejection.
- [x] 1.2 Extend `core/src/modules/transaction/transaction.schema.ts` and `core/src/modules/financial-account/financial-account.schema.ts` with `kind` (`regular` | `transfer`), `amount_units`, and `balance_units`; generate the D1 migration, add exact backfill statements for existing amounts/balances and transfer classification by transfer category plus transfer-leg description, and verify `cd core && bun run db:migrate:local` applies cleanly with a parity check on seeded values.
- [x] 1.3 Update `financial-account.service.ts` to accept exact `initialBalance` input, store/update balances through units, expose formatted balance strings at service boundaries, and route `adjustBalance` through integer deltas. Add tests for account creation with fractional balance, default-account isolation, and balance adjustment precision.

## 2. Atomic ledger and reporting correctness

- [x] 2.1 Replace floating-point arithmetic in `transaction.service.ts` (`Number`, `CAST(... AS REAL)`, numeric SQL balance updates, amount filters/sort, list summaries, and `getStats`) with `amount_units`/`balance_units` integer arithmetic and the shared formatter; keep API DTO numeric shapes compatible and enforce the adjusted amount maximum. Add tests for fractional create/update/delete, account transfer-on-update reversal, and zero-drift balances.
- [x] 2.2 Add an all-or-nothing multi-transaction service path that validates all items first and writes all transaction inserts plus aggregated balance updates in one `db.batch()`. Rewrite `handleAddTransaction` to use it and return saved rows in input order. Add tests where a later item has an unknown category/account (no rows and no balances change) and where multiple accounts are updated atomically.
- [x] 2.3 Update `handleTransferFunds` to persist exact units, set both legs to `kind: 'transfer'`, and update both account balances in the existing atomic batch. Verify migration backfill and transfer tests show two transfer rows, exact source/destination balances, and history visibility.
- [x] 2.4 Exclude `kind = 'transfer'` from list summaries, dashboard `getStats` income/expense/category/spending-change/daily calculations while retaining transfer rows in transaction listings. Add tests with ordinary income/expense plus a transfer proving totals, categories, daily stats, and spending changes are not inflated.

## 3. Chat financial queries and currency

- [x] 3.1 Extend `query_finances` schema/handler/tool enum with `account_balances`, optional `currency`, transfer exclusion for income/expense/biggest/category/typed-count queries, transfer-inclusive recent history, and currency selection rules (explicit filter, resolved account currency, or IDR). Return the resolved currency on monetary query outputs and exact account balances with per-account currency. Update `chat.prompt.ts` to route account-balance questions to `account_balances` and pass currency when needed. Add tests for named/all/unknown account balances, transfer-excluded queries, USD filtering, and inferred account currency.
- [x] 3.2 Update chat query DTO/types as needed and add prompt/security coverage for invalid currency/account filters without allowing cross-user account lookup. Verify `cd core && bun test tests/chat.test.ts tests/chat-memory.test.ts tests/query-finances.test.ts`.

## 4. Chat stream controls and result cards

- [x] 4.1 Add optional retry semantics to the chat stream API (`retry` request flag, controller DTO, chat service/history helper): on retry reuse the latest matching user turn, remove/replace partial assistant rows for that turn under the generation guard, and fall back to a new turn when no matching user turn exists. Add integration tests proving no duplicate user row, partial replacement, generation-guard rejection, and normal send compatibility.
- [x] 4.2 Update `web/src/modules/chat/hooks/use-chat-stream.ts` to return stop/retry actions, send the retry flag for retry calls, clear/replace failed trailing assistant output on retry, preserve partial content on stop, and keep the submit-race/clear guards. Extend hook tests for stop, retry, retry-after-partial, and clear/no-stale-updates.
- [x] 4.3 Wire UI controls: render explicit stop action while status is submitted/streaming in the composer, add retry action to `ChatErrorBanner`, disable/relabel controls appropriately while initializing or busy, and add en/id i18n labels. Add component tests for stop/retry button visibility/render and retry callback.
- [x] 4.4 Extend result-card parsers and rendering to retain IDs/currency/local dates, format query breakdown/totals from result currency with IDR fallback, and add links to `/transactions` or `/accounts/$accountId/transactions` filtered by account/date/search where identifiers exist. Add component tests for transaction, transfer, USD query, and missing-identifier graceful fallback.
- [x] 4.5 Update `core/docs/feature-chat.md` to document the final UIMessage stream, stop/retry semantics, result-card links/currency, and query/account behavior; remove stale client-history and layout references.

## 5. Integration verification

- [x] 5.1 Run `cd core && bun test tests/money.test.ts tests/transaction.test.ts tests/chat.test.ts tests/chat-memory.test.ts tests/query-finances.test.ts tests/security.test.ts`, `cd web && bun test src/modules/chat src/modules/tx`, and `moon check --all`; resolve all failures.
- [x] 5.2 Verify the real chat surface in a browser: stream a slow response and stop it (partial content survives reload), force an error and retry without duplicate user messages, submit a transfer and open its history link, and verify a USD result card formats USD.
