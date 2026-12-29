import { beforeEach, describe, expect, mock, test } from 'bun:test';
import { Chat } from '@ai-sdk/react';
import type { UIMessage } from 'ai';
import { API_BASE_URL } from '../../../core/http';
import {
  buildChatRequestBody,
  createChatTransport,
  deleteChatMessages,
  extractCurrentAssistantParts,
  loadChatMessages,
  prepareChatStreamRequest,
  saveStoppedTurn,
} from './use-chat-stream';

function userMessage(id: string, text: string): UIMessage {
  return { id, role: 'user', parts: [{ type: 'text', text }] };
}

function assistantMessage(id: string, text: string): UIMessage {
  return { id, role: 'assistant', parts: [{ type: 'text', text }] };
}

describe('chat request helpers', () => {
  test('extracts the latest user text and resolves locale/timezone', () => {
    const messages = [
      userMessage('u-1', 'older message'),
      assistantMessage('a-1', 'older reply'),
      userMessage('u-2', 'newest message'),
      assistantMessage('a-2', 'ignored assistant text'),
    ];

    const body = buildChatRequestBody(messages, 'en-US', 'Asia/Jakarta');

    expect(body).toEqual({
      message: 'newest message',
      locale: 'en',
      timezone: 'Asia/Jakarta',
    });
  });

  test('marks retry requests with the retry flag', () => {
    const prepared = prepareChatStreamRequest([userMessage('u-1', 'hello')], true);

    expect(prepared.body.retry).toBe(true);
  });

  test('builds transport request headers with request id and timezone', () => {
    const prepared = prepareChatStreamRequest([userMessage('u-1', 'hello')]);

    expect(prepared.body.message).toBe('hello');
    expect(prepared.headers['x-request-id']).toBeDefined();
    expect(prepared.headers['x-timezone']).toBeDefined();
    expect(prepared.headers['Content-Type']).toBe('application/json');
  });

  test('throws when messages have no user text', () => {
    expect(() => buildChatRequestBody([assistantMessage('a-1', 'hi')], 'en', 'UTC')).toThrow(
      'No user message text',
    );
  });

  test('extracts assistant parts only after the latest user message', () => {
    const older = assistantMessage('a-old', 'old partial');
    const current: UIMessage = {
      id: 'a-new',
      role: 'assistant',
      parts: [{ type: 'text', text: 'current partial' }],
    };
    expect(
      extractCurrentAssistantParts([
        userMessage('u-1', 'old'),
        older,
        userMessage('u-2', 'new'),
        current,
      ]),
    ).toEqual([{ type: 'text', text: 'current partial' }]);
    expect(extractCurrentAssistantParts([userMessage('u-1', 'old'), older])).toEqual(older.parts);
    expect(extractCurrentAssistantParts([userMessage('u-1', 'old')])).toEqual([]);
  });
});

