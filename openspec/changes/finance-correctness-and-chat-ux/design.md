# Design

## Context

See `proposal.md` (Why) and the capability specs for observable requirements. Current implementation stores `transactions.amount` and `financial_accounts.balance` as decimal text, but mutates balances with SQL numeric expressions and computes stats with `CAST(... AS REAL)` and JavaScript `Number()` arithmetic; transfer rows are ordinary `expense`/`income` rows, multi-item chat creation loops one write per item, and the chat stream has no stop/retry surface. The existing chat SDK transport already supports `stop()` and `regenerate()`; the server history already stores `UIMessage` parts and generation-guarded saves.

## Goals / Non-Goals

**Goals:**
- Make stored money exact and balance mutations atomic under D1's batch model.
- Keep transfer rows out of income/expense reporting without hiding them from history or balances.
- Make retry/stop semantics deterministic across client UI, stream transport, and persisted history.
- Connect result cards to existing transaction history routes without adding new pages.

**Non-Goals:**
- Destructive-action approval/undo flows, multi-thread chats, stream resume after reload, history summaries/token budgeting, currencies requiring more than four fractional digits, and exchange-rate conversion.
- Replacing the existing finance UI architecture or adding a new charting library.

## Decisions

### Money storage: fixed four-decimal integer units
Add `amount_units` to `transactions` and `balance_units` to `financial_accounts` as integer columns. Define one shared `money` utility with scale `10_000` (four fractional digits): parse a decimal string/number to integer units, reject non-positive transaction amounts and values above the safe integer bound, and format units back to trimmed decimal strings. All balance deltas and ledger changes use integer units; SQL updates use `balance_units + deltaUnits` and `SUM(amount_units)`, never `CAST(... AS REAL)`.

Keep the legacy `amount`/`balance` text columns populated for compatibility where callers still read them, but treat units columns as source of truth for new writes and formatted outputs. Transaction/list DTOs continue returning numeric decimal amounts for existing clients; chat tool outputs and account balance queries can return exact decimal strings/numeric values through the shared formatter. Reject precision beyond four digits rather than silently rounding.

Alternative considered: `decimal.js` in service code. Rejected because SQL atomic balance increments and aggregate queries would still coerce or require read-modify-write batches; integer units keep D1 batch operations exact. Alternative: integer minor units per currency. Rejected because currency exponents vary and existing rows/currency set is mixed; a fixed scale keeps the migration and arithmetic simple while supporting up to four fractional digits.

Existing rows are backfilled with `CAST(ROUND(CAST(amount AS REAL) * 10000) AS INTEGER)` and the same for balances in the D1 migration. This backfill is a one-time migration tolerance; runtime writes never use `REAL`.

### Transfer classification
Add `transactions.kind` (`regular` | `transfer`) with default `regular`. The transfer handler marks both legs `transfer`; migration backfills existing rows whose category is the system/user `transfer` category and whose description has the transfer-leg pattern. Reporting queries add a `kind = 'regular'` predicate; transfer rows remain queryable in recent history and account history. DTOs may expose `kind` for display/debugging but existing filters and balances continue working.

Alternative considered: infer transfers from category label at query time. Rejected because user-created categories or renamed labels make reporting fragile and expensive to filter consistently.

### Atomic multi-transaction creation
Add a batch-capable service method that validates all requested transactions (positive exact amount, category ownership/existence, account ownership/default) before opening the batch, resolves account names once, aggregates balance deltas per account, and sends all transaction inserts plus one balance update per affected account in one `db.batch()`. The chat handler maps saved rows back in input order. Single transaction creation delegates to the same path.

Alternative considered: keep the loop and delete earlier rows on failure. Rejected because compensating writes are not atomic and can still fail.

### Reporting and queries
Dashboard/list summary/stat queries and chat queries use the same `kind = 'regular'` rule. `query_finances` adds `account_balances`, which reads accounts through the financial-account service and returns per-account currency and exact balance; optional `accountName` filters case-insensitively and returns an empty list for an unknown name. All monetary query types accept optional three-letter `currency`; default is IDR, but a resolved account filter supplies its currency unless explicitly overridden. Totals and breakdown outputs include the resolved currency and query rows are constrained to that currency. Recent-transactions queries keep transfer rows; typed count/totals/biggest/category queries exclude them.

