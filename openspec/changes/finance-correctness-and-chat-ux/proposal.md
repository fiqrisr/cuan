# Proposal

## Why

Financial results and chat controls are inconsistent: internal transfers inflate income/spending statistics, ledger balances use floating-point SQL and JavaScript arithmetic, a multi-item chat entry can partially save, chat has no explicit stop or retry control, and result cards are not connected to the transaction pages. Fixing these now protects trust in stored balances and makes the recently migrated chat stream usable under failure.

## What Changes

- Classify internal transfers separately and exclude them from income, spending, category breakdown, spending-change, and transaction-summary totals while keeping transfer rows visible in history and account balances.
- Store transaction amounts and account balances as exact scaled integer units, mirror decimal strings for API compatibility, and replace floating-point balance/stat aggregation with shared money helpers and integer arithmetic.
- Make multi-transaction chat creation validate every item first and write all inserts plus balance updates in one `db.batch`; no partial save on validation failure.
- Add explicit account-balance query support to `query_finances` and return/format the queried currency instead of assuming IDR.
- Add chat stream controls: explicit stop while streaming, partial-result persistence, retry of a failed turn without duplicating the user message, and an actionable error banner.
- Add deep links from transaction, transfer, and query result cards to the existing transaction/account history views, filtered by account and date where available.
- Update chat feature documentation for the final stream/control and result-card behavior.

Out of scope: destructive-action confirmation/undo, multi-thread chats, stream resume after reload, summaries/token-budgeted memory, budgets/recurring features, and arbitrary multi-currency aggregate conversion.

## Capabilities

### New Capabilities
- `finance-ledger`: exact money storage and arithmetic for transactions/accounts, transfer classification, and atomic multi-transaction creation.
- `finance-reporting`: income/spending/category statistics and chat financial queries that exclude internal transfers, support account balances, and preserve query currency.
- `chat-stream-controls`: user-controlled stopping and retry of a chat turn with abort, partial persistence, and non-duplicating recovery.
- `chat-result-cards`: result-card deep links to account/transaction history and currency-aware query formatting.

### Modified Capabilities
None. No durable main specs exist yet; prior chat behavior is currently described only in the archived-scope change artifacts.

## Impact

- **Database**: new D1 migration for transfer classification and scaled integer amount/balance columns with backfill.
- **Backend**: transaction, financial-account, chat query/tool/handler/service modules, DTO validation, and tests.
- **Frontend**: chat hook/page/header/input/error-banner/card/message-item components, locale files, transaction route linkage, and chat tests.
- **Docs**: `core/docs/feature-chat.md`.
- **APIs**: list/query summary values remain numeric but exclude transfers; `query_finances` gains `account_balances` and optional currency; cards use output currency and links.
