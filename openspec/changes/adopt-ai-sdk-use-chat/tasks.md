# Tasks

## 1. Align AI SDK dependencies

- [x] 1.1 Upgrade `core` to `ai` 7.x and `@ai-sdk/openai` 4.x, align `web` `ai`/`@ai-sdk/react` ranges to the same `ai` 7.x, and verify `bun install` succeeds with a single resolved `ai` version via `bun pm ls ai` (repeat `--all` if workspace tree requires it).
- [x] 1.2 Update contact points affected by the v7 API surface in `core/src/lib/ai-provider.ts` and `core/src/modules/chat/chat.service.ts` (for example `onFinish` -> `onEnd` on UI stream options) and verify `moon check --all` reports no type errors for those files.

## 2. Chat history storage and context

- [x] 2.1 Add nullable `parts` and `turn_id` columns to `chat_messages` plus `chat_history_state` to `core/src/modules/chat/chat.schema.ts` and create the additive Drizzle migration; verify `cd core && bun run db:migrate:local` succeeds and applies on a fresh local database. Keep `content` and `tool_calls` columns for rollback compatibility.
- [x] 2.2 Implement the chat history helper in `core/src/modules/chat` for UIMessage persistence: legacy text-to-parts mapping, server-owned message IDs, generation-guarded user/assistant inserts, turn-aligned pruning by `turn_id` (legacy adjacency fallback), and `convertToModelMessages` history building; verify with new tests covering legacy rows, same-timestamp pruning, clear-generation rejection, and prior tool call/output replay. Run `cd core && bun test tests/chat-history.test.ts`.
- [x] 2.3 Update `DELETE /api/chat/messages` to delete rows and increment the user's history generation in one `db.batch`, and verify a clear issued during an active turn leaves history empty after that turn ends.

## 3. Server stream and tool execution

- [x] 3.1 Add the tool error boundary in `core/src/modules/chat/chat.tools.ts` so known `BadRequestError` messages pass through while unexpected tools errors are logged and replaced with a safe message; verify with a test that a tool failure produces an error part and does not abort the turn.
- [x] 3.2 Rewrite `streamChat` to pass `request.signal` into `streamText`, use v7 `toUIMessageStreamResponse({ generateMessageId, onError, onEnd })`, persist partial/completed assistant parts on `onEnd` through the history helper, and keep AI generation metrics; verify with integration tests for tool-only turns, tool output error chunks, aborted partial assistant persistence, and generation-guarded late saves.
- [x] 3.3 Fix `processChat` to collect tool results and tool errors from `aiResponse.steps` across all steps, expose optional `toolErrors` on `ChatResult`, derive intent from every executed tool, and return structured payloads when the final step has no text; verify with tests for step-1 tool + step-2 prose and step-limit termination.
- [x] 3.4 Update chat controller/DTOs for the new history response shape and request handling (remove client-history trust from model context, keep `{ message, locale, timezone }`), pass the request abort signal, and verify `cd core && bun test tests/chat.test.ts tests/chat-memory.test.ts` passes with updated mocks for the v7 stream API.

## 4. Frontend useChat and structured rendering

- [x] 4.1 Replace `web/src/modules/chat/hooks/use-chat-stream.ts` with `@ai-sdk/react` `useChat` plus a `DefaultChatTransport` request body preparer, preserving request-id headers/telemetry, loading saved history with a submit-race guard, and wiring stop/clear; verify with tests for saved-history loading, body preparation, clear during stream, and no stale updates after abort.
- [x] 4.2 Update `web/src/modules/chat/types.ts`, `chat-message-item.tsx`, `chat-message-list.tsx`, and `chat-page.tsx` to render UIMessage parts in order (text markdown, reasoning details, tool cards for all seven tools, error states, loading indicator based on SDK status) and remove the old flat-message renderer; verify with component tests for a tool-only turn, tool error, reasoning/text order, and no empty assistant bubble.
- [x] 4.3 Add i18n labels for tool cards/errors and adjust `core/src/modules/chat/chat.prompt.ts` so confirmations are concise and defer transaction/transfer/account/category layout details to cards; verify `cd core && bun test tests/chat-prompt.test.ts` and frontend chat tests pass.

## 5. Integration verification

- [x] 5.1 Verify backend chat suites plus frontend chat tests pass together: `cd core && bun test tests/chat.test.ts tests/chat-memory.test.ts tests/chat-history.test.ts` and `cd web && bun test src/modules/chat`, and `moon check --all` reports no type errors.
- [x] 5.2 Verify the real chat surface in the browser: submit a transaction, confirm the tool card appears with no blank bubble, reload to confirm identical rendered history, abort/start a new message to confirm the old stream stops, and clear chat during a stream to confirm it stays empty.

## Workflow follow-up

- Archive the change after review and verification are complete.
