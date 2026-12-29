import { and, count, desc, eq, gte, lte, type SQL, sum } from 'drizzle-orm';
import type { z } from 'zod';
import { db } from '@/db';
import { transactions } from '@/db/schema';
import { BadRequestError } from '@/lib/error';
import { unitsToNumber } from '@/lib/money';
import { logger } from '@/middleware/logger';
import { financialAccountService } from '@/modules/financial-account/financial-account.service';
import type { queryFiltersSchema } from '../chat.ai-schema';
import { formatLocalDate } from '../chat.prompt';

type QueryType =
  | 'biggest_expense'
  | 'biggest_income'
  | 'total_spent'
  | 'total_income'
  | 'transaction_count'
  | 'recent_transactions'
  | 'category_breakdown'
  | 'account_balances';

type QueryFilters = z.infer<typeof queryFiltersSchema>;

function emptyResult(queryType: QueryType, currency: string): Record<string, unknown> {
  switch (queryType) {
    case 'biggest_expense':
    case 'biggest_income':
      return { transaction: null, currency };
    case 'total_spent':
    case 'total_income':
      return { total: 0, currency };
    case 'transaction_count':
      return { count: 0, currency };
    case 'recent_transactions':
      return { transactions: [], currency };
    case 'category_breakdown':
      return { breakdown: [], currency };
    case 'account_balances':
      return { accounts: [] };
  }
}

async function getAccountBalances(filters: QueryFilters, userId: string) {
  const explicitCurrency = filters.currency?.trim().toUpperCase();
  const matched = filters.accountName
    ? [await financialAccountService.getByName(filters.accountName, userId)]
    : await financialAccountService.getByUserId(userId);

  const accounts = matched
    .filter((account): account is NonNullable<typeof account> => account !== undefined)
    .filter(account => !explicitCurrency || account.currency.toUpperCase() === explicitCurrency);

  return {
    accounts: accounts.map(account => ({
      id: account.id,
      name: account.name,
      type: account.type,
      currency: account.currency,
      balance: account.balance,
      isDefault: account.isDefault,
    })),
  };
}

export async function handleQuery(
  queryType: QueryType,
  filters: QueryFilters,
  userId: string,
  timezone: string = 'Asia/Jakarta',
) {
  logger.info({ event: 'handle_query', queryType, filters }, 'processing chat query');

  if (queryType === 'account_balances') {
    return getAccountBalances(filters, userId);
  }

  const account = filters.accountName
    ? await financialAccountService.getByName(filters.accountName, userId)
    : undefined;
  if (filters.accountName && !account) {
    return emptyResult(queryType, filters.currency?.trim().toUpperCase() ?? 'IDR');
  }

  const currency = (filters.currency ?? account?.currency ?? 'IDR').trim().toUpperCase();
  const baseConditions: SQL<unknown>[] = [
    eq(transactions.userId, userId),
    eq(transactions.currency, currency),
  ];

  if (account) {
    baseConditions.push(eq(transactions.accountId, account.id));
  }
  if (filters.type) {
    baseConditions.push(eq(transactions.type, filters.type));
  }
  if (filters.period) {
    baseConditions.push(gte(transactions.date, new Date(filters.period.from)));
    baseConditions.push(lte(transactions.date, new Date(filters.period.to)));
  }
  const categoryFilter = filters.category;
  if (categoryFilter) {
    const cat = await db.query.categories.findFirst({
      where: (c, { eq, and, or, isNull }) =>
        and(eq(c.name, categoryFilter), or(eq(c.userId, userId), isNull(c.userId))),
    });
    if (!cat) {
      return emptyResult(queryType, currency);
    }
    baseConditions.push(eq(transactions.categoryId, cat.id));
  }

  const where = and(...baseConditions);
  const limit = filters.limit ?? 10;

  switch (queryType) {
    case 'biggest_expense':
      return getBiggestTransaction(baseConditions, 'expense', currency, timezone);
    case 'biggest_income':
      return getBiggestTransaction(baseConditions, 'income', currency, timezone);
    case 'total_spent':
      return getTotalAmount(baseConditions, 'expense', currency);
    case 'total_income':
      return getTotalAmount(baseConditions, 'income', currency);
    case 'transaction_count':
      if (filters.type) {
        return getTransactionCount(and(eq(transactions.kind, 'regular'), where), currency);
      }
      return getTransactionCount(where, currency);
    case 'recent_transactions':
      return getRecentTransactions(where, limit, timezone, currency);
    case 'category_breakdown':
      return getCategoryBreakdown(where, currency);
    default:
      throw new BadRequestError('Sorry, query not recognized.');
  }
}

