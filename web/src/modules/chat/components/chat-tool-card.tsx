import { Badge } from '@cuan/ui';
import type { TFunction } from 'i18next';
import { AlertCircle, ArrowRight, CheckCircle2, ExternalLink, Loader2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { isRecord } from '@/core/guards';
import { type ChatToolPart, getChatToolName } from '../types';

type TransactionSummary = {
  id: string;
  accountId: string;
  type: string;
  category: string;
  amount: number | null;
  currency: string;
  description: string;
  date: string;
  dateIso: string;
  accountName: string;
};

type AccountSummary = {
  name: string;
  type: string;
  currency: string;
  balance: number | null;
  isDefault: boolean;
};

type CategorySummary = {
  label: string;
  name: string;
};

type BreakdownSummary = {
  category: string;
  total: number | null;
  count: number | null;
};

type TransferSummary = {
  sourceId: string;
  destinationId: string;
  sourceName: string;
  destinationName: string;
  amount: number | null;
  currency: string;
  date: string;
  dateIso: string;
  localDate: string;
};

function readNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function parseTransaction(value: unknown): TransactionSummary | null {
  if (!isRecord(value)) return null;
  const amount = readNumber(value.amount);
  const description = typeof value.description === 'string' ? value.description : '';
  const category = typeof value.category === 'string' ? value.category : '';
  if (amount === null && !description && !category) return null;
  return {
    id: typeof value.id === 'string' ? value.id : '',
    accountId: typeof value.accountId === 'string' ? value.accountId : '',
    type: typeof value.type === 'string' ? value.type : '',
    category,
    amount,
    currency: typeof value.currency === 'string' ? value.currency : 'IDR',
    description,
    dateIso: typeof value.date === 'string' ? value.date : '',
    date:
      typeof value.localDate === 'string'
        ? value.localDate
        : typeof value.date === 'string'
          ? value.date.slice(0, 10)
          : '',
    accountName: typeof value.accountName === 'string' ? value.accountName : '',
  };
}

function parseAccount(value: unknown): AccountSummary | null {
  if (!isRecord(value) || typeof value.name !== 'string') return null;
  return {
    name: value.name,
    type: typeof value.type === 'string' ? value.type : '',
    currency: typeof value.currency === 'string' ? value.currency : 'IDR',
    balance: readNumber(value.balance),
    isDefault: value.isDefault === true,
  };
}

function parseCategory(value: unknown): CategorySummary | null {
  if (!isRecord(value)) return null;
  const label = typeof value.label === 'string' ? value.label : '';
  const name = typeof value.name === 'string' ? value.name : '';
  if (!label && !name) return null;
  return { label: label || name, name };
}

function parseTransfer(value: unknown): TransferSummary | null {
  if (!isRecord(value)) return null;
  const source = isRecord(value.sourceAccount) ? value.sourceAccount : null;
  const destination = isRecord(value.destinationAccount) ? value.destinationAccount : null;
  const sourceName = source && typeof source.name === 'string' ? source.name : '';
  const destinationName =
    destination && typeof destination.name === 'string' ? destination.name : '';
  if (!sourceName && !destinationName) return null;
  return {
    sourceId: source && typeof source.id === 'string' ? source.id : '',
    destinationId: destination && typeof destination.id === 'string' ? destination.id : '',
    sourceName,
    destinationName,
    amount: readNumber(value.amount),
    currency: typeof value.currency === 'string' ? value.currency : 'IDR',
    date: typeof value.date === 'string' ? value.date.slice(0, 10) : '',
    dateIso: typeof value.date === 'string' ? value.date : '',
    localDate: typeof value.localDate === 'string' ? value.localDate : '',
  };
}

function formatMoney(amount: number | null, currency: string, locale: string): string {
  if (amount === null) return '—';
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: currency || 'IDR',
      maximumFractionDigits: 4,
    }).format(amount);
  } catch {
    return `${amount}`;
  }
}

function getToolRunningLabel(toolName: string, t: TFunction): string {
  switch (toolName) {
    case 'add_transaction':
      return t('chat.toolRecording');
    case 'transfer_funds':
      return t('chat.toolTransferring');
    case 'query_finances':
      return t('chat.toolAnalyzing');
    case 'manage_account':
      return t('chat.toolAccounts');
    case 'manage_category':
      return t('chat.toolCategories');
    default:
      return t('chat.processing');
  }
}