### Chat stop/retry protocol
`useChatStream` exposes the existing SDK `stop()` and `regenerate()` operations. While status is `submitted`/`streaming`, the composer shows an explicit stop control; stopping aborts the transport request, keeps received `UIMessage.parts` in state, clears busy state, and calls an authenticated `POST /api/chat/stop` with the latest user text plus the received assistant parts. The server finds the matching latest user turn, advances the history generation guard, removes prior assistant rows for that turn, and persists the client-visible parts under the new generation; late chunks from the stopped stream fail the guard and cannot append or overwrite parts. Sending a new message still stops the old stream and persists its partial turn before sending. Server-side checkpoints also upsert partial assistant parts during streaming so abrupt disconnects keep received progress; normal completion upserts the final parts under the same assistant message ID.

For retry, the error banner exposes `retry`; the hook sets a retry flag, removes/replaces the failed trailing assistant output as needed through `regenerate()`, and the transport sends the latest user text plus an optional `retry: true` flag in the request body. On the server, `retry: true` looks up the latest user turn for that user, verifies/uses the same user turn instead of inserting a duplicate user row, removes any partial assistant parts for that turn under the generation guard, and streams the new assistant response under the same `turn_id`. If no matching latest user turn exists (for example, a request failed before persistence), the server falls back to normal new-turn creation. Normal send remains backwards-compatible because `retry` is optional.

Alternative considered: have the client send a client-generated message ID and map it to D1 IDs. Rejected because client IDs are untrusted and add a cross-layer identity contract; the latest-turn retry protocol keeps the existing server-owned IDs.

### Result-card navigation and currency
Card parsers retain transaction/account IDs, currency, local dates, and the full ISO timestamp. Cards use the existing `/accounts/$accountId/transactions` route when an account ID is available, with `from`/`to` set to the transaction's exact ISO timestamp and `datePreset: 'custom'`; if only a local date is available, the fallback range covers that UTC day. Otherwise they fall back to `/transactions` with available search filters. Missing identifiers omit unavailable account/date segments and fall back to a search-only route or no link rather than rendering a broken path. Query totals/category rows format from the query result's `currency` field; account/transaction rows use each item's own currency, with IDR only as a final fallback. Add `chat.stop`, `chat.retry`, and `chat.viewTransactions` labels in both locales.

## Risks / Trade-offs

- **Fixed four-decimal scale limits maximum amount** (safe integer / 10,000) → enforce the numeric maximum in DTO/tool validation and document it; personal finance values remain far below the bound.
- **Migration backfill uses SQLite rounding for legacy decimals** → test representative values including 0.1/0.2 and fractional balances; if a legacy row has more than four fractional digits, fail migration validation rather than silently truncate.
- **Existing legacy text balance could diverge from units** → make service read paths treat units as source of truth; add migration verification comparing formatted units to legacy strings.
- **Transfer backfill could misclassify an unrelated category named `transfer`** → require both the transfer category and transfer-leg description pattern; new writes always set `kind` explicitly.
- **Retry endpoint can be called against a completed turn** → limit replacement to the latest user turn and only when it has no completed assistant response or when the client marks retry; generation guards prevent stale writes after clear.
- **Deep links depend on route search validation** → add tests with the real route search shape and fall back when IDs/dates are absent.

## Migration Plan

1. Add Drizzle schema fields and a new D1 migration adding `kind`, `amount_units`, `balance_units` with defaults, backfill values, then add/verify indexes needed for reporting (`kind` predicate can use existing user index; add composite indexes if query plans show scans).
2. Deploy backend code that reads/writes units, reruns local migration tests, and keeps compatibility formatting for API fields.
3. Deploy frontend controls/cards after backend accepts optional `retry`; old clients remain compatible because retry is opt-in.
4. Rollback: migration is additive; restore the pre-migration D1 backup or run a down-migration that drops the new columns after reverting backend writes. Verify ledger values before/after rollout with migration parity tests.

## Open Questions

None.
