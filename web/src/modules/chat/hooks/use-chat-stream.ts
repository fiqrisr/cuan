import { useChat } from '@ai-sdk/react';
import { type ChatStatus, DefaultChatTransport, type UIMessage } from 'ai';
import type { Dispatch, FormEvent, SetStateAction } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { isRecord } from '@/core/guards';
import { API_BASE_URL, handleUnauthorized } from '@/core/http';
import i18n from '@/core/i18n';
import { generateRequestId, HEADER_REQUEST_ID, telemetry } from '@/core/telemetry';

export type ChatRequestBody = {
  message: string;
  locale: 'en' | 'id';
  timezone: string;
  retry?: boolean;
};

export type UseChatStreamReturn = {
  messages: UIMessage[];
  input: string;
  setInput: Dispatch<SetStateAction<string>>;
  isLoading: boolean;
  isInitializing: boolean;
  status: ChatStatus;
  error: string | null;
  handleSubmit: (e: FormEvent) => Promise<void>;
  stop: () => Promise<void>;
  retry: () => Promise<void>;
  clearChat: () => Promise<void>;
};

const CHAT_MESSAGES_URL = `${API_BASE_URL}/api/chat/messages`;
const CHAT_STOP_URL = `${API_BASE_URL}/api/chat/stop`;
const CHAT_STREAM_URL = `${API_BASE_URL}/api/chat/stream`;

export function resolveLocale(locale?: string): 'en' | 'id' {
  return locale?.toLowerCase().startsWith('en') ? 'en' : 'id';
}

export function resolveTimezone(timezone?: string): string {
  if (timezone) {
    try {
      Intl.DateTimeFormat(undefined, { timeZone: timezone });
      return timezone;
    } catch {
      // Fall through to the browser timezone.
    }
  }
  if (typeof Intl !== 'undefined') {
    const resolved = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (resolved) return resolved;
  }
  return 'Asia/Jakarta';
}

export function extractCurrentAssistantParts(messages: UIMessage[]): UIMessage['parts'] {
  let lastUserIndex = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'user') {
      lastUserIndex = i;
      break;
    }
  }
  if (lastUserIndex === -1) return [];
  for (let i = messages.length - 1; i > lastUserIndex; i--) {
    if (messages[i].role === 'assistant') return messages[i].parts;
  }
  return [];
}

export function extractLatestUserText(messages: UIMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (message.role !== 'user') continue;
    const text = message.parts
      .filter(part => part.type === 'text')
      .map(part => part.text)
      .join('')
      .trim();
    if (text.length > 0) return text;
  }
  return '';
}

export function buildChatRequestBody(
  messages: UIMessage[],
  locale: string,
  timezone: string,
): ChatRequestBody {
  const message = extractLatestUserText(messages);
  if (!message) {
    throw new Error('No user message text to send');
  }
  return { message, locale: resolveLocale(locale), timezone: resolveTimezone(timezone) };
}

export function prepareChatStreamRequest(messages: UIMessage[], retry: boolean = false) {
  const timezone = resolveTimezone();
  const requestId = generateRequestId();
  const body = buildChatRequestBody(messages, i18n.language, timezone);
  return {
    body: retry ? { ...body, retry: true } : body,
    headers: {
      'Content-Type': 'application/json',
      [HEADER_REQUEST_ID]: requestId,
      'x-timezone': timezone,
    },
  };
}

function isUIMessage(value: unknown): value is UIMessage {
  if (typeof value !== 'object' || value === null) return false;
  if (!('id' in value) || typeof value.id !== 'string') return false;
  if (!('role' in value) || typeof value.role !== 'string') return false;
  if (!['user', 'assistant', 'system'].includes(value.role)) return false;
  return 'parts' in value && Array.isArray(value.parts);
}

export async function loadChatMessages(): Promise<UIMessage[]> {
  const res = await fetch(CHAT_MESSAGES_URL, { credentials: 'include' });
  handleUnauthorized(res);
  if (!res.ok) {
    throw new Error(`Failed to load chat history (${res.status})`);
  }
  const json: unknown = await res.json();
  if (!isRecord(json) || !('data' in json) || !Array.isArray(json.data)) return [];
  return json.data.filter(isUIMessage);
}

export async function deleteChatMessages(): Promise<void> {
  const res = await fetch(CHAT_MESSAGES_URL, {
    method: 'DELETE',
    credentials: 'include',
  });
  handleUnauthorized(res);
  if (!res.ok) {
    throw new Error(`Failed to clear chat (${res.status})`);
  }
}

export async function saveStoppedTurn(message: string, parts: UIMessage['parts']): Promise<void> {
  const res = await fetch(CHAT_STOP_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ message, parts }),
  });
  handleUnauthorized(res);
  if (!res.ok) {
    throw new Error(`Failed to save stopped chat turn (${res.status})`);
  }
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : i18n.t('common.error');
}

