# Spec Delta

## Purpose

Turn chat financial result cards from static summaries into navigable, currency-correct records connected to the transaction and account views.

## ADDED Requirements

### Requirement: Result cards link to financial history
Transaction, transfer, and query result cards SHALL provide navigation to the relevant existing transaction history view. Saved transaction cards SHALL link to the transaction's account history filtered to the transaction date when account and date data are present; transfers SHALL link to the source or destination account history filtered to the transfer date; query transaction rows SHALL link to a transaction listing filtered by their identifying fields when available.

#### Scenario: Transaction card opens matching history
- **WHEN** a saved transaction card has an account id and local date
- **THEN** following its history link shows that account's transactions filtered to the transaction date

#### Scenario: Transfer card opens account history
- **WHEN** a transfer card has source or destination account ids and a local date
- **THEN** following its history link shows the corresponding account's transactions for that date

#### Scenario: Missing identifiers degrade gracefully
- **WHEN** a result card omits account or date identifiers needed for a link
- **THEN** the card still renders its available details without a broken link

### Requirement: Result cards format currency from the result
Result cards SHALL format monetary values using the currency carried by the tool result or query result, falling back to IDR only when no currency is present. Query breakdown and total values SHALL use the currency reported by that query instead of a hardcoded currency.

#### Scenario: USD query card
- **WHEN** a query result reports totals in USD
- **THEN** the card formats amounts as USD, not IDR

#### Scenario: Mixed cards use each result's currency
- **WHEN** a turn includes a USD account or transaction and an IDR result
- **THEN** each card formats its own monetary values with its own currency
