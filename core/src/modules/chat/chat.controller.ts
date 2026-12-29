import { Elysia } from 'elysia';
import { authGuard } from '@/modules/auth/auth-guard';
import {
  ClearChatMessagesResponseDto,
  CreateChatRequestDto,
  CreateChatResponseDto,
  GetChatMessagesResponseDto,
  StopChatTurnRequestDto,
  StopChatTurnResponseDto,
} from './chat.dto';
import { chatService } from './chat.service';

export const chatController = new Elysia({ prefix: '/api/chat' })
  .use(authGuard)
  .get(
    '/messages',
    async ({ user }) => {
      const messages = await chatService.getMessages(user.id);
      return { data: messages };
    },
    {
      auth: true,
      response: {
        200: GetChatMessagesResponseDto,
      },
    },
  )
  .delete(
    '/messages',
    async ({ user }) => {
      return await chatService.clearMessages(user.id);
    },
    {
      auth: true,
      response: {
        200: ClearChatMessagesResponseDto,
      },
    },
  )
  .post(
    '/',
    async ({ body, headers, user, set }) => {
      const timezone = body.timezone || headers['x-timezone'];
      const result = await chatService.processChat(body.message, user.id, body.locale, timezone);
      set.status = result.transactions?.length ? 201 : 200;
      return { data: result };
    },
    {
      auth: true,
      body: CreateChatRequestDto,
      response: {
        200: CreateChatResponseDto,
        201: CreateChatResponseDto,
      },
    },
  )
  .post(
    '/stop',
    async ({ body, user }) => {
      return await chatService.stopTurn(user.id, body.message, body.parts);
    },
    {
      auth: true,
      body: StopChatTurnRequestDto,
      response: {
        200: StopChatTurnResponseDto,
      },
    },
  )
  .post(
    '/stream',
    async ({ body, headers, user, request }) => {
      const timezone = body.timezone || headers['x-timezone'];
      return chatService.streamChat(
        body.message,
        user.id,
        body.locale,
        timezone,
        request.signal,
        body.retry ?? false,
      );
    },
    {
      auth: true,
      body: CreateChatRequestDto,
    },
  );
