import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle } from '@cuan/ui';
import { TrendingDown, TrendingUp } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { SpendingChanges } from '../types';

type Props = {
  spendingChanges?: SpendingChanges;
};

const formatCurrency = (val: number) => {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    minimumFractionDigits: 0,
  }).format(val);
};

export function SpendingInsights({ spendingChanges }: Props) {
  const { t } = useTranslation();
  const increases = spendingChanges?.increases ?? [];
  const decreases = spendingChanges?.decreases ?? [];
  const hasNoChanges = increases.length === 0 && decreases.length === 0;

  return (
    <Card className="flex flex-col">
      <CardHeader>
        <CardTitle className="text-base font-semibold">{t('dashboard.spendingChanges')}</CardTitle>
        <CardDescription>{t('dashboard.spendingChangesSubtitle')}</CardDescription>
      </CardHeader>
      <CardContent className="flex-1 flex flex-col pt-0 pb-6">
        {hasNoChanges ? (
          <div
            data-testid="spending-insights-empty"
            className="flex-1 flex flex-col items-center justify-center text-muted-foreground py-10 gap-2"
          >
            <div className="p-3 rounded-full bg-muted/30">
              <span className="block h-5 w-5 rounded-full border-2 border-dashed border-muted-foreground/40" />
            </div>
            <p className="text-sm font-medium text-foreground">
              {t('dashboard.noSpendingChanges')}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* Increases List */}
            <div
              data-testid="spending-increases-section"
              className="flex flex-col gap-3 rounded-xl border border-border/50 bg-card/40 p-4"
            >
              <div className="flex items-center gap-2 pb-2 border-b border-border/40">
                <div className="p-1.5 rounded-md bg-destructive/10 text-destructive">
                  <TrendingUp className="h-4 w-4" aria-hidden="true" />
                </div>
                <h3 className="text-sm font-semibold text-foreground">
                  {t('dashboard.topIncreases')}
                </h3>
              </div>

              {increases.length === 0 ? (
                <p className="text-xs text-muted-foreground py-4 text-center">
                  {t('dashboard.noIncreases')}
                </p>
              ) : (
                <ul className="flex flex-col gap-2.5">
                  {increases.map((item, idx) => (
                    <li
                      key={item.id ?? `inc-${item.label}-${idx}`}
                      className="flex flex-col gap-1 p-2.5 rounded-lg bg-muted/20 hover:bg-muted/40 transition-colors"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-medium text-foreground truncate">
                          {item.label}
                        </span>
                        <div className="flex items-center gap-2 shrink-0">
                          {item.percentageChange === null ? (
                            <Badge
                              variant="outline"
                              className="font-mono text-[11px] px-1.5 py-0.5"
                            >
                              {t('dashboard.newCategory')}
                            </Badge>
                          ) : (
                            <Badge
                              variant="destructive"
                              className="font-mono text-[11px] px-1.5 py-0.5"
                            >
                              +{item.percentageChange.toFixed(1)}%
                            </Badge>
                          )}
                          <span className="font-mono text-sm font-semibold text-destructive">
                            +{formatCurrency(item.amountChange)}
                          </span>
                        </div>
                      </div>
                      <div className="flex items-center justify-between text-xs text-muted-foreground font-mono">
                        <span>
                          {t('dashboard.currentPeriod')}: {formatCurrency(item.currentAmount)}
                        </span>
                        <span>
                          {t('dashboard.previousPeriod')}: {formatCurrency(item.previousAmount)}
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* Decreases List */}
            <div
              data-testid="spending-decreases-section"
              className="flex flex-col gap-3 rounded-xl border border-border/50 bg-card/40 p-4"
            >
              <div className="flex items-center gap-2 pb-2 border-b border-border/40">
                <div className="p-1.5 rounded-md bg-primary/10 text-primary">
                  <TrendingDown className="h-4 w-4" aria-hidden="true" />
                </div>
                <h3 className="text-sm font-semibold text-foreground">
                  {t('dashboard.topDecreases')}
                </h3>
              </div>

              {decreases.length === 0 ? (
                <p className="text-xs text-muted-foreground py-4 text-center">
                  {t('dashboard.noDecreases')}
                </p>
              ) : (
                <ul className="flex flex-col gap-2.5">
                  {decreases.map((item, idx) => (
                    <li
                      key={item.id ?? `dec-${item.label}-${idx}`}
                      className="flex flex-col gap-1 p-2.5 rounded-lg bg-muted/20 hover:bg-muted/40 transition-colors"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-medium text-foreground truncate">
                          {item.label}
                        </span>
                        <div className="flex items-center gap-2 shrink-0">
                          <Badge variant="success" className="font-mono text-[11px] px-1.5 py-0.5">
                            {item.percentageChange !== null
                              ? `${item.percentageChange.toFixed(1)}%`
                              : `${t('dashboard.newCategory')}`}
                          </Badge>
                          <span className="font-mono text-sm font-semibold text-primary">
                            -{formatCurrency(Math.abs(item.amountChange))}
                          </span>
                        </div>
                      </div>
                      <div className="flex items-center justify-between text-xs text-muted-foreground font-mono">
                        <span>
                          {t('dashboard.currentPeriod')}: {formatCurrency(item.currentAmount)}
                        </span>
                        <span>
                          {t('dashboard.previousPeriod')}: {formatCurrency(item.previousAmount)}
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
