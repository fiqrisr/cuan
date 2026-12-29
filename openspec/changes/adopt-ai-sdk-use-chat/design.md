# Design

## Context

See `proposal.md` for the motivation. Relevant current constraints:

- `core` runs `ai@6.0.209` + `@ai-sdk/openai@3.0.74`; `web` runs `ai@7.0.4` + `@ai-sdk/react@4.0.5`, but `@ai-sdk/react` is unused and the client hand-parses SSE chunks in `web/src/modules/chat/hooks/use-chat-stream.ts`.
- `core/src/modules/chat/chat.service.ts` uses `streamText(...).toUIMessageStreamResponse()` and persists plain text rows in `chat_messages`; the `toolCalls` column is never written. `processChat` reads `generateText` result getters that expose only the final step.
- `chat_messages` has no turn grouping; pruning deletes rows with `createdAt <= cutoff`, which can split a user/assistant pair.
- D1 has no interactive transactions; `db.batch([...])` is the atomic unit. Better Auth owns `user`/`session`; new chat tables must reference them without editing auth tables.
- `web` already imports `@cuan/ui` `Message`, `MessageBubble`, `Markdown`, and `MessageScroller`; visual design must stay inside the existing Inset Studio frame.

## Goals / Non-Goals

**Goals:**

- One AI SDK major across packages and one official UIMessage stream contract between server and browser.
- UIMessage parts as the single source of truth for live rendering, persistence, reload, and next-turn model context.
- Deterministic tool result cards that remain visible when the model emits no prose after a tool call.
- Atomic per-turn persistence with clear isolation and turn-aligned retention.
- Streaming and non-streaming tool loops expose results from every step, convert tool failures to recoverable error parts, and preserve outputs when the loop stops without final text.

**Non-Goals:**

- Multiple chat threads, message editing/branching/regeneration UI, file attachments, or stream reconnection/resume.
- Replacing `@cuan/ui` message components or redesigning the chat layout.
- Changing transaction/account/category domain rules or SQL batch semantics.
- Introducing a server-side conversation store outside D1 (no Durable Objects/Redis).

## Decisions

### 1. Align on AI SDK 7 across packages

Upgrade `core` to `ai` 7.x and `@ai-sdk/openai` 4.x; keep `web` on `ai` 7.x and `@ai-sdk/react` 4.x. Pin matching semver ranges in both workspaces so Bun resolves a single `ai` version in the lockfile.

- **Why:** `@ai-sdk/react@4` depends on `ai@7`; the server already streams `toUIMessageStreamResponse()` UI chunks. Aligning on v7 removes the v6/v7 chunk-type drift and unlocks `convertToModelMessages`, `UIMessage` parts, and `onEnd` with the full response message.
- **Alternatives:** downgrade `web` to `ai@6` + `@ai-sdk/react@3` (rejected: web already on v7 and v7 is current); keep mixed majors and hand-parse (rejected: preserves current bug class).

### 2. Use UIMessage parts as the chat message model

Replace the flat `ChatMessage`/`ToolCall` client types with SDK `UIMessage` (role, ordered `parts`). Render parts in order:

- `text` parts -> existing `Markdown` inside `MessageBubble`.
- `reasoning` parts -> existing collapsible details block.
- tool parts (`type: "tool-<name>"` with SDK state `input-streaming | input-available | output-available | output-error`) -> deterministic cards keyed by tool name:
  - `add_transaction` -> transaction confirmation card from `output.savedTransactions`
  - `transfer_funds` -> transfer card from `output.transfer`
  - `query_finances` -> query result card from the query result payload (totals, lists, category breakdown)
  - `manage_account` / `manage_category` -> account/category result card
  - `update_transaction` / `delete_transaction` -> updated/deleted transaction summary card
  - unknown/dynamic tool -> generic tool status pill
- While `status` is `submitted` or `streaming` and no visible parts exist, show the existing loading indicator; a tool-only turn renders its tool card without requiring text.

The heavier `assistant-ui` package is rejected: it owns styling/thread primitives that conflict with `@cuan/ui`, and this app needs one rolling conversation, not a thread framework.

To avoid duplicate confirmations (card + model Layout 1 markdown), adjust `chat.prompt.ts` so transactions/transfers/accounts/categories are confirmed with short prose and the structured card; keep query prose and clarification/refusal rules intact. `i18n` keys are added for card labels and errors.

### 3. Client transport and lifecycle

Use `useChat` from `@ai-sdk/react` with `DefaultChatTransport` pointed at `${API_BASE_URL}/api/chat/stream` (`credentials: 'include'`). `prepareSendMessagesRequest` extracts the newest user text from the hook's `messages` and sends the existing body contract `{ message, locale, timezone }` so server validation and DB-authoritative history stay intact; request-id headers and telemetry wrappers are preserved around the transport's fetch.

- Aborting is delegated to the transport (`abortSignal` passed to `fetch`), so `stop()` on new submit/clear/unmount actually cancels the request.
- Initial history loads from `GET /api/chat/messages` into `setMessages`; the composer stays disabled until that load settles so a late response cannot overwrite a newly submitted message.
- `clearChat` calls `stop()`, sends `DELETE /api/chat/messages`, clears messages and error. Server generation guarding (below) remains the authority if a cancel arrives late.
- `status === 'submitted' || status === 'streaming'` replaces `isLoading`; SDK `error` drives `ChatErrorBanner`. Existing `applyChatStreamEvent` and SSE parsing are deleted.

### 4. Server stream flow and persistence

