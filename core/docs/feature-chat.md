# Feature: Chat Interface

The chat module is the primary natural-language interface for Cuan. It allows users to manage transactions, query their data, and manage their accounts without navigating complex UI forms.

## Context & Rationale
Rather than using complex UI forms, Cuan leverages AI to parse natural language into structured actions.
We use a Vercel AI SDK Tool Calling architecture. The AI acts as a parser and conversationalist, deciding which tool to trigger. The backend executes the actual SQL queries securely and returns raw JSON data back to the AI. Finally, the AI summarizes the result conversationally. This prevents hallucination and SQL injection risks while preserving a dynamic chat experience.

## Architecture

- **Endpoints:**
  - `POST /api/chat`: Non-streaming endpoint returning full structured tool results and text response.
  - `POST /api/chat/stream`: AI SDK UIMessage SSE stream returning text/reasoning/tool parts. Accepts optional `retry: true` to regenerate the latest matching user turn.
  - `POST /api/chat/stop`: Persists the client's received assistant parts for the latest matching user turn and advances the history generation so the stopped stream cannot append further parts.
  - `GET /api/chat/messages`: Retrieves the authenticated user's persisted conversation as `UIMessage` parts (rolling window of up to 15 messages, pruned by complete turn).
  - `DELETE /api/chat/messages`: Clears persisted history and advances the history generation guard so in-flight responses cannot re-save stale turns.
- **Controller:** `chat.controller.ts` routes incoming messages and requests to `ChatService`.
- **Service:** `chat.service.ts` loads prior conversation turns, invokes the LLM (via the Vercel AI SDK), coordinates tool execution, persists chat turns to Cloudflare D1, and enforces rolling retention limits.
- **Web client:** `web/src/modules/chat/hooks/use-chat-stream.ts` uses `@ai-sdk/react` `useChat` with `DefaultChatTransport`; it parses UIMessage parts, exposes stop/retry, and renders deterministic tool cards.
- **Handlers:**
  - `add-transaction.handler.ts`
  - `update-transaction.handler.ts`
  - `delete-transaction.handler.ts`
  - `manage-account.handler.ts`
  - `manage-category.handler.ts`
  - `query.handler.ts`
  - `transfer-funds.handler.ts`

## 7-Intent Tool System

The LLM uses predefined tools (`chat.tools.ts`) to fulfill user intents.

### 1. `add_transaction`
Used when the user wants to add one or more transactions (expenses or incomes).
- **Behavior:**
  - The LLM extracts transactions and triggers the `add_transaction` tool.
  - If `accountName` is omitted, the system falls back to the user's **default account**.
  - All extracted transactions are inserted into the database, and account balances are updated.
  - The handler returns the raw saved records, and the LLM formulates a confirmation message.

### 2. `update_transaction`
Used when the user wants to edit, correct, or update an existing transaction (e.g. "Wait, typo, make it 50k", "Actually that coffee was from BCA", "Change the category to Groceries").
- **Behavior:**
  - Can target a specific `transactionId` or default automatically to the user's **most recent transaction**.
  - Updates only the specified fields (`amount`, `category`, `accountName`, `description`, `date`, `type`).
  - Delegates to `transactionService.update` to atomically adjust the linked financial account balance (or swap accounts) using `db.batch()`.
  - Returns the updated transaction details for the LLM to format a clear confirmation.

### 3. `delete_transaction`
Used when the user wants to cancel, undo, or delete a recorded transaction (e.g. "Cancel that last coffee", "Delete the expense I just entered", "Undo").
- **Behavior:**
  - Can target a specific `transactionId` or default to the user's **most recent transaction**.
  - Delegates to `transactionService.remove` to delete the transaction record and reverse the balance impact on the linked financial account inside an atomic `db.batch()` block.
  - Returns deleted transaction details so the LLM can confirm the deletion.