async function getBiggestTransaction(
  baseConditions: SQL<unknown>[],
  type: 'expense' | 'income',
  currency: string,
  timezone: string,
) {
  const conditions = [
    ...baseConditions,
    eq(transactions.type, type),
    eq(transactions.kind, 'regular'),
  ];

  const rows = await db
    .select()
    .from(transactions)
    .where(and(...conditions))
    .orderBy(desc(transactions.amountUnits))
    .limit(1);

  if (rows.length === 0) {
    return { transaction: null, currency };
  }

  const tx = rows[0];
  const cat = await db.query.categories.findFirst({
    where: (c, { eq }) => eq(c.id, tx.categoryId),
  });

  return {
    transaction: {
      id: tx.id,
      userId: tx.userId,
      accountId: tx.accountId,
      type: tx.type,
      amount: unitsToNumber(tx.amountUnits),
      currency: tx.currency,
      categoryId: tx.categoryId,
      category: cat?.label,
      description: tx.description,
      date: tx.date.toISOString(),
      localDate: formatLocalDate(tx.date, timezone),
    },
    currency,
  };
}

async function getTotalAmount(
  baseConditions: SQL<unknown>[],
  type: 'expense' | 'income',
  currency: string,
) {
  const conditions = [
    ...baseConditions,
    eq(transactions.type, type),
    eq(transactions.kind, 'regular'),
  ];

  const [result] = await db
    .select({ totalUnits: sum(transactions.amountUnits) })
    .from(transactions)
    .where(and(...conditions));

  return { total: unitsToNumber(Number(result?.totalUnits ?? 0)), currency };
}

async function getTransactionCount(where: SQL<unknown> | undefined, currency: string) {
  const [result] = await db.select({ count: count() }).from(transactions).where(where);
  return { count: result?.count ?? 0, currency };
}

async function getRecentTransactions(
  where: SQL<unknown> | undefined,
  limit: number,
  timezone: string = 'Asia/Jakarta',
  currency: string = 'IDR',
) {
  const rows = await db
    .select()
    .from(transactions)
    .where(where)
    .orderBy(desc(transactions.date))
    .limit(limit);

  const catMap = await getCategoryMap(rows.map(r => r.categoryId));

  const formatted = rows.map(r => ({
    id: r.id,
    userId: r.userId,
    accountId: r.accountId,
    type: r.type,
    amount: unitsToNumber(r.amountUnits),
    currency: r.currency,
    categoryId: r.categoryId,
    category: catMap.get(r.categoryId) ?? null,
    description: r.description,
    date: r.date.toISOString(),
    localDate: formatLocalDate(r.date, timezone),
  }));

  return { transactions: formatted, currency };
}

async function getCategoryBreakdown(where: SQL<unknown> | undefined, currency: string) {
  const rows = await db
    .select({
      categoryId: transactions.categoryId,
      totalUnits: sum(transactions.amountUnits),
      count: count(),
    })
    .from(transactions)
    .where(and(eq(transactions.kind, 'regular'), where))
    .groupBy(transactions.categoryId)
    .orderBy(desc(sum(transactions.amountUnits)));

  const catMap = await getCategoryMap(rows.map(r => r.categoryId));

  const breakdown = rows.map(r => ({
    category: catMap.get(r.categoryId) ?? 'unknown',
    total: unitsToNumber(Number(r.totalUnits ?? 0)),
    count: r.count,
  }));

  return { breakdown, currency };
}

async function getCategoryMap(categoryIds: number[]): Promise<Map<number, string>> {
  const uniqueIds = [...new Set(categoryIds)];
  if (uniqueIds.length === 0) return new Map();

  const cats = await db.query.categories.findMany({
    where: (c, { inArray }) => inArray(c.id, uniqueIds),
  });

  return new Map(cats.map(c => [c.id, c.label]));
}