function getToolDoneLabel(toolName: string, t: TFunction): string {
  switch (toolName) {
    case 'add_transaction':
      return t('chat.cardTransactionTitle');
    case 'transfer_funds':
      return t('chat.cardTransferTitle');
    case 'query_finances':
      return t('chat.cardQueryTitle');
    case 'manage_account':
      return t('chat.cardAccountTitle');
    case 'manage_category':
      return t('chat.cardCategoryTitle');
    case 'update_transaction':
      return t('chat.cardUpdateTitle');
    case 'delete_transaction':
      return t('chat.cardDeleteTitle');
    default:
      return t('chat.toolDone');
  }
}

function buildHistoryHref(params: {
  accountId?: string;
  date?: string;
  dateIso?: string;
  search?: string;
  category?: string;
  type?: string;
}): string | null {
  const searchParams = new URLSearchParams();
  if (params.dateIso && !Number.isNaN(Date.parse(params.dateIso))) {
    searchParams.set('from', params.dateIso);
    searchParams.set('to', params.dateIso);
    searchParams.set('datePreset', 'custom');
  } else {
    const date = params.date?.slice(0, 10);
    if (date && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
      searchParams.set('from', `${date}T00:00:00.000Z`);
      searchParams.set('to', `${date}T23:59:59.999Z`);
      searchParams.set('datePreset', 'custom');
    }
  }
  if (params.search) searchParams.set('search', params.search);
  if (params.category) searchParams.set('category', params.category);
  if (params.type === 'expense' || params.type === 'income') {
    searchParams.set('type', params.type);
  }
  if (!params.accountId && searchParams.toString().length === 0) return null;
  const path = params.accountId
    ? `/accounts/${encodeURIComponent(params.accountId)}/transactions`
    : '/transactions';
  const query = searchParams.toString();
  return query ? `${path}?${query}` : path;
}

function HistoryLink({ href, t }: { href: string | null; t: TFunction }) {
  if (!href) return null;
  return (
    <a
      href={href}
      className="inline-flex items-center gap-1 text-primary hover:underline text-[11px] font-medium pt-1"
    >
      {t('chat.viewTransactions')}
      <ExternalLink size={11} aria-hidden="true" />
    </a>
  );
}

function DetailRow({ label, value }: { label: string; value: string }) {
  if (!value) return null;
  return (
    <div className="flex items-start justify-between gap-3">
      <span className="text-muted-foreground shrink-0">{label}</span>
      <span className="text-foreground font-medium text-right break-words">{value}</span>
    </div>
  );
}

function TransactionDetails({
  transaction,
  t,
  locale,
}: {
  transaction: TransactionSummary;
  t: TFunction;
  locale: string;
}) {
  const typeLabel =
    transaction.type === 'income'
      ? t('chat.cardIncome')
      : transaction.type === 'expense'
        ? t('chat.cardExpense')
        : transaction.type;
  return (
    <div className="space-y-1">
      <DetailRow
        label={t('chat.cardAmount')}
        value={formatMoney(transaction.amount, transaction.currency, locale)}
      />
      <DetailRow label={t('chat.cardCategory')} value={transaction.category} />
      <DetailRow label={t('chat.cardDescription')} value={transaction.description} />
      <DetailRow label={t('chat.cardDate')} value={transaction.date} />
      <DetailRow label={t('chat.cardAccount')} value={transaction.accountName} />
      <DetailRow label={t('chat.cardType')} value={typeLabel} />
      <HistoryLink
        href={buildHistoryHref({
          accountId: transaction.accountId || undefined,
          date: transaction.date,
          dateIso: transaction.dateIso || undefined,
          search: transaction.description || undefined,
        })}
        t={t}
      />
    </div>
  );
}

function AccountDetails({
  account,
  t,
  locale,
}: {
  account: AccountSummary;
  t: TFunction;
  locale: string;
}) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium text-foreground">{account.name}</span>
        {account.isDefault && <Badge variant="secondary">{t('chat.cardDefault')}</Badge>}
      </div>
      <DetailRow
        label={t('chat.cardBalance')}
        value={formatMoney(account.balance, account.currency, locale)}
      />
      <DetailRow label={t('chat.cardType')} value={account.type} />
    </div>
  );
}

