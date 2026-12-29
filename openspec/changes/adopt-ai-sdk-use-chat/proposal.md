# Proposal

## Why

The chat pipeline hand-parses Vercel AI SDK UI message chunks while `core` and `web` run different AI SDK majors, and persists only plain text replies. This produces empty assistant turns when a model calls a tool without following with text, drops tool inputs/results from reloaded history and conversational memory, lets aborted streams continue in the background, and leaves tool errors stuck in a running state.

## What Changes

- Replace the hand-written SSE parser and `useChatStream` state machine with `@ai-sdk/react` `useChat` and the SDK UIMessage parts protocol.
- Align the `ai` major version across `core`, `web`, and AI SDK adapter packages.
- Persist complete assistant turns as UIMessage parts (text, reasoning, tool calls, tool outputs, errors) instead of plain `content` only, with a migration and retention by conversation turns.
- Replay persisted parts to the model through `convertToModelMessages` so transactional follow-ups keep transaction IDs and tool context.
- Render tool results as deterministic UI cards (transaction, transfer, query/account/category results) instead of relying solely on model-generated markdown, so a tool-only turn still shows a visible result.
- **BREAKING**: change chat history API response shape from flat `{ content, toolCalls }` to UIMessage-shaped messages with `parts`; existing stored rows are migrated or exposed through a compatibility transform.

## Capabilities

### New Capabilities

- `chat-streaming`: Browser chat uses the official AI SDK UIMessage stream contract, correctly handles text, reasoning, tool lifecycle, errors, aborts, and renders tool outputs even when the model returns no prose.
- `chat-tool-execution`: Server tool loops expose complete results across all steps for both streaming and non-streaming chat endpoints, convert tool failures into recoverable typed results, and never silently return an empty assistant outcome after a tool ran.
- `chat-persistence`: Complete chat turns persist and reload with identical UI state, retention trims balanced turns, and prior tool calls/results are replayed into model context.

### Modified Capabilities

None; the project has no existing OpenSpec capability specs.

## Impact

- Backend: `core/src/modules/chat/*`, chat database schema and migration, `core/package.json` AI SDK dependencies.
- Frontend: `web/src/modules/chat/*`, `web/package.json` AI SDK dependencies.
- APIs: `GET /api/chat/messages` response shape; `POST /api/chat` and `POST /api/chat/stream` behavior for tool steps and errors.
- Tests: backend chat/stream/memory tests, frontend chat hook and message rendering tests.
