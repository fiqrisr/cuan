import { AlertCircle, RotateCcw } from 'lucide-react';
import { useTranslation } from 'react-i18next';

type ChatErrorBannerProps = {
  error: string;
  onRetry?: () => void;
  retrying?: boolean;
};

type ChatErrorBannerViewProps = ChatErrorBannerProps & {
  t: (key: string) => string;
};

export function ChatErrorBannerView({
  error,
  onRetry,
  retrying = false,
  t,
}: ChatErrorBannerViewProps) {
  return (
    <div
      role="alert"
      className="flex items-start gap-2 rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2.5 text-xs text-destructive"
    >
      <AlertCircle size={14} className="shrink-0 mt-0.5" />
      <span className="flex-1">{error}</span>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          disabled={retrying}
          className="inline-flex items-center gap-1 rounded-md border border-destructive/30 px-2 py-1 font-medium text-destructive hover:bg-destructive/10 disabled:opacity-60 disabled:pointer-events-none shrink-0"
        >
          <RotateCcw size={12} className={retrying ? 'animate-spin' : ''} aria-hidden="true" />
          <span>{t('chat.retry')}</span>
        </button>
      )}
    </div>
  );
}

export function ChatErrorBanner(props: ChatErrorBannerProps) {
  const { t } = useTranslation();
  return <ChatErrorBannerView {...props} t={t} />;
}
