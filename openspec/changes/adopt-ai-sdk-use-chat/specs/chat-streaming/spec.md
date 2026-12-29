# Spec Delta

## Purpose

Defines how the browser chat surface consumes streamed assistant turns, including incremental text and reasoning, tool activity, structured tool results, errors, and cancellation.

## ADDED Requirements

### Requirement: Streaming renders assistant parts incrementally

The chat UI SHALL render assistant output as ordered UIMessage parts (reasoning, tool calls, text) and update them incrementally as stream events arrive without losing previously received parts.

#### Scenario: Text and reasoning arrive over time
- **WHEN** the server streams reasoning followed by text deltas for an assistant turn
- **THEN** the assistant message shows the reasoning collapsible while streaming and appends the text progressively in arrival order

#### Scenario: Multiple tool calls arrive in one turn
- **WHEN** the server streams tool call A, its output, tool call B, and its output before any prose
- **THEN** both tool calls appear in the assistant turn in arrival order and each transitions from running to done or error independently

### Requirement: Tool results render without relying on model prose

The chat UI SHALL render completed tool outputs as visible deterministic content (for example transaction, transfer, query, account, or category result cards derived from the tool output) even when the assistant produces no text.

#### Scenario: Tool call completes with no assistant text
- **WHEN** a stream finishes after an `add_transaction` tool output with zero text deltas
- **THEN** the assistant turn displays a visible transaction confirmation card and a completed tool state, and does not render an empty assistant bubble

#### Scenario: Tool output error is reported
- **WHEN** a tool execution fails and the server sends a tool error event
- **THEN** the corresponding tool call shows an error state and a readable error message, and the assistant turn does not remain stuck in a running state

### Requirement: Stream errors and empty turns remain visible

A stream-level failure SHALL set an error banner while keeping the user message already submitted, and the UI SHALL NOT leave an assistant message rendered as an empty bubble after the stream ends.

#### Scenario: Network error occurs mid-turn
- **WHEN** the response stream fails after the user message was submitted
- **THEN** the user message remains visible, an error banner is shown, and any assistant message with no content or tool parts is removed

#### Scenario: Assistant finishes with no parts
- **WHEN** a completed stream delivers no text, reasoning, or tool parts for the assistant
- **THEN** the empty assistant message is not rendered

### Requirement: Cancellation stops prior streams cleanly

Starting a new request, clearing chat, or unmounting the chat page SHALL abort the in-flight request, and events or completion callbacks from an aborted request SHALL NOT mutate the current message list.

#### Scenario: User sends a new message while one is streaming
- **WHEN** the user submits message B while assistant response A is still streaming
- **THEN** request A is aborted, its partial assistant content is finalized without further updates, and message B starts as the only active stream

#### Scenario: User clears chat while streaming
- **WHEN** the user clears chat while an assistant response is streaming
- **THEN** the in-flight request is aborted and the message list remains empty without later events repopulating it
