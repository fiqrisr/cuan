# Spec Delta

## Purpose

Keep the financial ledger exact and atomic: stored amounts and account balances preserve decimal precision, multi-entry chat writes commit all or nothing, and transfers between a user's own accounts are distinguishable from ordinary income and expenses.

## ADDED Requirements

### Requirement: Exact monetary values
The system SHALL store transaction amounts and account balances with exact decimal values, preserving up to four fractional digits without binary floating-point drift. Transactions and balance changes SHALL use exact integer arithmetic for stored values while API responses continue to expose decimal amounts.

#### Scenario: Fractional amounts do not drift
- **WHEN** two transactions of 0.10 and 0.20 are recorded against the same account
- **THEN** the account balance changes by exactly 0.30 and no `0.30000000000000004`-style value is stored or returned

#### Scenario: Unsupported precision is rejected
- **WHEN** a transaction or transfer amount is supplied with more than four fractional digits or is non-positive
- **THEN** the request is rejected with a validation error and no transaction or balance change is persisted

### Requirement: Atomic account balance maintenance
Every create, update, delete, and transfer operation that affects an account balance SHALL update the transaction row and the linked account balance in the same atomic database batch. If any statement fails, neither the transaction change nor the balance change is persisted.

#### Scenario: Update reverses and reapplies balance impact
- **WHEN** an expense transaction changes amount or moves to another account
- **THEN** the old account balance is reversed by the old impact and the new account balance is adjusted by the new impact in one atomic batch

#### Scenario: Delete restores the account balance
- **WHEN** a transaction linked to an account is deleted
- **THEN** the row is removed and the account balance is increased or decreased by the exact reversed impact in one atomic batch

### Requirement: All-or-nothing multi-transaction creation
Recording multiple transactions in one chat entry SHALL validate every item before writing any row, then persist all inserts and all linked account balance updates in one atomic batch. Saved transactions SHALL be returned in input order.

#### Scenario: Later item validation fails
- **WHEN** a chat message contains two transactions and the second references an unknown category or account
- **THEN** no transaction row is inserted, no account balance changes, and the chat turn receives a tool error naming the failure

#### Scenario: All items are valid
- **WHEN** a chat message contains multiple valid transactions for one or more accounts
- **THEN** all transactions are inserted and every affected account balance is updated in one batch, and each saved transaction is returned

### Requirement: Internal transfers are classified apart from income and expense
A transfer between two of the user's accounts SHALL record both legs as internal transfer entries and update both account balances atomically. Internal transfer entries SHALL remain visible in transaction history and account balances but are distinguished from ordinary income and expense entries for reporting.

#### Scenario: Transfer records both legs atomically
- **WHEN** a user transfers 100 from Cash to Bank
- **THEN** Cash decreases by 100, Bank increases by 100, two linked-direction transfer entries are stored, and both entries are marked as internal transfers

#### Scenario: Transfer history remains visible
- **WHEN** the user views transaction history or an account balance after a transfer
- **THEN** the transfer entries and updated account balances are present