### 4. `query_finances`
Used for analytical questions about the user's data (e.g., "what's my biggest expense this week?", "what is my BCA balance?").
- **Behavior:**
  - The LLM identifies the `queryType` (`biggest_expense`, `biggest_income`, `total_spent`, `total_income`, `transaction_count`, `recent_transactions`, `category_breakdown`, `account_balances`) and any `filters` (`period`, `category`, `accountName`, `currency`, `type`, `limit`).
  - The backend executes safe Drizzle ORM queries on Cloudflare D1 using integer money units.
  - Income/expense/biggest/category/typed-count totals exclude internal `transfer` entries; `recent_transactions` retains transfers for history questions.
  - Currency resolves from explicit `filters.currency`, otherwise a named account's currency, otherwise `IDR`. Monetary query outputs include the resolved `currency`.
  - `account_balances` returns each account's exact balance string and its own currency; `accountName` is matched only within the authenticated user.

### 5. `manage_account`
Used for account management operations via chat.
- **Behavior:**
  - The LLM extracts the action (`create_account`, `set_default`, `list_accounts`) and parameters.
  - Executes the requested action securely in the database.
  - The LLM receives the result and generates a confirmation reply.

### 6. `manage_category`
Used for custom category management operations via chat.
- **Behavior:**
  - The LLM extracts the action (`create_category`, `rename_category`, `list_categories`) and category names.
  - Executes the requested action securely in the database, tying custom categories to the user's ID.
  - The LLM receives the result and generates a confirmation reply.

### 7. `transfer_funds`
Used when the user wants to transfer money between two of their own financial accounts.
- **Behavior:**
  - The LLM extracts the `sourceAccount`, `destinationAccount`, `amount`, and `date`.
  - The backend verifies both accounts exist, retrieves the system `transfer` category, and atomically records the transfer as two transaction entries.
  - The backend adjusts balances of both accounts atomically inside a D1 `db.batch()` block.
  - Both transaction legs are marked `kind: 'transfer'` and excluded from reporting totals while remaining visible in history and account balances.
  - The handler returns the updated account balances and recorded transactions, allowing the LLM to format a detailed confirmation response.

## Conversational Memory & Persistence

To support continuous conversation and referential requests ("make *that* 50k", "delete *the last one*"):
1. **Multi-Turn Context:** Persisted `UIMessage` parts are converted to model messages with `convertToModelMessages`, replaying tool calls/results so transaction IDs and tool outputs remain available for corrections.
2. **D1 Message Persistence:** Turns are persisted to `chat_messages` (`id`, `user_id`, `role`, `content`, `parts`, `turn_id`, `created_at`) with paired user/assistant rows linked by `turn_id`. Partial assistant parts persist when a stream is stopped.
3. **Rolling Retention Pruning:** Message history is capped at 15 messages per user; pruning removes oldest complete turns and keeps the latest turn intact.
4. **Stop/Retry:** Stopping aborts the stream, calls `POST /api/chat/stop` with the received assistant parts, and advances the generation guard so late chunks cannot modify the stopped turn. Server-side checkpoints also persist partial assistant parts during streaming. Retry (`retry: true`) reuses the latest matching user turn, deletes its previous assistant rows under the generation guard, replays prior turns, and replaces the failed/partial response without adding a duplicate user message.
5. **Generation Guard:** `chat_history_state.generation` increments on clear; message writes and retry deletions only succeed for the generation active when the turn started.

## Result Cards

The UI renders deterministic cards from tool outputs rather than relying only on LLM-formatted text:
- Saved transactions, transfers, and query rows link to `/transactions` or `/accounts/$accountId/transactions` filtered by account/date/search when identifiers are present.
- Monetary values format using the tool/query result currency, falling back to `IDR` only when absent.
- Tool cards render running, completed, and `output-error` states from UIMessage tool parts.

## OpenAI-Compatible API
The interaction with the LLM is routed through `lib/ai-provider.ts`. It uses `@ai-sdk/openai` with the Chat Completions API against a single OpenAI-compatible endpoint, configurable via `OPENAI_API_KEY`, `OPENAI_BASE_URL`, and `OPENAI_MODEL`.

## Known Gotchas

- **Tool Fallbacks:** The AI might occasionally hallucinate an unsupported tool or format. Vercel AI SDK handles step looping up to the `stopWhen: stepCountIs(5)` limit; deterministic cards render tool results even when the final model step emits no text.
- **Account Matching:** The AI is instructed to return an `accountName`. The handler matches the exact name against the user's database accounts or falls back to the default account.
- **Local Migrations:** When running local development (`wrangler dev`), ensure local migrations are applied using `bun run db:migrate:local` so that the `chat_messages` table is initialized in the local D1 state.