describe('chat history helpers', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    globalThis.fetch = originalFetch;
  });

  test('loads saved UIMessage history from GET /api/chat/messages', async () => {
    const saved = [userMessage('u-1', 'Hello'), assistantMessage('a-1', 'Hi!')];
    const mocked = mock((url: string | URL | Request, init?: RequestInit) => {
      expect(String(url)).toBe(`${API_BASE_URL}/api/chat/messages`);
      expect(init?.credentials).toBe('include');
      return Promise.resolve(
        new Response(JSON.stringify({ data: [...saved, { malformed: true }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
    });
    globalThis.fetch = mocked as unknown as typeof fetch;

    const messages = await loadChatMessages();

    expect(messages).toEqual(saved);
  });

  test('throws when loading history fails', async () => {
    globalThis.fetch = mock(() =>
      Promise.resolve(new Response('nope', { status: 500 })),
    ) as unknown as typeof fetch;

    await expect(loadChatMessages()).rejects.toThrow('Failed to load chat history (500)');
  });

  test('sends stopped turn parts to POST /api/chat/stop', async () => {
    let capturedUrl = '';
    let capturedBody: unknown;
    globalThis.fetch = mock((url: string | URL | Request, init?: RequestInit) => {
      capturedUrl = String(url);
      capturedBody = JSON.parse(String(init?.body));
      expect(init?.method).toBe('POST');
      expect(init?.credentials).toBe('include');
      return Promise.resolve(
        new Response(JSON.stringify({ success: true, persisted: true }), { status: 200 }),
      );
    }) as unknown as typeof fetch;

    await saveStoppedTurn('Stop me', [{ type: 'text', text: 'Partial' }]);

    expect(capturedUrl).toBe(`${API_BASE_URL}/api/chat/stop`);
    expect(capturedBody).toEqual({
      message: 'Stop me',
      parts: [{ type: 'text', text: 'Partial' }],
    });
  });

  test('deletes chat history with DELETE /api/chat/messages', async () => {
    let capturedUrl = '';
    let capturedMethod = '';
    globalThis.fetch = mock((url: string | URL | Request, init?: RequestInit) => {
      capturedUrl = String(url);
      capturedMethod = init?.method ?? '';
      return Promise.resolve(new Response(JSON.stringify({ success: true }), { status: 200 }));
    }) as unknown as typeof fetch;

    await deleteChatMessages();

    expect(capturedUrl).toBe(`${API_BASE_URL}/api/chat/messages`);
    expect(capturedMethod).toBe('DELETE');
  });
});

describe('chat transport lifecycle', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    globalThis.fetch = originalFetch;
  });

  test('passes the abort signal to fetch and preserves partial messages on stop', async () => {
    const encoder = new TextEncoder();
    const fetchStarted = Promise.withResolvers<AbortSignal | undefined>();
    let streamController: ReadableStreamDefaultController<Uint8Array> | undefined;

    globalThis.fetch = mock((_url: string | URL | Request, init?: RequestInit) => {
      fetchStarted.resolve(init?.signal ?? undefined);
      expect(init?.credentials).toBe('include');
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          streamController = controller;
          controller.enqueue(
            encoder.encode(
              [
                'data: {"type":"start","messageId":"assistant-1"}',
                'data: {"type":"start-step"}',
                'data: {"type":"text-start","id":"text-1"}',
                'data: {"type":"text-delta","id":"text-1","delta":"Partial"}',
                '',
              ].join('\n\n'),
            ),
          );
        },
      });
      return Promise.resolve(
        new Response(stream, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        }),
      );
    }) as unknown as typeof fetch;

    const chat = new Chat<UIMessage>({ transport: createChatTransport() });
    const sendPromise = chat.sendMessage({ text: 'hello' });
    const capturedSignal = await fetchStarted.promise;

    let assistantText = '';
    for (let attempt = 0; attempt < 50 && !assistantText; attempt++) {
      await Promise.resolve();
      const assistant = chat.messages.find(message => message.role === 'assistant');
      assistantText =
        assistant?.parts
          .filter(part => part.type === 'text')
          .map(part => part.text)
          .join('') ?? '';
    }
    expect(assistantText).toContain('Partial');

    expect(capturedSignal).toBeDefined();
    await chat.stop();

    expect(capturedSignal?.aborted).toBe(true);
    expect(chat.messages.find(message => message.role === 'user')?.parts).toEqual([
      { type: 'text', text: 'hello' },
    ]);

    try {
      streamController?.enqueue(
        encoder.encode('data: {"type":"text-delta","id":"text-1","delta":"Late"}\n\n'),
      );
    } catch {
      // The stream may already be cancelled by the abort.
    }
    await sendPromise.catch(() => {});

    const assistantAfterAbort = chat.messages.find(message => message.role === 'assistant');
    const textAfterAbort =
      assistantAfterAbort?.parts
        .filter(part => part.type === 'text')
        .map(part => part.text)
        .join('') ?? '';
    expect(textAfterAbort).toContain('Partial');
    expect(textAfterAbort).not.toContain('Late');
  });

  test('stops the active stream before clearing and keeps messages empty', async () => {
    const encoder = new TextEncoder();
    const fetchStarted = Promise.withResolvers<AbortSignal | undefined>();

    globalThis.fetch = mock((url: string | URL | Request, init?: RequestInit) => {
      if (String(url).endsWith('/api/chat/messages')) {
        expect(init?.method).toBe('DELETE');
        return Promise.resolve(new Response(JSON.stringify({ success: true }), { status: 200 }));
      }
      fetchStarted.resolve(init?.signal ?? undefined);
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode('data: {"type":"start","messageId":"a-1"}\n\n'));
        },
      });
      return Promise.resolve(
        new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } }),
      );
    }) as unknown as typeof fetch;

    const chat = new Chat<UIMessage>({ transport: createChatTransport() });
    const sendPromise = chat.sendMessage({ text: 'hello' });
    const signal = await fetchStarted.promise;

    await chat.stop();
    await deleteChatMessages();
    chat.messages = [];

    expect(signal?.aborted).toBe(true);
    expect(chat.messages).toEqual([]);
    await sendPromise.catch(() => {});
  });

  test('regenerate sends the retry flag and replaces a partial assistant reply', async () => {
    const encoder = new TextEncoder();
    const bodies: unknown[] = [];

    globalThis.fetch = mock((_url: string | URL | Request, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(
            encoder.encode(
              [
                'data: {"type":"start","messageId":"assistant-2"}',
                'data: {"type":"start-step"}',
                'data: {"type":"text-start","id":"text-1"}',
                'data: {"type":"text-delta","id":"text-1","delta":"Full retry reply"}',
                'data: {"type":"text-end","id":"text-1"}',
                '',
              ].join('\n\n'),
            ),
          );
          controller.close();
        },
      });
      return Promise.resolve(
        new Response(stream, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        }),
      );
    }) as unknown as typeof fetch;

    const chat = new Chat<UIMessage>({ transport: createChatTransport() });
    chat.messages = [userMessage('u-1', 'hello'), assistantMessage('a-1', 'Partial reply')];
    await chat.regenerate();

    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toMatchObject({ message: 'hello', retry: true });
    const assistant = chat.messages.find(message => message.role === 'assistant');
    const text =
      assistant?.parts
        .filter(part => part.type === 'text')
        .map(part => part.text)
        .join('') ?? '';
    expect(text).toContain('Full retry reply');
    expect(text).not.toContain('Partial reply');
  });
});
