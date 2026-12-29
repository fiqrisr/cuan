import { Button } from '@cuan/ui';
import { ArrowUp, Square } from 'lucide-react';
import type React from 'react';
import { useTranslation } from 'react-i18next';

type ChatInputProps = {
  value: string;
  onChange: (v: string) => void;
  onSubmit: (e: React.FormEvent) => void;
  disabled?: boolean;
  isStreaming?: boolean;
  onStop?: () => void;
};

export function ChatInput({
  value,
  onChange,
  onSubmit,
  disabled = false,
  isStreaming = false,
  onStop,
}: ChatInputProps) {
  const { t } = useTranslation();
  return (
    <div className="shrink-0 px-5 pt-4 pb-26 lg:pb-4 bg-workspace/90 backdrop-blur-xl border-t border-border">
      <form onSubmit={onSubmit} className="max-w-6xl mx-auto w-full">
        <div className="rounded-2xl p-1.5 flex items-center border border-border bg-card shadow-sm w-full transition-all focus-within:border-primary focus-within:ring-1 focus-within:ring-primary/20">
          <input
            value={value}
            onChange={e => onChange(e.target.value)}
            placeholder={t('chat.inputPlaceholder')}
            className="flex-1 bg-transparent border-none focus:outline-none focus:ring-0 text-sm text-foreground placeholder:text-muted-foreground/60 px-4 py-2.5"
            disabled={disabled}
            aria-label="Chat message"
          />
          {isStreaming && onStop ? (
            <Button
              type="button"
              size="icon"
              variant="secondary"
              className="rounded-xl shrink-0 h-9 w-9 p-0 min-w-0"
              disabled={disabled}
              onClick={onStop}
              aria-label={t('chat.stop')}
            >
              <Square size={13} fill="currentColor" />
            </Button>
          ) : (
            <Button
              type="submit"
              size="icon"
              className="rounded-xl shrink-0 h-9 w-9 p-0 min-w-0"
              disabled={disabled || !value.trim()}
              aria-label={t('chat.send')}
            >
              <ArrowUp size={16} strokeWidth={2.5} />
            </Button>
          )}
        </div>
      </form>
    </div>
  );
}
