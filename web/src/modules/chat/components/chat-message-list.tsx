import { MessageScroller, MessageScrollerContent } from '@cuan/ui';
import type { ChatStatus } from 'ai';
import type { ChatUIMessage } from '../types';
import { ChatEmptyState } from './chat-empty-state';
import { ChatErrorBanner } from './chat-error-banner';
import { ChatMessageItem } from './chat-message-item';

type ChatMessageListProps = {
  messages: ChatUIMessage[];
  status?: ChatStatus;
  error: string | null;
  onSuggestion: (text: string) => void;
  onRetry?: () => void;
};

const PENDING_ASSISTANT: ChatUIMessage = {
  id: 'pending-assistant',
  role: 'assistant',
  parts: [],
};

export function ChatMessageList({
  messages,
  status = 'ready',
  error,
  onSuggestion,
  onRetry,
}: ChatMessageListProps) {
  const isBusy = status === 'submitted' || status === 'streaming';
  const lastMessage = messages[messages.length - 1];
  const showPendingAssistant = isBusy && lastMessage?.role === 'user' && !error;

  return (
    <MessageScroller>
      <MessageScrollerContent className="max-w-6xl mx-auto">
        {messages.length === 0 ? (
          <ChatEmptyState onSuggestion={onSuggestion} />
        ) : (
          messages.map((message, index) => (
            <ChatMessageItem
              key={message.id}
              message={message}
              isActive={isBusy && index === messages.length - 1}
              hasGlobalError={Boolean(error)}
            />
          ))
        )}
        {showPendingAssistant && (
          <ChatMessageItem
            key="pending-assistant"
            message={PENDING_ASSISTANT}
            isActive
            hasGlobalError={false}
          />
        )}
        {error && (
          <ChatErrorBanner
            error={error}
            onRetry={onRetry}
            retrying={status === 'submitted' || status === 'streaming'}
          />
        )}
      </MessageScrollerContent>
    </MessageScroller>
  );
}