function QueryDetails({ output, t, locale }: { output: unknown; t: TFunction; locale: string }) {
  if (!isRecord(output)) return null;

  const accounts = Array.isArray(output.accounts)
    ? output.accounts.map(parseAccount).filter((item): item is AccountSummary => item !== null)
    : [];
  if (accounts.length > 0) {
    return (
      <div className="space-y-2">
        {accounts.map((item, index) => (
          <div key={`${item.name}-${item.type}-${item.balance}`} className="space-y-1">
            {index > 0 && <div className="border-t border-border" />}
            <AccountDetails account={item} t={t} locale={locale} />
          </div>
        ))}
      </div>
    );
  }

  const queryCurrency =
    typeof output.currency === 'string' && output.currency ? output.currency : 'IDR';

  const transactions = Array.isArray(output.transactions)
    ? output.transactions
        .map(parseTransaction)
        .filter((item): item is TransactionSummary => item !== null)
    : [];
  if (transactions.length > 0) {
    return (
      <div className="space-y-2">
        {transactions.map((transaction, index) => (
          <div
            key={`${transaction.description}-${transaction.amount}-${transaction.date}-${transaction.category}`}
            className="space-y-1"
          >
            {index > 0 && <div className="border-t border-border" />}
            <TransactionDetails transaction={transaction} t={t} locale={locale} />
          </div>
        ))}
      </div>
    );
  }

  const single = parseTransaction(output.transaction);
  if (single) {
    return <TransactionDetails transaction={single} t={t} locale={locale} />;
  }

  const breakdown = Array.isArray(output.breakdown)
    ? output.breakdown
        .filter(isRecord)
        .map(item => ({
          category: typeof item.category === 'string' ? item.category : '',
          total: readNumber(item.total),
          count: readNumber(item.count),
        }))
        .filter((item): item is BreakdownSummary => Boolean(item.category) || item.total !== null)
    : [];
  if (breakdown.length > 0) {
    return (
      <div className="space-y-2">
        {breakdown.map((item, index) => (
          <div key={`${item.category}-${item.total}-${item.count}`} className="space-y-1">
            {index > 0 && <div className="border-t border-border" />}
            <DetailRow label={t('chat.cardCategory')} value={item.category} />
            <DetailRow
              label={t('chat.cardTotal')}
              value={formatMoney(item.total, queryCurrency, locale)}
            />
            <DetailRow
              label={t('chat.cardFrequency')}
              value={item.count !== null ? String(item.count) : ''}
            />
          </div>
        ))}
      </div>
    );
  }

  if (output.total !== undefined) {
    return (
      <DetailRow
        label={t('chat.cardTotal')}
        value={formatMoney(readNumber(output.total), queryCurrency, locale)}
      />
    );
  }

  if (output.count !== undefined) {
    return (
      <DetailRow
        label={t('chat.cardTransactionCount')}
        value={readNumber(output.count) !== null ? String(readNumber(output.count)) : ''}
      />
    );
  }

  return null;
}

