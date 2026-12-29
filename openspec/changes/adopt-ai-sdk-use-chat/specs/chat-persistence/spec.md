# Spec Delta

## Purpose

Defines durable per-user chat history so complete turns, including tool activity and reasoning, reload with the same visible state and are replayed accurately into future model context.

## ADDED Requirements

### Requirement: Complete turns are persisted

The system SHALL persist each accepted user message and the resulting assistant turn with its ordered parts (text, reasoning, tool calls, tool outputs, and error states) for the authenticated user.

#### Scenario: Tool-only assistant turn is persisted
- **WHEN** a user submits a message and the assistant turn completes with a tool call and no text
- **THEN** reloading chat returns the user message and the assistant turn containing the tool part and its output

#### Scenario: Stream is aborted after partial assistant output
- **WHEN** the user aborts a stream after receiving some assistant text or tool output
- **THEN** the user message and the already-delivered assistant parts are persisted, while an assistant turn with no delivered parts is not persisted

### Requirement: History reload matches live visible state

The chat history endpoint SHALL return stored messages in chronological order as UIMessage-shaped objects with parts so that reloading renders the same text, reasoning, tool statuses, tool result cards, and error indicators shown live.

#### Scenario: Reload after completed tool turn
- **WHEN** the client fetches chat history after a turn containing a completed transaction tool call
- **THEN** the response includes the tool input and output in its parts and the UI renders the same transaction card and completed state as during the live stream

#### Scenario: Legacy text-only rows are readable
- **WHEN** chat history contains rows stored before this change with only plain text content
- **THEN** those rows are returned as messages whose parts contain the original text and remain visible in the UI

### Requirement: Retention trims complete turns only

History pruning SHALL remove the oldest complete conversation turns so that retained history never begins with an orphan assistant message, never separates a user message from its assistant reply, and stays within the configured message budget.

#### Scenario: Pruning near the retention limit
- **WHEN** additional messages are saved beyond the retention budget
- **THEN** the oldest user and assistant messages are removed together and the remaining history is a contiguous sequence of complete turns

#### Scenario: Same-timestamp messages during pruning
- **WHEN** multiple messages in the turn being pruned share the same creation timestamp
- **THEN** all messages belonging to the pruned turn are removed and no messages from newer turns are removed

### Requirement: Persisted tool context is replayed to the model

Building conversation context for a new turn SHALL include prior tool calls and tool outputs from persisted assistant parts so the model can resolve follow-up corrections such as changing or deleting the last transaction.

#### Scenario: Follow-up correction references prior transaction
- **WHEN** turn 1 records a transaction through a tool call and turn 2 asks to correct its amount
- **THEN** the model receives the prior tool call and output including the transaction identifier and defaults to updating that transaction instead of creating a duplicate

#### Scenario: History conversion preserves tool pairing
- **WHEN** prior persisted turns contain tool calls with matching outputs
- **THEN** the converted model messages include each tool call paired with its result in the original order and omit orphan tool parts

### Requirement: Clearing chat is isolated from in-flight streams

Clearing chat SHALL delete all stored messages for the user, and an assistant stream started before the clear SHALL NOT write new messages after the clear completes.

#### Scenario: Clear during active stream
- **WHEN** the user clears chat while an assistant stream from before the clear is still active
- **THEN** the clear aborts that stream, deletes stored history, and a subsequent history fetch returns an empty list

#### Scenario: Clearing removes user-specific history only
- **WHEN** one user clears chat while another user has stored messages
- **THEN** only the clearing user's messages are deleted and the other user's history is unchanged
