# Spec Delta

## Purpose

Defines server-side chat tool execution behavior for streaming and non-streaming endpoints so tool calls across every model step produce observable, recoverable outcomes instead of silently empty responses.

## ADDED Requirements

### Requirement: Tool results include every executed step

Chat responses SHALL expose the intent and structured results of every tool executed during a turn, not only tools from the final model step.

#### Scenario: Tool call followed by text response
- **WHEN** the model calls `add_transaction` in step 1 and responds with text in step 2
- **THEN** the non-streaming response reports intent `add_transaction` and includes the saved transaction, and the streaming response delivers the tool input, tool output, and text parts in order

#### Scenario: Multiple tools across steps
- **WHEN** a turn calls `query_finances` in step 1 and `update_transaction` in step 2
- **THEN** both tool outputs are present in the turn result and tool metrics record both executions

### Requirement: Intent classification reflects all tool calls

The response intent SHALL be derived from any completed tool call in the turn, with later recognized tools overriding earlier ones only when they actually executed.

#### Scenario: Earlier step tool is not overwritten by out-of-scope
- **WHEN** the final model step contains only prose after an earlier `add_transaction` tool call
- **THEN** the resulting intent is `add_transaction`, not `out_of_scope`, and its structured payload is included

### Requirement: Tool failures return recoverable error results

Validation and domain failures raised by tool handlers SHALL be converted into a structured tool error result delivered to both the model and the client, rather than crashing the chat request or leaving the tool state unresolved.

#### Scenario: Unknown category is rejected
- **WHEN** `add_transaction` references a category that does not exist
- **THEN** the tool result carries an error indicating the category is not found, the client receives a tool error part for that call, and the turn can complete with an error-aware assistant response

#### Scenario: Tool error does not reset the stream
- **WHEN** a tool execution fails mid-stream
- **THEN** the stream emits an error part for that tool call and remains usable for the rest of the turn

### Requirement: Tool loop termination preserves produced results

When the tool loop stops because it reaches its step limit or finishes with a tool-call reason, any tool outputs already produced SHALL remain part of the response and SHALL NOT be replaced by an empty assistant response.

#### Scenario: Step limit reached after a tool call
- **WHEN** the configured maximum steps is reached immediately after a tool call with no final text step
- **THEN** the response still includes that tool call's output in both streaming and non-streaming forms, and the assistant turn remains visible

#### Scenario: Model emits no final text after tool use
- **WHEN** the final step contains no text and no new tool call
- **THEN** the turn result keeps earlier tool outputs and does not report an empty or out-of-scope response