function ToolOutput({
  toolName,
  output,
  t,
  locale,
}: {
  toolName: string;
  output: unknown;
  t: TFunction;
  locale: string;
}) {
  if (!isRecord(output)) return null;

  switch (toolName) {
    case 'add_transaction': {
      const transactions = Array.isArray(output.savedTransactions)
        ? output.savedTransactions
            .map(parseTransaction)
            .filter((item): item is TransactionSummary => item !== null)
        : [];
      if (transactions.length === 0) return null;
      return (
        <div className="space-y-2">
          {transactions.map((transaction, index) => (
            <div
              key={`${transaction.description}-${transaction.amount}-${transaction.date}-${transaction.accountName}`}
              className="space-y-1"
            >
              {index > 0 && <div className="border-t border-border" />}
              <TransactionDetails transaction={transaction} t={t} locale={locale} />
            </div>
          ))}
        </div>
      );
    }
    case 'transfer_funds': {
      const transfer = parseTransfer(output.transfer);
      if (!transfer) return null;
      const href = buildHistoryHref({
        accountId: transfer.sourceId || transfer.destinationId || undefined,
        date: transfer.localDate || transfer.date,
        dateIso: transfer.dateIso || undefined,
      });
      return (
        <div className="space-y-1">
          <div className="flex items-center gap-2 font-medium text-foreground">
            <span>{transfer.sourceName}</span>
            <ArrowRight size={12} aria-hidden="true" />
            <span>{transfer.destinationName}</span>
          </div>
          <DetailRow
            label={t('chat.cardAmount')}
            value={formatMoney(transfer.amount, transfer.currency, locale)}
          />
          <DetailRow label={t('chat.cardDate')} value={transfer.localDate || transfer.date} />
          <HistoryLink href={href} t={t} />
        </div>
      );
    }
    case 'update_transaction': {
      const transaction = parseTransaction(output.updatedTransaction);
      if (!transaction) return null;
      return <TransactionDetails transaction={transaction} t={t} locale={locale} />;
    }
    case 'delete_transaction': {
      const transaction = parseTransaction(output.deletedTransaction);
      if (!transaction) return null;
      return <TransactionDetails transaction={transaction} t={t} locale={locale} />;
    }
    case 'query_finances':
      return <QueryDetails output={output} t={t} locale={locale} />;
    case 'manage_account': {
      const account = parseAccount(output.account);
      if (account) return <AccountDetails account={account} t={t} locale={locale} />;
      const accounts = Array.isArray(output.accounts)
        ? output.accounts.map(parseAccount).filter((item): item is AccountSummary => item !== null)
        : [];
      if (accounts.length === 0) return null;
      return (
        <div className="space-y-2">
          {accounts.map((item, index) => (
            <div key={`${item.name}-${item.type}-${item.balance}`} className="space-y-1">
              {index > 0 && <div className="border-t border-border" />}
              <AccountDetails account={item} t={t} locale={locale} />
            </div>
          ))}
        </div>
      );
    }
    case 'manage_category': {
      const category = parseCategory(output.category);
      if (category) {
        return (
          <div className="space-y-1">
            <DetailRow label={t('chat.cardCategory')} value={category.label} />
            <DetailRow label={t('chat.cardCategoryKey')} value={category.name} />
          </div>
        );
      }
      const categories = Array.isArray(output.categories)
        ? output.categories
            .map(parseCategory)
            .filter((item): item is CategorySummary => item !== null)
        : [];
      if (categories.length === 0) return null;
      return (
        <div className="space-y-1">
          {categories.map(item => (
            <div
              key={`${item.name}-${item.label}`}
              className="flex items-center justify-between gap-2"
            >
              <span>{item.label}</span>
              <span className="text-muted-foreground font-mono text-[10px]">{item.name}</span>
            </div>
          ))}
        </div>
      );
    }
    default:
      return null;
  }
}

export function ChatToolCard({ part }: { part: ChatToolPart }) {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage ?? i18n.language;
  const toolName = getChatToolName(part);
  const label = getToolDoneLabel(toolName, t);

  if (part.state === 'output-error') {
    const errorText =
      typeof part.errorText === 'string' && part.errorText.length > 0
        ? part.errorText
        : t('chat.toolError');
    return (
      <div
        role="alert"
        data-tool={toolName}
        data-state="output-error"
        className="rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2.5 text-xs text-destructive space-y-1 max-w-md"
      >
        <div className="flex items-center gap-1.5 font-medium">
          <AlertCircle size={13} strokeWidth={2.2} aria-hidden="true" />
          <span>{t('chat.toolError')}</span>
        </div>
        <p className="text-destructive/90 break-words">{errorText}</p>
      </div>
    );
  }

  if (part.state !== 'output-available') {
    return (
      <div
        role="status"
        data-tool={toolName}
        data-state={part.state}
        className="flex items-center gap-1.5 rounded-xl border border-border bg-card px-3 py-2 text-xs text-muted-foreground max-w-md select-none"
      >
        <Loader2 size={13} className="animate-spin text-primary shrink-0" aria-hidden="true" />
        <span className="font-medium text-foreground/90">{getToolRunningLabel(toolName, t)}</span>
      </div>
    );
  }

  const output = 'output' in part ? part.output : undefined;
  return (
    <div
      data-tool={toolName}
      data-state="output-available"
      className="rounded-xl border border-border bg-card px-3 py-2.5 text-xs shadow-sm space-y-2 max-w-md"
    >
      <div className="flex items-center gap-1.5 select-none">
        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-medium bg-primary/10 text-primary border border-primary/20">
          <CheckCircle2 size={11} strokeWidth={2.2} aria-hidden="true" />
          <span>{label}</span>
        </span>
      </div>
      <ToolOutput toolName={toolName} output={output} t={t} locale={locale} />
    </div>
  );
}
