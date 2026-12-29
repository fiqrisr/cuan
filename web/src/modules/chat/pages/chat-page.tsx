import { ChatHeader } from '../components/chat-header';
import { ChatInput } from '../components/chat-input';
import { ChatMessageList } from '../components/chat-message-list';
import { useChatStream } from '../hooks/use-chat-stream';

export function ChatPage() {
  const {
    messages,
    input,
    setInput,
    isLoading,
    isInitializing,
    status,
    error,
    handleSubmit,
    stop,
    retry,
    clearChat,
  } = useChatStream();

  const isStreaming = status === 'submitted' || status === 'streaming';

  return (
    <div className="flex flex-col h-full bg-workspace">
      <ChatHeader isLoading={isLoading} onClear={clearChat} hasMessages={messages.length > 0} />
      <ChatMessageList
        messages={messages}
        status={status}
        error={error}
        onSuggestion={setInput}
        onRetry={retry}
      />
      <ChatInput
        value={input}
        onChange={setInput}
        onSubmit={handleSubmit}
        disabled={isInitializing}
        isStreaming={isStreaming}
        onStop={stop}
      />
    </div>
  );
}
