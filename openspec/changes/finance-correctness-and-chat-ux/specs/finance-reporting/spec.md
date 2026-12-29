# Spec Delta

## Purpose

Make financial reporting and chat queries report real income and spending without transfer noise, expose account balance queries, and preserve the currency of queried results.

## ADDED Requirements

### Requirement: Internal transfers excluded from income and spending reporting
Dashboard statistics, transaction-list summaries, category breakdowns, and spending-change comparisons SHALL exclude internal transfer entries from income, expense, and category totals. Net cash flow SHALL reflect only non-transfer income minus non-transfer expense.

#### Scenario: Dashboard ignores transfer inflation
- **WHEN** a user has income of 1,000, expense of 200, and an internal transfer of 500 between own accounts
- **THEN** dashboard total income is 1,000, total expense is 200, net savings is 800, and the transfer category does not appear in expense category breakdown or spending changes

#### Scenario: Transaction-list summary ignores transfers
- **WHEN** a transaction listing includes transfer rows alongside ordinary rows
- **THEN** summary total income, total expense, and net cash flow count only non-transfer rows while transfer rows remain in the returned list

### Requirement: Chat financial queries exclude transfer noise
Chat queries for biggest expense, biggest income, total spent, total income, category breakdown, and typed transaction counts SHALL exclude internal transfer entries. Unfiltered recent transactions SHALL continue to include transfer entries so the model can answer history questions.

#### Scenario: Spending query after a transfer
- **WHEN** the user asks total spending for a period containing one expense of 200 and one internal transfer of 500
- **THEN** the query reports total spent of 200, not 700

#### Scenario: Recent history query
- **WHEN** the user asks for recent transactions after a transfer
- **THEN** the transfer entries are included in the recent transaction result

### Requirement: Account balance queries
Chat financial queries SHALL support an `account_balances` query type that returns the user's accounts with name, type, currency, exact balance, and default status. An optional account name filter SHALL return only the matching account; an unknown filter SHALL return an empty account list rather than an arbitrary account.

#### Scenario: Query a named account balance
- **WHEN** the user asks the balance of account "BCA"
- **THEN** the chat query returns the BCA account with its currency and exact balance

#### Scenario: Query all balances
- **WHEN** the user asks for all account balances
- **THEN** the chat query returns every account for that user with balances and default markers

#### Scenario: Unknown account filter
- **WHEN** the account balance query names an account that does not exist
- **THEN** the result has no accounts and the assistant explains that the account was not found

### Requirement: Currency-aware financial queries
Financial queries SHALL accept an optional three-letter currency filter. When omitted, the currency defaults to IDR; when an account filter resolves to an account, its currency SHALL be used unless explicitly overridden. Query totals and breakdowns SHALL include the currency they represent and SHALL not sum amounts from other currencies.

#### Scenario: USD totals stay USD
- **WHEN** the user queries total spending for USD transactions
- **THEN** only USD rows are summed and the result identifies USD as its currency

#### Scenario: Account currency inferred
- **WHEN** a query filters by an account whose currency is USD and does not specify currency
- **THEN** the query operates on USD rows and reports USD
