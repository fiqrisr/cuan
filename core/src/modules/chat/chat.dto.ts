import { t } from 'elysia';

export const CreateChatRequestDto = t.Object({
  message: t.String({ minLength: 1, maxLength: 2000 }),
  locale: t.Optional(t.Union([t.Literal('en'), t.Literal('id')])),
  timezone: t.Optional(t.String({ maxLength: 100 })),
  retry: t.Optional(t.Boolean()),
});

export type CreateChatRequest = typeof CreateChatRequestDto.static;

export const CreateChatResponseDto = t.Object({
  data: t.Object({
    intent: t.String(),
    reply: t.String(),
    transactions: t.Optional(t.Array(t.Any())),
    queryResult: t.Optional(t.Any()),
    account: t.Optional(t.Any()),
    accounts: t.Optional(t.Array(t.Any())),
    categories: t.Optional(t.Any()),
    transfer: t.Optional(t.Any()),
    updatedTransaction: t.Optional(t.Any()),
    deletedTransaction: t.Optional(t.Any()),
    toolErrors: t.Optional(
      t.Array(
        t.Object({
          toolName: t.String(),
          toolCallId: t.String(),
          message: t.String(),
        }),
      ),
    ),
  }),
});

export type CreateChatResponse = typeof CreateChatResponseDto.static;

export const StopChatTurnRequestDto = t.Object({
  message: t.String({ minLength: 1, maxLength: 2000 }),
  parts: t.Array(t.Any(), { maxItems: 200 }),
});

export type StopChatTurnRequest = typeof StopChatTurnRequestDto.static;

export const StopChatTurnResponseDto = t.Object({
  success: t.Boolean(),
  persisted: t.Boolean(),
});

export type StopChatTurnResponse = typeof StopChatTurnResponseDto.static;

export const ChatMessageDto = t.Object({
  id: t.String(),
  role: t.Union([t.Literal('user'), t.Literal('assistant'), t.Literal('system')]),
  parts: t.Array(t.Any()),
});

export const GetChatMessagesResponseDto = t.Object({
  data: t.Array(ChatMessageDto),
});

export type GetChatMessagesResponse = typeof GetChatMessagesResponseDto.static;

export const ClearChatMessagesResponseDto = t.Object({
  success: t.Boolean(),
  message: t.String(),
});

export type ClearChatMessagesResponse = typeof ClearChatMessagesResponseDto.static;
