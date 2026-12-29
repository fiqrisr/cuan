import { describe, expect, mock, test } from 'bun:test';
import type { UIMessage } from 'ai';
import React from 'react';
import { renderToString } from 'react-dom/server';
import '@/core/i18n';
import i18n from '@/core/i18n';
import { ChatInput } from './chat-input';
import { ChatMessageItem } from './chat-message-item';
import { ChatMessageList } from './chat-message-list';

// Mock MessageScroller to avoid duplicate React instance in packages/ui during SSR testing
mock.module('@cuan/ui', () => {
  const actual = require('@cuan/ui');
  return {
    ...actual,
    MessageScroller: ({ children }: { children: React.ReactNode }) =>
      React.createElement('div', { 'data-testid': 'message-scroller' }, children),
    MessageScrollerContent: ({
      children,
      className,
    }: {
      children: React.ReactNode;
      className?: string;
    }) => React.createElement('div', { className }, children),
  };
});

function textMessage(id: string, role: 'user' | 'assistant', text: string): UIMessage {
  return { id, role, parts: [{ type: 'text', text }] };
}

function toolMessage(): UIMessage {
  return {
    id: 'assistant-tool',
    role: 'assistant',
    parts: [
      { type: 'step-start' },
      {
        type: 'tool-add_transaction',
        toolCallId: 'call-1',
        state: 'output-available',
        input: {
          transactions: [
            {
              type: 'expense',
              amount: 20000,
              currency: 'IDR',
              category: 'food-beverage',
              description: 'Coffee',
              date: '2026-06-25T08:00:00.000Z',
            },
          ],
        },
        output: {
          savedTransactions: [
            {
              id: 'tx-1',
              accountId: 'acct-1',
              type: 'expense',
              amount: 20000,
              currency: 'IDR',
              category: 'Makanan & Minuman',
              description: 'Coffee',
              accountName: 'Cash',
              date: '2026-06-25T08:00:00.000Z',
              localDate: '2026-06-25',
            },
          ],
        },
      },
    ],
  };
}

function toolErrorMessage(): UIMessage {
  return {
    id: 'assistant-tool-error',
    role: 'assistant',
    parts: [
      {
        type: 'tool-add_transaction',
        toolCallId: 'call-error',
        state: 'output-error',
        input: undefined,
        errorText: "Category 'missing' not found.",
      },
    ],
  };
}

describe('ChatMessageItem', () => {
  test('renders thinking animation when active assistant has no parts and no error', async () => {
    await i18n.changeLanguage('en');
    const message: UIMessage = { id: 'ai-1', role: 'assistant', parts: [] };

    const html = renderToString(React.createElement(ChatMessageItem, { message, isActive: true }));

    expect(html).toContain('Thinking');
    expect(html).toContain('animate-pulse');
  });

  test('does NOT render thinking or an empty bubble when assistant is inactive with no parts', async () => {
    await i18n.changeLanguage('en');
    const message: UIMessage = { id: 'ai-1', role: 'assistant', parts: [] };

    const html = renderToString(React.createElement(ChatMessageItem, { message }));

    expect(html).not.toContain('Thinking');
    expect(html).toBe('');
  });

  test('does NOT render thinking when global error is present', async () => {
    await i18n.changeLanguage('en');
    const message: UIMessage = { id: 'ai-1', role: 'assistant', parts: [] };

    const html = renderToString(
      React.createElement(ChatMessageItem, { message, isActive: true, hasGlobalError: true }),
    );

    expect(html).not.toContain('Thinking');
    expect(html).toBe('');
  });

  test('renders reasoning before text and uses thought-process label when inactive', async () => {
    await i18n.changeLanguage('en');
    const message: UIMessage = {
      id: 'ai-1',
      role: 'assistant',
      parts: [
        { type: 'reasoning', id: 'r1', text: 'Thought process detail' },
        { type: 'text', text: 'Final answer' },
      ],
    };

    const html = renderToString(React.createElement(ChatMessageItem, { message }));

    expect(html.indexOf('Thought process')).toBeLessThan(html.indexOf('Final answer'));
    expect(html).toContain('Thought process detail');
  });

  test('renders a transaction card for a tool-only turn with no assistant text', async () => {
    await i18n.changeLanguage('en');

    const html = renderToString(React.createElement(ChatMessageItem, { message: toolMessage() }));

    expect(html).toContain('data-tool="add_transaction"');
    expect(html).toContain('data-state="output-available"');
    expect(html).toContain('Transaction recorded');
    expect(html).toContain('Coffee');
    expect(html).toContain('Makanan &amp; Minuman');
  });

  test('renders tool error details instead of a blank turn', async () => {
    await i18n.changeLanguage('en');

    const html = renderToString(
      React.createElement(ChatMessageItem, { message: toolErrorMessage() }),
    );

    expect(html).toContain('role="alert"');
    expect(html).toContain('data-state="output-error"');
    expect(html).toContain('Category &#x27;missing&#x27; not found.');
  });

  test('links saved transactions to account history filtered by date and search', async () => {
    await i18n.changeLanguage('en');

    const html = renderToString(React.createElement(ChatMessageItem, { message: toolMessage() }));

    expect(html).toContain(
      '/accounts/acct-1/transactions?from=2026-06-25T08%3A00%3A00.000Z&amp;to=2026-06-25T08%3A00%3A00.000Z&amp;datePreset=custom&amp;search=Coffee',
    );
    expect(html).toContain('View transactions');
  });

  test('links transfers to the source account history for the transfer date', async () => {
    await i18n.changeLanguage('en');
    const message: UIMessage = {
      id: 'assistant-transfer',
      role: 'assistant',
      parts: [
        {
          type: 'tool-transfer_funds',
          toolCallId: 'call-transfer',
          state: 'output-available',
          input: {
            sourceAccount: 'Cash',
            destinationAccount: 'Bank',
            amount: 50000,
            currency: 'IDR',
            date: '2026-06-25T08:00:00.000Z',
          },
          output: {
            transfer: {
              sourceAccount: { id: 'acct-cash', name: 'Cash', balance: 50000 },
              destinationAccount: { id: 'acct-bank', name: 'Bank', balance: 50000 },
              amount: 50000,
              currency: 'IDR',
              date: '2026-06-25T08:00:00.000Z',
              localDate: '2026-06-25',
            },
          },
        } as unknown as UIMessage['parts'][number],
      ],
    };

    const html = renderToString(React.createElement(ChatMessageItem, { message }));

    expect(html).toContain('Cash');
    expect(html).toContain('Bank');
    expect(html).toContain(
      '/accounts/acct-cash/transactions?from=2026-06-25T08%3A00%3A00.000Z&amp;to=2026-06-25T08%3A00%3A00.000Z&amp;datePreset=custom',
    );
  });

  test('formats query totals using the result currency instead of IDR', async () => {
    await i18n.changeLanguage('en');
    const message: UIMessage = {
      id: 'assistant-usd',
      role: 'assistant',
      parts: [
        {
          type: 'tool-query_finances',
          toolCallId: 'call-usd',
          state: 'output-available',
          input: { queryType: 'total_spent', filters: { currency: 'USD' } },
          output: { total: 123.45, currency: 'USD' },
        },
      ],
    };

    const html = renderToString(React.createElement(ChatMessageItem, { message }));

    expect(html).toContain('123.45');
    expect(html).not.toContain('Rp');
    expect(html).not.toContain('IDR');
  });

  test('renders a result card without a broken link when identifiers are missing', async () => {
    await i18n.changeLanguage('en');
    const message: UIMessage = {
      id: 'assistant-missing-id',
      role: 'assistant',
      parts: [
        {
          type: 'tool-add_transaction',
          toolCallId: 'call-missing',
          state: 'output-available',
          input: {},
          output: {
            savedTransactions: [
              {
                id: 'tx-1',
                type: 'expense',
                amount: 20000,
                currency: 'IDR',
                category: 'Makanan & Minuman',
                description: 'Coffee without account',
              },
            ],
          },
        },
      ],
    };

    const html = renderToString(React.createElement(ChatMessageItem, { message }));

    expect(html).toContain('Coffee without account');
    expect(html).toContain('/transactions?search=Coffee+without+account');
    expect(html).not.toContain('/accounts/');
  });
});

