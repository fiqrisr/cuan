import {
  type ContentPart,
  createUIMessageStreamResponse,
  generateText,
  type ModelMessage,
  readUIMessageStream,
  stepCountIs,
  streamText,
  type ToolSet,
  type UIMessage,
  type UIMessageChunk,
} from 'ai';
import { env } from '@/env';
import { getLanguageModel } from '@/lib/ai-provider';
import { BadRequestError } from '@/lib/error';
import { logger } from '@/lib/logger';
import { metrics } from '@/lib/metrics';
import { categoryService } from '../category/category.service';
import { financialAccountService } from '../financial-account/financial-account.service';
import { getSystemPrompt, normalizeTimezone } from './chat.prompt';
import { buildChatTools } from './chat.tools';
import type {
  ChatResult,
  ChatToolError,
  ChatUIMessage,
  SavedTransaction,
  SavedTransfer,
} from './chat.types';
import { chatHistoryService } from './chat-history.service';

export const CHAT_MAX_STEPS = 5;

type PendingToolPart = {
  index: number;
  toolName: string;
  toolCallId: string;
  input: unknown;
};

function safeToolErrorMessage(error: unknown): string {
  if (error instanceof BadRequestError) return error.message;
  if (error instanceof Error && 'statusCode' in error && error.statusCode === 400) {
    return error.message;
  }
  return 'Unable to complete that action. Please try again.';
}

function createToolPart(
  toolName: string,
  fields: {
    toolCallId: string;
    input: unknown;
    output?: unknown;
    errorText?: string;
  },
): UIMessage['parts'][number] {
  const type = `tool-${toolName}`;
  if (fields.errorText !== undefined) {
    return {
      type,
      toolCallId: fields.toolCallId,
      state: 'output-error',
      input: fields.input,
      errorText: fields.errorText,
    } as UIMessage['parts'][number];
  }
  if ('output' in fields) {
    return {
      type,
      toolCallId: fields.toolCallId,
      state: 'output-available',
      input: fields.input,
      output: fields.output,
    } as UIMessage['parts'][number];
  }
  return {
    type,
    toolCallId: fields.toolCallId,
    state: 'input-available',
    input: fields.input,
  } as UIMessage['parts'][number];
}

function buildAssistantPartsFromSteps(
  steps: Array<{ content: ContentPart<ToolSet>[] }>,
): UIMessage['parts'] {
  const parts: UIMessage['parts'] = [];
  const pendingTools = new Map<string, PendingToolPart>();

  for (const step of steps) {
    parts.push({ type: 'step-start' });
    for (const part of step.content) {
      switch (part.type) {
        case 'text':
          if (part.text) parts.push({ type: 'text', text: part.text });
          break;
        case 'reasoning':
          if (part.text) parts.push({ type: 'reasoning', text: part.text });
          break;
        case 'tool-call': {
          const pending: PendingToolPart = {
            index: parts.length,
            toolName: part.toolName,
            toolCallId: part.toolCallId,
            input: part.input,
          };
          pendingTools.set(part.toolCallId, pending);
          parts.push(
            createToolPart(part.toolName, {
              toolCallId: part.toolCallId,
              input: part.input,
            }),
          );
          break;
        }
        case 'tool-result': {
          const pending = pendingTools.get(part.toolCallId);
          const toolPart = createToolPart(pending?.toolName ?? part.toolName, {
            toolCallId: part.toolCallId,
            input: pending?.input ?? part.input,
            output: part.output,
          });
          if (pending) {
            parts[pending.index] = toolPart;
          } else {
            pendingTools.set(part.toolCallId, {
              index: parts.length,
              toolName: part.toolName,
              toolCallId: part.toolCallId,
              input: part.input,
            });
            parts.push(toolPart);
          }
          break;
        }
        case 'tool-error': {
          const pending = pendingTools.get(part.toolCallId);
          const toolPart = createToolPart(pending?.toolName ?? part.toolName, {
            toolCallId: part.toolCallId,
            input: pending?.input ?? part.input,
            errorText: safeToolErrorMessage(part.error),
          });
          if (pending) {
            parts[pending.index] = toolPart;
          } else {
            pendingTools.set(part.toolCallId, {
              index: parts.length,
              toolName: part.toolName,
              toolCallId: part.toolCallId,
              input: part.input,
            });
            parts.push(toolPart);
          }
          break;
        }
        default:
          break;
      }
    }
  }

  return parts;
}