async function telemetryFetchImpl(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const headers = new Headers(init?.headers);
  const requestId = headers.get(HEADER_REQUEST_ID) ?? generateRequestId();
  headers.set(HEADER_REQUEST_ID, requestId);
  const timezone = resolveTimezone(headers.get('x-timezone') ?? undefined);
  headers.set('x-timezone', timezone);

  const startTime = performance.now();
  telemetry.addBreadcrumb({
    category: 'chat',
    message: 'chat_stream_started',
    data: { requestId },
    level: 'info',
  });
  telemetry.recordEvent('chat_stream_started', { requestId }, 'info', requestId);

  try {
    const res = await fetch(input, { ...init, headers });
    handleUnauthorized(res);
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`Chat request failed (${res.status})${body ? `: ${body}` : ''}`);
    }
    const duration = Math.round(performance.now() - startTime);
    telemetry.recordMetric('chat_stream_duration', duration, 'ms');
    telemetry.recordEvent('chat_stream_completed', { duration, requestId }, 'info', requestId);
    return res;
  } catch (err) {
    const duration = Math.round(performance.now() - startTime);
    if (init?.signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
      telemetry.recordEvent('chat_stream_aborted', { duration, requestId }, 'info', requestId);
    } else {
      telemetry.captureException(err, {
        requestId,
        metadata: { context: 'chat_stream', duration },
      });
      telemetry.recordEvent(
        'chat_stream_failed',
        { duration, error: String(err), requestId },
        'error',
        requestId,
      );
    }
    throw err;
  }
}

const telemetryFetch: typeof fetch = Object.assign(telemetryFetchImpl, {
  preconnect: globalThis.fetch.preconnect,
});

export function createChatTransport(): DefaultChatTransport<UIMessage> {
  return new DefaultChatTransport<UIMessage>({
    api: CHAT_STREAM_URL,
    credentials: 'include',
    fetch: telemetryFetch,
    prepareSendMessagesRequest: ({ messages, trigger }) =>
      prepareChatStreamRequest(messages, trigger === 'regenerate-message'),
  });
}

export function useChatStream(): UseChatStreamReturn {
  const [transport] = useState(createChatTransport);
  const [input, setInput] = useState('');
  const [isInitializing, setIsInitializing] = useState(true);
  const [localError, setLocalError] = useState<string | null>(null);
  const hasSubmittedRef = useRef(false);

  const { messages, status, error, setMessages, sendMessage, stop, regenerate, clearError } =
    useChat({
      transport,
      onError(err) {
        telemetry.captureException(err, { metadata: { context: 'chat_stream' } });
      },
    });

  const messagesRef = useRef(messages);
  messagesRef.current = messages;

  const stopRef = useRef(stop);
  stopRef.current = stop;
  useEffect(
    () => () => {
      void stopRef.current();
    },
    [],
  );

  useEffect(() => {
    let cancelled = false;
    loadChatMessages()
      .then(saved => {
        if (!cancelled && !hasSubmittedRef.current) {
          setMessages(saved);
        }
      })
      .catch(err => {
        if (!cancelled && !hasSubmittedRef.current) {
          setLocalError(getErrorMessage(err));
        }
      })
      .finally(() => {
        if (!cancelled) setIsInitializing(false);
      });
    return () => {
      cancelled = true;
    };
  }, [setMessages]);

  const isLoading = isInitializing || status === 'submitted' || status === 'streaming';
  const displayError = error?.message ?? localError;

  const persistStoppedTurn = useCallback(async (snapshot: UIMessage[]) => {
    const message = extractLatestUserText(snapshot);
    if (!message) return;
    try {
      await saveStoppedTurn(message, extractCurrentAssistantParts(snapshot));
    } catch (err) {
      telemetry.captureException(err, { metadata: { context: 'chat_stop' } });
    }
  }, []);

  const handleSubmit = useCallback(
    async (e: FormEvent) => {
      e.preventDefault();
      const text = input.trim();
      if (!text || isInitializing) return;

      hasSubmittedRef.current = true;
      if (status === 'submitted' || status === 'streaming') {
        const stoppedMessages = messagesRef.current;
        await stop();
        await persistStoppedTurn(stoppedMessages);
      }
      setInput('');
      setLocalError(null);
      clearError();
      try {
        await sendMessage({ text });
      } catch (err) {
        setLocalError(getErrorMessage(err));
      }
    },
    [clearError, input, isInitializing, persistStoppedTurn, sendMessage, status, stop],
  );

  const clearChat = useCallback(async () => {
    hasSubmittedRef.current = true;
    await stop();
    try {
      await deleteChatMessages();
      setMessages([]);
      clearError();
      setLocalError(null);
    } catch (err) {
      setLocalError(getErrorMessage(err));
    }
  }, [clearError, setMessages, stop]);

  const handleStop = useCallback(async () => {
    const stoppedMessages = messagesRef.current;
    try {
      await stop();
      await persistStoppedTurn(stoppedMessages);
      telemetry.recordEvent('chat_stream_stopped', { requestId: 'client' }, 'info');
    } catch (err) {
      setLocalError(getErrorMessage(err));
    }
  }, [persistStoppedTurn, stop]);

  const retry = useCallback(async () => {
    if (status === 'submitted' || status === 'streaming') return;
    hasSubmittedRef.current = true;
    setLocalError(null);
    clearError();
    try {
      await regenerate();
    } catch (err) {
      setLocalError(getErrorMessage(err));
    }
  }, [clearError, regenerate, status]);

  return {
    messages,
    input,
    setInput,
    isLoading,
    isInitializing,
    status,
    error: displayError,
    handleSubmit,
    stop: handleStop,
    retry,
    clearChat,
  };
}