describe('ChatInput controls', () => {
  test('shows a stop button while streaming and a send button otherwise', async () => {
    await i18n.changeLanguage('en');
    const streaming = renderToString(
      React.createElement(ChatInput, {
        value: 'hello',
        onChange: () => {},
        onSubmit: () => {},
        isStreaming: true,
        onStop: () => {},
      }),
    );
    expect(streaming).toContain('aria-label="Stop"');
    expect(streaming).not.toContain('aria-label="Send message"');

    const idle = renderToString(
      React.createElement(ChatInput, {
        value: 'hello',
        onChange: () => {},
        onSubmit: () => {},
        isStreaming: false,
        onStop: () => {},
      }),
    );
    expect(idle).toContain('aria-label="Send message"');
    expect(idle).not.toContain('aria-label="Stop"');
  });
});

describe('ChatMessageList with error', () => {
  test('renders error banner and suppresses thinking animation on error', async () => {
    await i18n.changeLanguage('en');
    const messages: UIMessage[] = [
      textMessage('u-1', 'user', 'What did I spend?'),
      {
        id: 'a-1',
        role: 'assistant',
        parts: [{ type: 'text', text: '' }],
      },
    ];

    const html = renderToString(
      React.createElement(ChatMessageList, {
        messages,
        status: 'streaming',
        error: 'An error occurred.',
        onSuggestion: () => {},
      }),
    );

    expect(html).toContain('What did I spend?');
    expect(html).toContain('An error occurred.');
    expect(html).not.toContain('Thinking');
  });

  test('shows pending assistant thinking while last message is a user turn and status is streaming', async () => {
    await i18n.changeLanguage('en');
    const messages: UIMessage[] = [textMessage('u-1', 'user', 'What did I spend?')];

    const html = renderToString(
      React.createElement(ChatMessageList, {
        messages,
        status: 'streaming',
        error: null,
        onSuggestion: () => {},
      }),
    );

    expect(html).toContain('What did I spend?');
    expect(html).toContain('Thinking');
  });

  test('renders a retry action on the error banner when onRetry is provided', async () => {
    await i18n.changeLanguage('en');
    const html = renderToString(
      React.createElement(ChatMessageList, {
        messages: [],
        status: 'error',
        error: 'Network failed',
        onSuggestion: () => {},
        onRetry: () => {},
      }),
    );

    expect(html).toContain('Network failed');
    expect(html).toContain('Retry');
  });
});