function intentForTool(toolName: string): string | undefined {
  switch (toolName) {
    case 'add_transaction':
      return 'add_transaction';
    case 'query_finances':
      return 'query';
    case 'manage_account':
      return 'manage_account';
    case 'manage_category':
      return 'manage_category';
    case 'transfer_funds':
      return 'transfer_funds';
    case 'update_transaction':
      return 'update_transaction';
    case 'delete_transaction':
      return 'delete_transaction';
    default:
      return undefined;
  }
}

export class ChatService {
  async getMessages(userId: string): Promise<ChatUIMessage[]> {
    return chatHistoryService.getMessages(userId);
  }

  async clearMessages(userId: string) {
    return chatHistoryService.clearMessages(userId);
  }

  async stopTurn(userId: string, message: string, parts: unknown[]) {
    return chatHistoryService.stopTurnWithPartial(userId, message, parts);
  }

  async saveMessage(
    userId: string,
    role: 'user' | 'assistant' | 'system',
    content: string,
    toolCalls?: string,
  ) {
    await chatHistoryService.saveMessage(userId, role, content, toolCalls);
  }

  private async loadPromptContext(userId: string) {
    const [categories, userAccounts] = await Promise.all([
      categoryService.getUserCategories(userId),
      financialAccountService.getByUserId(userId),
    ]);
    const categoriesInfo = categories.map(c => `- ${c.name} (${c.label})`).join('\n');
    const accountsInfo =
      userAccounts.length > 0
        ? userAccounts
            .map(a => `- ${a.name} (${a.type})${a.isDefault ? ' [DEFAULT]' : ''}`)
            .join('\n')
        : '- Belum ada akun keuangan yang dibuat.';
    return { categoriesInfo, accountsInfo };
  }

  async processChat(
    message: string,
    userId: string,
    locale?: 'en' | 'id',
    timezone: string = 'Asia/Jakarta',
  ): Promise<ChatResult> {
    const tz = normalizeTimezone(timezone);
    logger.info({ event: 'chat_process_started', userId, timezone: tz }, 'processing chat message');
    const tools = buildChatTools(userId, tz);
    const [{ categoriesInfo, accountsInfo }, generation, priorMessages] = await Promise.all([
      this.loadPromptContext(userId),
      chatHistoryService.getGeneration(userId),
      chatHistoryService.getModelMessages(userId, tools),
    ]);

    const turn = await chatHistoryService.startTurn(userId, generation, message);
    const start = performance.now();
    const model = env.OPENAI_MODEL;

    const aiResponse = await generateText({
      model: getLanguageModel(),
      tools,
      stopWhen: stepCountIs(CHAT_MAX_STEPS),
      system: getSystemPrompt(categoriesInfo, accountsInfo, locale, tz),
      messages: [...priorMessages, { role: 'user', content: message }],
    });
    const durationMs = Math.round(performance.now() - start);

    const inputTokens = aiResponse.usage?.inputTokens ?? 0;
    const outputTokens = aiResponse.usage?.outputTokens ?? 0;
    const totalTokens = aiResponse.usage?.totalTokens ?? inputTokens + outputTokens;
    metrics.recordAiGeneration({ model, inputTokens, outputTokens, totalTokens, durationMs });

    let intent = 'out_of_scope';
    let transactions: SavedTransaction[] | undefined;
    let queryResult: unknown;
    let account: unknown;
    let accounts: unknown[] | undefined;
    let categoriesData: unknown;
    let transfer: SavedTransfer | undefined;
    let updatedTransaction: unknown;
    let deletedTransaction: unknown;
    const toolErrors: ChatToolError[] = [];

    const contentParts = aiResponse.steps.flatMap(step => step.content);
    for (const part of contentParts) {
      if (part.type === 'tool-error') {
        metrics.recordAiToolExecution(part.toolName, true);
        toolErrors.push({
          toolName: part.toolName,
          toolCallId: part.toolCallId,
          message: safeToolErrorMessage(part.error),
        });
        intent = intentForTool(part.toolName) ?? intent;
        continue;
      }
      if (part.type !== 'tool-result') continue;

      metrics.recordAiToolExecution(part.toolName, false);
      const mappedIntent = intentForTool(part.toolName);
      if (mappedIntent) intent = mappedIntent;

      if (part.toolName === 'add_transaction') {
        const data = part.output as { savedTransactions: SavedTransaction[] };
        transactions = data.savedTransactions;
      } else if (part.toolName === 'query_finances') {
        queryResult = part.output;
      } else if (part.toolName === 'manage_account') {
        const data = part.output as { account?: unknown; accounts?: unknown[] };
        account = data.account;
        accounts = data.accounts;
      } else if (part.toolName === 'manage_category') {
        categoriesData = part.output;
      } else if (part.toolName === 'transfer_funds') {
        const data = part.output as { transfer: SavedTransfer };
        transfer = data.transfer;
        transactions = data.transfer.transactions;
      } else if (part.toolName === 'update_transaction') {
        const data = part.output as { updatedTransaction?: unknown };
        updatedTransaction = data.updatedTransaction;
      } else if (part.toolName === 'delete_transaction') {
        const data = part.output as { deletedTransaction?: unknown };
        deletedTransaction = data.deletedTransaction;
      }
    }

    logger.info(
      {
        event: 'ai_chat_completed',
        userId,
        model,
        intent,
        durationMs,
        tokens: { input: inputTokens, output: outputTokens, total: totalTokens },
      },
      `AI chat processed: intent=${intent} tokens=${totalTokens} duration=${durationMs}ms`,
    );

    try {
      const assistantParts = buildAssistantPartsFromSteps(aiResponse.steps);
      await chatHistoryService.saveAssistantTurn(userId, generation, turn.turnId, {
        id: crypto.randomUUID(),
        parts: assistantParts,
      });
    } catch (err) {
      logger.error({ event: 'chat_save_failed', userId, err }, 'failed to persist chat message');
    }

    return {
      intent,
      reply: aiResponse.text,
      transactions,
      queryResult,
      account,
      accounts,
      categories: categoriesData,
      transfer,
      updatedTransaction,
      deletedTransaction,
      ...(toolErrors.length > 0 ? { toolErrors } : {}),
    };
  }