Add `parts` (TEXT JSON) and `turn_id` (TEXT, nullable) to `chat_messages`; leave `content` as the derived/legacy plain text and keep `tool_calls` in the table for rollback compatibility though new code stops using it. Add `chat_history_state(user_id PK references user, generation integer not null default 0)`.

Per streaming request:

1. Read `generation` for the user and load prior persisted messages; convert them to model messages with `convertToModelMessages`. Client-supplied history is no longer trusted or used for model context.
2. Create `turnId` and a server-owned user message ID; build the user UIMessage with one text part; insert the user row with `turnId` guarded by the captured generation (SQL `INSERT ... SELECT ... WHERE` or equivalent conditional statement in a batch).
3. Call `streamText({ ..., abortSignal: request.signal, stopWhen: stepCountIs(5) })` where steps 5 replaces 3 to allow common multi-tool sequences; the step constant is named and documented.
4. Return `toUIMessageStreamResponse({ generateMessageId, onError, onEnd })`. `generateMessageId` supplies the assistant message ID so the live streamed message and persisted row share an ID. `onError` maps known domain errors to their user-facing text and logs/hides unknown errors.
5. In `onEnd`, persist `responseMessage` as the assistant row (`parts` JSON from `responseMessage.parts`, same `turnId`, `content` derived from text parts) only if it has at least one part and the generation still matches. If the stream was aborted after partial output, the SDK's stream cancel/flush invokes `onEnd` with the partial `responseMessage`; the SDK also feeds the `tool-error` part to the model as error text so the loop can continue.

Persistence of the assistant row and pruning run in one `db.batch`. Pruning selects the oldest **whole turns** (`turn_id`; legacy null rows grouped by adjacent user->assistant order) and deletes their exact row IDs until the remaining rows fit the existing 15-message budget. No timestamp-range delete, so same-millisecond rows are never over-deleted. An incomplete newest turn (user row with no assistant yet) is kept.

`DELETE /api/chat/messages` deletes the user's rows and increments `chat_history_state.generation` in one `db.batch`. Every turn write carries the captured generation in its conditional statement, so a clear that completes while a stream is in flight prevents that stream's `onEnd` from resurrecting messages.

`GET /api/chat/messages` returns chronologically ordered UIMessage-shaped objects (`id`, `role`, `parts`) ordered by `created_at` then SQLite `rowid` for same-ms stability. Legacy rows with null `parts` synthesize `[{ type: 'text', text: content }]`; legacy `toolCalls` JSON is ignored. `GetChatMessagesResponseDto` is updated to the new shape.

Non-streaming `POST /api/chat`:

- Extract tool outcomes from `aiResponse.steps` (all steps), not the final-step getter; build the intent by iterating recognized tool parts/results in order, and expose tool errors in an optional `toolErrors` field on `ChatResult`.
- Persist the turn through the same history helper using UIMessage parts assembled from steps (text/reasoning/tool calls/outputs), guarded by generation.

### 5. Tool execution and error semantics

Keep handler validation `BadRequestError` throws as the signal so the AI SDK converts them into `tool-error` parts (`tool-output-error` chunks) that are both rendered in the UI as an error state and passed to the model as error text. Wrap tool `execute` at the boundary to log unexpected errors and rethrow only a safe message; configure stream `onError` to preserve known domain messages while returning a generic message for unknown failures.

Both stream and non-stream `/api/chat/stream` and `/api/chat` use all-step extraction; `stopWhen` termination with pending tool outputs still returns/streams those parts and the derived intent. When the final step has no text after a tool call, the response keeps the structured payload instead of reporting `out_of_scope`.

## Risks / Trade-offs

- **AI SDK v7 API details differ from v6** (deprecated `onFinish` in UI stream options, tool part type names) -> implement against installed v7 types; `bun run check` / typecheck catches drift before UI work.
- **Additive migration must stay rollback-safe** -> do not drop `content`/`tool_calls`; old code ignores new nullable columns and reads derived `content`; rollback simply reverts code (state table stays unused).
- **Persisting user messages immediately leaves unanswered user turns on hard failure/abort before any assistant part** -> accepted: matches history fidelity; UI already shows the user message and no empty assistant row. Sidebar/header shows errors not persisted.
- **Structured cards duplicate model markdown if the prompt is ignored** -> prompt asks for concise confirmations; cards remain the deterministic surface, duplicate prose is cosmetic and does not hide results.
- **Increasing step cap to 5 adds latency/token cost for tool-heavy turns** -> capped by constant and existing rate limiter; revisit if telemetry shows cost growth.
- **D1 batch + conditional generation check is the isolation mechanism, not a transaction** -> all turn writes and clear use single `db.batch`/conditional statements; concurrent pruning deletes exact old turn IDs so it cannot remove a newer turn.
- **Loading saved history races with first submit** -> composer disabled until history load resolves; server remains DB-authoritative either way.

## Migration Plan

1. Upgrade `core` dependencies to `ai` 7.x and `@ai-sdk/openai` 4.x; align `web` `ai`/`@ai-sdk/react` ranges; verify one `ai` version is resolved.
2. Add Drizzle migration for nullable `parts`, nullable `turn_id`, and `chat_history_state`; run local/remote migration before deploying code. No destructive alter/backfill required.
3. Ship backend history helper + stream/non-stream tool fixes + updated DTOs, then client `useChat` + part renderers + prompt/i18n updates; update tests alongside.
4. Rollback: revert code; additive columns/table remain unused by previous version and `content` is still populated.
