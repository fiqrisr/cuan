import { Markdown, Message, MessageAvatar, MessageBubble, MessageContent } from '@cuan/ui';
import { Bot, ChevronDown, Sparkles } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { type ChatPart, type ChatUIMessage, isChatToolPart } from '../types';
import { ChatToolCard } from './chat-tool-card';

type ChatMessageItemProps = {
  message: ChatUIMessage;
  isActive?: boolean;
  hasGlobalError?: boolean;
};

export function ChatLoadingIndicator() {
  const { t } = useTranslation();

  // Clean thinking text without trailing ellipsis to prevent double ellipsis with animated dots
  const thinkingLabel = t('chat.thinking').replace(/[.…]+$/, '');

  return (
    <div
      role="status"
      aria-live="polite"
      className="flex items-center gap-2 text-xs text-muted-foreground select-none py-1.5"
    >
      <Sparkles size={13} className="text-primary animate-pulse shrink-0" aria-hidden="true" />
      <span className="font-medium text-foreground/80">{thinkingLabel}</span>
      <div className="flex items-center gap-1" aria-hidden="true">
        <span className="h-1 w-1 rounded-full bg-primary/60 animate-bounce [animation-delay:0ms]" />
        <span className="h-1 w-1 rounded-full bg-primary/60 animate-bounce [animation-delay:150ms]" />
        <span className="h-1 w-1 rounded-full bg-primary/60 animate-bounce [animation-delay:300ms]" />
      </div>
    </div>
  );
}

function hasVisibleContent(parts: ChatPart[]): boolean {
  return parts.some(part => {
    if (part.type === 'text') return part.text.trim().length > 0;
    if (part.type === 'reasoning') return part.text.trim().length > 0;
    return isChatToolPart(part);
  });
}

function renderTextOrTool(part: ChatPart) {
  if (part.type === 'text') {
    if (!part.text.trim()) return null;
    return (
      <MessageBubble key={`text-${part.text.slice(0, 64)}`} variant="received">
        <Markdown>{part.text}</Markdown>
      </MessageBubble>
    );
  }

  if (isChatToolPart(part)) {
    return <ChatToolCard key={`tool-${part.toolCallId}`} part={part} />;
  }

  return null;
}

function ReasoningBlock({
  part,
  isActive,
  hasText,
  hasTool,
}: {
  part: Extract<ChatPart, { type: 'reasoning' }>;
  isActive: boolean;
  hasText: boolean;
  hasTool: boolean;
}) {
  const { t } = useTranslation();
  if (!part.text.trim()) return null;
  const isThinking = isActive && !hasText && !hasTool;
  return (
    <details
      key={`reasoning-${part.id ?? part.text.slice(0, 64)}`}
      className="group mb-2 max-w-md"
      open={isThinking}
    >
      <summary className="flex items-center gap-1.5 list-none cursor-pointer text-xs text-muted-foreground hover:text-foreground transition-colors select-none py-0.5">
        <ChevronDown
          size={13}
          className="transition-transform group-open:rotate-180 shrink-0"
          aria-hidden="true"
        />
        <span>{isThinking ? t('chat.thinking') : t('chat.thoughtProcess')}</span>
      </summary>
      <div className="mt-1.5 p-3 rounded-xl bg-muted/30 text-muted-foreground text-xs leading-relaxed whitespace-pre-wrap border border-border/20 font-mono text-[11px]">
        {part.text}
      </div>
    </details>
  );
}

export function ChatMessageItem({
  message,
  isActive = false,
  hasGlobalError,
}: ChatMessageItemProps) {
  const side = message.role === 'user' ? 'right' : 'left';
  const isAssistant = message.role === 'assistant';
  const visible = hasVisibleContent(message.parts);

  if (message.role === 'user') {
    const text = message.parts
      .filter(part => part.type === 'text')
      .map(part => part.text)
      .join('');
    return (
      <Message side={side}>
        <MessageContent side={side}>
          <MessageBubble variant="sent">
            <Markdown>{text}</Markdown>
          </MessageBubble>
        </MessageContent>
      </Message>
    );
  }

  if (!isAssistant) {
    return null;
  }

  const isThinking = isActive && !visible && !hasGlobalError;
  if (!visible && !isThinking) {
    return null;
  }

  const hasText = message.parts.some(part => part.type === 'text' && part.text.trim().length > 0);
  const hasTool = message.parts.some(isChatToolPart);

  return (
    <Message side="left">
      <MessageAvatar className="mt-0.5">
        <Bot size={14} />
      </MessageAvatar>
      <MessageContent side="left">
        {isThinking ? (
          <ChatLoadingIndicator />
        ) : (
          message.parts.map(part => {
            if (part.type === 'reasoning') {
              return (
                <ReasoningBlock
                  key={`reasoning-${part.id ?? part.text.slice(0, 64)}`}
                  part={part}
                  isActive={isActive}
                  hasText={hasText}
                  hasTool={hasTool}
                />
              );
            }
            return renderTextOrTool(part);
          })
        )}
      </MessageContent>
    </Message>
  );
}