  async streamChat(
    message: string,
    userId: string,
    locale?: 'en' | 'id',
    timezone: string = 'Asia/Jakarta',
    abortSignal?: AbortSignal,
    retry: boolean = false,
  ): Promise<Response> {
    const tz = normalizeTimezone(timezone);
    logger.info(
      { event: 'chat_stream_started', userId, timezone: tz, retry },
      'streaming chat message',
    );
    const tools = buildChatTools(userId, tz);
    const [{ categoriesInfo, accountsInfo }, generation] = await Promise.all([
      this.loadPromptContext(userId),
      chatHistoryService.getGeneration(userId),
    ]);

    let priorMessages: ModelMessage[];
    let turn: { turnId: string; messageId: string; persisted: boolean };
    if (retry) {
      const retryTurn = await chatHistoryService.prepareRetryTurn(userId, generation, message);
      if (retryTurn) {
        turn = retryTurn;
        priorMessages = await chatHistoryService.getModelMessagesBeforeTurn(
          userId,
          turn.turnId,
          turn.messageId,
          tools,
        );
      } else {
        priorMessages = await chatHistoryService.getModelMessages(userId, tools);
        turn = await chatHistoryService.startTurn(userId, generation, message);
      }
    } else {
      priorMessages = await chatHistoryService.getModelMessages(userId, tools);
      turn = await chatHistoryService.startTurn(userId, generation, message);
    }
    const start = performance.now();
    const model = env.OPENAI_MODEL;

    const result = streamText({
      model: getLanguageModel(),
      tools,
      stopWhen: stepCountIs(CHAT_MAX_STEPS),
      system: getSystemPrompt(categoriesInfo, accountsInfo, locale, tz),
      messages: [...priorMessages, { role: 'user', content: message }],
      abortSignal,
      onError({ error }) {
        logger.error(
          { event: 'ai_stream_failed', userId, model, err: error },
          'AI chat stream interrupted',
        );
      },
      onAbort(event) {
        logger.info(
          { event: 'ai_stream_aborted', userId, model, completedSteps: event.steps.length },
          'AI chat stream aborted',
        );
      },
      onEnd(event) {
        const durationMs = Math.round(performance.now() - start);
        const inputTokens = event.usage?.inputTokens ?? 0;
        const outputTokens = event.usage?.outputTokens ?? 0;
        const totalTokens = event.usage?.totalTokens ?? inputTokens + outputTokens;
        metrics.recordAiGeneration({ model, inputTokens, outputTokens, totalTokens, durationMs });
        logger.info(
          {
            event: 'ai_stream_finished',
            userId,
            model,
            durationMs,
            tokens: event.usage,
          },
          `AI chat stream completed in ${durationMs}ms`,
        );
      },
    });

    const assistantMessageId = crypto.randomUUID();
    const uiStream = result.toUIMessageStream({
      generateMessageId: () => assistantMessageId,
      onError(error) {
        if (error instanceof BadRequestError) return error.message;
        logger.error(
          { event: 'ai_ui_stream_error', userId, model, err: error },
          'AI chat UI stream error',
        );
        return 'Something went wrong while generating a response.';
      },
    });
    let monitorController: ReadableStreamDefaultController<UIMessageChunk> | undefined;
    const monitorStream = new ReadableStream<UIMessageChunk>({
      start(controller) {
        monitorController = controller;
      },
      cancel() {
        monitorController = undefined;
      },
    });
    const closeMonitor = () => {
      try {
        monitorController?.close();
      } catch {
        // Monitor stream already closed.
      }
      monitorController = undefined;
    };

    let latestMessage: ChatUIMessage | undefined;
    let persistChain: Promise<void> = Promise.resolve();
    const persistLatest = (prune = false): Promise<void> => {
      const message = latestMessage;
      if (!message?.parts.some(part => part.type !== 'step-start')) {
        return persistChain;
      }

      const parts = message.parts;
      persistChain = persistChain
        .then(async () => {
          await chatHistoryService.saveAssistantTurn(
            userId,
            generation,
            turn.turnId,
            { id: assistantMessageId, parts },
            { prune },
          );
        })
        .catch(err => {
          logger.error(
            { event: 'chat_stream_save_failed', userId, err },
            'failed to persist streamed chat message',
          );
        });
      return persistChain;
    };

    const CHECKPOINT_INTERVAL_MS = 300;
    let lastCheckpointAt = 0;
    let checkpointTimer: ReturnType<typeof setTimeout> | undefined;
    const scheduleCheckpoint = () => {
      const now = Date.now();
      if (now - lastCheckpointAt >= CHECKPOINT_INTERVAL_MS) {
        lastCheckpointAt = now;
        if (checkpointTimer) {
          clearTimeout(checkpointTimer);
          checkpointTimer = undefined;
        }
        void persistLatest();
        return;
      }

      if (!checkpointTimer) {
        checkpointTimer = setTimeout(
          () => {
            checkpointTimer = undefined;
            lastCheckpointAt = Date.now();
            void persistLatest();
          },
          CHECKPOINT_INTERVAL_MS - (now - lastCheckpointAt),
        );
      }
    };
    const flushPersistence = async () => {
      if (checkpointTimer) {
        clearTimeout(checkpointTimer);
        checkpointTimer = undefined;
      }
      await persistLatest(true);
    };

    const monitorWaiters: Array<() => void> = [];
    const nextMonitorUpdate = () =>
      new Promise<void>(resolve => {
        monitorWaiters.push(resolve);
      });
    const resolveMonitorWaiters = () => {
      for (const resolve of monitorWaiters.splice(0)) resolve();
    };

    let monitorPromise: Promise<void>;
    const onAbort = () => {
      closeMonitor();
      void monitorPromise;
    };

    monitorPromise = (async () => {
      try {
        for await (const message of readUIMessageStream<ChatUIMessage>({ stream: monitorStream })) {
          latestMessage = message;
          resolveMonitorWaiters();
        }
      } catch (err) {
        logger.error(
          { event: 'chat_stream_monitor_failed', userId, err },
          'failed to monitor UI message stream',
        );
      } finally {
        resolveMonitorWaiters();
        abortSignal?.removeEventListener('abort', onAbort);
        await flushPersistence();
      }
    })();

    if (abortSignal?.aborted) {
      onAbort();
    } else {
      abortSignal?.addEventListener('abort', onAbort, { once: true });
    }

    const reader = uiStream.getReader();
    const clientStream = new ReadableStream<UIMessageChunk>({
      async pull(controller) {
        try {
          const { done, value } = await reader.read();
          if (done) {
            closeMonitor();
            await monitorPromise;
            controller.close();
            return;
          }
          const monitorUpdate = monitorController ? nextMonitorUpdate() : Promise.resolve();
          try {
            monitorController?.enqueue(value);
          } catch {
            monitorController = undefined;
          }
          controller.enqueue(value);
          void monitorUpdate.then(scheduleCheckpoint);
        } catch (error) {
          closeMonitor();
          await monitorPromise;
          controller.error(error);
        }
      },
      async cancel(reason) {
        closeMonitor();
        try {
          await reader.cancel(reason);
        } catch {
          // Source stream already closed or errored.
        }
        await monitorPromise;
      },
    });

    return createUIMessageStreamResponse({ stream: clientStream });
  }
}

export const chatService = new ChatService();
export * from './chat.types';
