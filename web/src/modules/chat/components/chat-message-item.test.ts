import { describe, expect, mock, test } from 'bun:test';
import type { UIMessage } from 'ai';
import React from 'react';
import { renderToString } from 'react-dom/server';
import '@/core/i18n';
import i18n from '@/core/i18n';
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
              type: 'expense',
              amount: 20000,
              currency: 'IDR',
              category: 'Makanan & Minuman',
              description: 'Coffee',
              accountName: 'Cash',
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
});
