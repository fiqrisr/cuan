# Spec Delta

## Purpose

Give users explicit control over an in-flight chat turn and a reliable way to retry a failed turn without duplicating their message or leaving stale stream output behind.

## ADDED Requirements

### Requirement: Stop an in-flight response
While a chat turn is submitted or streaming, the composer or chat controls SHALL expose a stop action. Activating stop SHALL abort the in-flight request, retain the user message and any assistant parts already received, and re-enable normal input.

#### Scenario: Stop mid-response
- **WHEN** the assistant is streaming and the user activates stop
- **THEN** the request is aborted, the existing user message and received assistant parts remain visible, and no further chunks update the message

#### Scenario: Stop is reflected after reload
- **WHEN** the user stops after the assistant has produced a tool card or partial text and reloads the chat
- **THEN** the same user message and assistant parts that were visible after stopping are loaded from history

#### Scenario: Stop does not leave controls busy
- **WHEN** the user activates stop
- **THEN** the send control becomes available again and the loading state ends

### Requirement: Submit after stopping replaces the old stream
Sending a new message while a previous response is streaming or after it was stopped SHALL abort the previous stream before starting the new turn. Chunks from the old request SHALL NOT update the new turn.

#### Scenario: Rapid follow-up
- **WHEN** the user sends a message while a slow response is still streaming
- **THEN** the old stream is aborted and the new message starts a fresh turn with no late chunks from the old response

### Requirement: Retry a failed turn
When a chat request or stream fails, the error surface SHALL include a retry action. Retrying SHALL regenerate the assistant response for the latest user turn without adding a duplicate user message, and SHALL replace any failed or partial assistant output for that turn with the new result.

#### Scenario: Retry after stream failure
- **WHEN** the latest chat request fails and the user activates retry
- **THEN** the same latest user message is sent again, no second user message is added, and the new assistant output replaces the failed turn

#### Scenario: Retry after partial failure
- **WHEN** an error occurs after some assistant text was received and the user activates retry
- **THEN** the new successful assistant response replaces the failed partial response

#### Scenario: Error clears on retry
- **WHEN** the user activates retry
- **THEN** the previous error banner is cleared while the retry is in progress and only a new failure shows an error
