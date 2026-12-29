import { and, count, eq, gte, inArray, isNull, like, lte, or, sql } from 'drizzle-orm';
import type { BatchItem } from 'drizzle-orm/batch';
import { categories, db, financialAccounts, transactions } from '@/db';
import { BadRequestError, InternalServerError, NotFoundError } from '@/lib/error';
import { logger } from '@/lib/logger';
import { metrics } from '@/lib/metrics';
import {
  formatMoneyUnits,
  type MoneyInput,
  parseMoneyToUnits,
  parsePositiveMoneyToUnits,
  signedImpact,
  unitsToNumber,
} from '@/lib/money';
import type { Transaction } from './transaction.schema';
import type {
  CategorySpendingChange,
  FormattedTransaction,
  PaginatedResult,
  SpendingChanges,
  TransactionFilters,
  TransactionStats,
  TransactionStatsFilters,
} from './transaction.types';

export type CreateTransactionInput = {
  userId: string;
  type: 'expense' | 'income';
  amount: MoneyInput;
  currency: string;
  categoryId: number;
  description?: string;
  date: Date;
  accountId?: string;
  kind?: 'regular' | 'transfer';
};

function formatTransaction(tx: Transaction, categoryName: string | null): FormattedTransaction {
  return {
    id: tx.id,
    userId: tx.userId,
    accountId: tx.accountId,
    type: tx.type,
    amount: unitsToNumber(tx.amountUnits),
    currency: tx.currency,
    categoryId: tx.categoryId,
    category: categoryName,
    description: tx.description,
    date: tx.date.toISOString(),
    createdAt: tx.createdAt.toISOString(),
    updatedAt: tx.updatedAt.toISOString(),
  };
}

export class TransactionService {
  async list(filters: TransactionFilters): Promise<PaginatedResult> {
    const page = filters.page ?? 1;
    const limit = Math.min(filters.limit ?? 20, 100);
    const offset = (page - 1) * limit;

    const conditions = [eq(transactions.userId, filters.userId)];

    if (filters.type) {
      conditions.push(eq(transactions.type, filters.type));
    }
    if (filters.accountId) {
      conditions.push(eq(transactions.accountId, filters.accountId));
    }
    if (filters.from) {
      conditions.push(gte(transactions.date, new Date(filters.from)));
    }
    if (filters.to) {
      conditions.push(lte(transactions.date, new Date(filters.to)));
    }
    if (filters.search && filters.search.trim().length > 0) {
      conditions.push(like(transactions.description, `%${filters.search.trim()}%`));
    }

    if (filters.minAmount !== undefined) {
      conditions.push(gte(transactions.amountUnits, parseMoneyToUnits(filters.minAmount)));
    }

    if (filters.maxAmount !== undefined) {
      conditions.push(lte(transactions.amountUnits, parseMoneyToUnits(filters.maxAmount)));
    }

    if (filters.categoryId !== undefined) {
      conditions.push(eq(transactions.categoryId, filters.categoryId));
    }

    const categoryName = filters.category;
    if (categoryName) {
      const cat = await db.query.categories.findFirst({
        where: (c, { eq, or }) => or(eq(c.name, categoryName), eq(c.label, categoryName)),
      });
      if (cat) {
        conditions.push(eq(transactions.categoryId, cat.id));
      } else {
        return {
          data: [],
          meta: {
            page,
            limit,
            total: 0,
            totalPages: 0,
            summary: { totalIncome: 0, totalExpense: 0, netCashflow: 0 },
          },
        };
      }
    }

    const whereClause = and(...conditions);

    const sortCol =
      filters.sort === 'amount'
        ? transactions.amountUnits
        : filters.sort === 'created_at'
          ? transactions.createdAt
          : transactions.date;

    const orderFn = filters.order === 'asc' ? sql`${sortCol} asc` : sql`${sortCol} desc`;

    const [rows, [aggResult]] = await Promise.all([
      db
        .select()
        .from(transactions)
        .where(whereClause)
        .orderBy(orderFn)
        .limit(limit)
        .offset(offset),
      db
        .select({
          totalCount: count(),
          totalIncomeUnits: sql<number>`COALESCE(SUM(CASE WHEN ${transactions.type} = 'income' AND ${transactions.kind} = 'regular' THEN ${transactions.amountUnits} ELSE 0 END), 0)`,
          totalExpenseUnits: sql<number>`COALESCE(SUM(CASE WHEN ${transactions.type} = 'expense' AND ${transactions.kind} = 'regular' THEN ${transactions.amountUnits} ELSE 0 END), 0)`,
        })
        .from(transactions)
        .where(whereClause),
    ]);

    const total = Number(aggResult?.totalCount ?? 0);
    const totalIncomeUnits = Number(aggResult?.totalIncomeUnits ?? 0);
    const totalExpenseUnits = Number(aggResult?.totalExpenseUnits ?? 0);
    const totalIncome = unitsToNumber(totalIncomeUnits);
    const totalExpense = unitsToNumber(totalExpenseUnits);
    const netCashflow = unitsToNumber(totalIncomeUnits - totalExpenseUnits);
    const categoryIds = [...new Set(rows.map(r => r.categoryId))];
    const cats =
      categoryIds.length > 0
        ? await db.query.categories.findMany({
            where: (c, { inArray }) => inArray(c.id, categoryIds),
          })
        : [];
    const catMap = new Map<number, string>(cats.map(c => [c.id, c.label]));

    const data = rows.map(r => formatTransaction(r, catMap.get(r.categoryId) ?? null));

    const totalPages = Math.ceil(total / limit);

    return {
      data,
      meta: {
        page,
        limit,
        total,
        totalPages,
        summary: {
          totalIncome,
          totalExpense,
          netCashflow,
        },
      },
    };
  }

  async getById(id: string, userId: string): Promise<FormattedTransaction | null> {
    const row = await db.query.transactions.findFirst({
      where: (tx, { and, eq }) => and(eq(tx.id, id), eq(tx.userId, userId)),
      with: { category: true },
    });
    if (!row) return null;
    return formatTransaction(row, row.category?.label ?? null);
  }

  async create(data: CreateTransactionInput): Promise<FormattedTransaction> {
    const [created] = await this.createMany([data]);
    return created;
  }

  async createMany(items: CreateTransactionInput[]): Promise<FormattedTransaction[]> {
    if (items.length === 0) return [];
    const userId = items[0].userId;
    if (items.some(item => item.userId !== userId)) {
      throw new BadRequestError('All transactions in a batch must belong to the same user');
    }

    const parsed = items.map(item => {
      const amountUnits = parsePositiveMoneyToUnits(item.amount);
      if (Number.isNaN(item.date.getTime())) {
        throw new BadRequestError('Invalid date format');
      }
      return { ...item, amountUnits };
    });

    const accountIds = [
      ...new Set(parsed.map(item => item.accountId).filter((id): id is string => Boolean(id))),
    ];
    if (accountIds.length > 0) {
      const accounts = await db.query.financialAccounts.findMany({
        where: and(eq(financialAccounts.userId, userId), inArray(financialAccounts.id, accountIds)),
      });
      if (accounts.length !== accountIds.length) {
        throw new NotFoundError('Financial account not found');
      }
    }

    const categoryIds = [...new Set(parsed.map(item => item.categoryId))];
    const categoryRows = await db.query.categories.findMany({
      where: and(
        or(eq(categories.userId, userId), isNull(categories.userId)),
        inArray(categories.id, categoryIds),
      ),
    });
    if (categoryRows.length !== categoryIds.length) {
      throw new NotFoundError('Category not found');
    }
    const catMap = new Map(categoryRows.map(c => [c.id, c.label]));

    const statements: BatchItem<'sqlite'>[] = parsed.map(item =>
      db
        .insert(transactions)
        .values({
          userId,
          type: item.type,
          kind: item.kind ?? 'regular',
          amount: formatMoneyUnits(item.amountUnits),
          amountUnits: item.amountUnits,
          currency: item.currency,
          categoryId: item.categoryId,
          description: item.description ?? '',
          date: item.date,
          accountId: item.accountId || null,
        })
        .returning(),
    );

    const balanceDeltas = new Map<string, number>();
    for (const item of parsed) {
      if (!item.accountId) continue;
      const delta = signedImpact(item.type, item.amountUnits);
      const next = (balanceDeltas.get(item.accountId) ?? 0) + delta;
      balanceDeltas.set(item.accountId, next);
    }
    for (const [accountId, deltaUnits] of balanceDeltas) {
      if (deltaUnits === 0) continue;
      statements.push(
        db
          .update(financialAccounts)
          .set({
            balanceUnits: sql`${financialAccounts.balanceUnits} + ${deltaUnits}`,
            updatedAt: new Date(),
          })
          .where(and(eq(financialAccounts.id, accountId), eq(financialAccounts.userId, userId))),
      );
    }

    const startBatch = performance.now();
    const results = await db.batch(statements as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]]);
    const batchDurationMs = Math.round(performance.now() - startBatch);
    metrics.recordD1Batch(statements.length, batchDurationMs);

    const insertedRows = results
      .slice(0, parsed.length)
      .map(result => (result as Transaction[])[0])
      .filter((row): row is Transaction => Boolean(row));
    if (insertedRows.length !== parsed.length) {
      throw new InternalServerError('Failed to create transactions');
    }

    logger.info(
      {
        event: items.length === 1 ? 'transaction_created' : 'transactions_created',
        transactionIds: insertedRows.map(row => row.id),
        userId,
        count: insertedRows.length,
        statementCount: statements.length,
        batchDurationMs,
      },
      'Transactions created and account balances updated via atomic batch',
    );

    return insertedRows.map(row => formatTransaction(row, catMap.get(row.categoryId) ?? null));
  }

  async update(
    id: string,
    userId: string,
    data: {
      amount?: MoneyInput;
      description?: string;
      categoryId?: number;
      date?: string;
      type?: 'expense' | 'income';
      accountId?: string | null;
    },
  ): Promise<FormattedTransaction> {
    const existing = await db.query.transactions.findFirst({
      where: (tx, { and, eq }) => and(eq(tx.id, id), eq(tx.userId, userId)),
    });
    if (!existing) {
      throw new NotFoundError('Transaction not found');
    }

    const oldAmountUnits = existing.amountUnits;
    const newAmountUnits =
      data.amount !== undefined ? parsePositiveMoneyToUnits(data.amount) : oldAmountUnits;

    const oldType = existing.type;
    const newType = data.type ?? oldType;

    const oldAccountId = existing.accountId;
    const newAccountId = data.accountId !== undefined ? data.accountId : oldAccountId;

    if (newAccountId) {
      const acct = await db.query.financialAccounts.findFirst({
        where: (fa, { and, eq }) => and(eq(fa.id, newAccountId), eq(fa.userId, userId)),
      });
      if (!acct) {
        throw new NotFoundError('Financial account not found');
      }
    }

    if (data.categoryId !== undefined) {
      const catId = Number(data.categoryId);
      const cat = await db.query.categories.findFirst({
        where: (c, { eq, and, or, isNull }) =>
          and(eq(c.id, catId), or(eq(c.userId, userId), isNull(c.userId))),
      });
      if (!cat) {
        throw new NotFoundError('Category not found');
      }
    }

    let parsedDate: Date | undefined;
    if (data.date !== undefined) {
      parsedDate = new Date(data.date);
      if (Number.isNaN(parsedDate.getTime())) {
        throw new BadRequestError('Invalid date format');
      }
    }

    const updateValues: Record<string, unknown> = { updatedAt: new Date() };
    if (data.amount !== undefined) {
      updateValues.amount = formatMoneyUnits(newAmountUnits);
      updateValues.amountUnits = newAmountUnits;
    }
    if (data.description !== undefined) updateValues.description = data.description;
    if (data.categoryId !== undefined) updateValues.categoryId = Number(data.categoryId);
    if (parsedDate !== undefined) updateValues.date = parsedDate;
    if (data.type !== undefined) updateValues.type = data.type;
    if (data.accountId !== undefined) updateValues.accountId = data.accountId;

    const statements: BatchItem<'sqlite'>[] = [
      db
        .update(transactions)
        .set(updateValues)
        .where(and(eq(transactions.id, id), eq(transactions.userId, userId))),
    ];

    if (oldAccountId === newAccountId) {
      if (oldAccountId) {
        const oldImpact = signedImpact(oldType, oldAmountUnits);
        const newImpact = signedImpact(newType, newAmountUnits);
        const netDelta = newImpact - oldImpact;

        if (netDelta !== 0) {
          statements.push(
            db
              .update(financialAccounts)
              .set({
                balanceUnits: sql`${financialAccounts.balanceUnits} + ${netDelta}`,
                updatedAt: new Date(),
              })
              .where(
                and(eq(financialAccounts.id, oldAccountId), eq(financialAccounts.userId, userId)),
              ),
          );
        }
      }
    } else {
      if (oldAccountId) {
        const oldDelta = -signedImpact(oldType, oldAmountUnits);
        statements.push(
          db
            .update(financialAccounts)
            .set({
              balanceUnits: sql`${financialAccounts.balanceUnits} + ${oldDelta}`,
              updatedAt: new Date(),
            })
            .where(
              and(eq(financialAccounts.id, oldAccountId), eq(financialAccounts.userId, userId)),
            ),
        );
      }

      if (newAccountId) {
        const newDelta = signedImpact(newType, newAmountUnits);
        statements.push(
          db
            .update(financialAccounts)
            .set({
              balanceUnits: sql`${financialAccounts.balanceUnits} + ${newDelta}`,
              updatedAt: new Date(),
            })
            .where(
              and(eq(financialAccounts.id, newAccountId), eq(financialAccounts.userId, userId)),
            ),
        );
      }
    }

    const startBatch = performance.now();
    await db.batch(statements as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]]);
    const batchDurationMs = Math.round(performance.now() - startBatch);
    metrics.recordD1Batch(statements.length, batchDurationMs);

    logger.info(
      {
        event: 'transaction_updated',
        transactionId: id,
        userId,
        statementCount: statements.length,
        batchDurationMs,
        effectiveAccountId: newAccountId,
      },
      'Transaction updated and account balance adjusted via atomic batch',
    );
    const updated = await this.getById(id, userId);
    if (!updated) throw new InternalServerError('Failed to retrieve updated transaction');
    return updated;
  }

  async remove(id: string, userId: string): Promise<void> {
    const existing = await db.query.transactions.findFirst({
      where: (tx, { and, eq }) => and(eq(tx.id, id), eq(tx.userId, userId)),
    });
    if (!existing) {
      throw new NotFoundError('Transaction not found');
    }

    const statements: BatchItem<'sqlite'>[] = [
      db.delete(transactions).where(and(eq(transactions.id, id), eq(transactions.userId, userId))),
    ];

    if (existing.accountId) {
      const delta = -signedImpact(existing.type, existing.amountUnits);
      statements.push(
        db
          .update(financialAccounts)
          .set({
            balanceUnits: sql`${financialAccounts.balanceUnits} + ${delta}`,
            updatedAt: new Date(),
          })
          .where(
            and(eq(financialAccounts.id, existing.accountId), eq(financialAccounts.userId, userId)),
          ),
      );
    }

    const startBatch = performance.now();
    await db.batch(statements as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]]);
    const batchDurationMs = Math.round(performance.now() - startBatch);
    metrics.recordD1Batch(statements.length, batchDurationMs);

    logger.info(
      {
        event: 'transaction_deleted',
        transactionId: id,
        userId,
        statementCount: statements.length,
        batchDurationMs,
      },
      'Transaction deleted and account balance adjusted via atomic batch',
    );
  }

  async getStats(filters: TransactionStatsFilters): Promise<TransactionStats> {
    const toDate = filters.to
      ? filters.to.includes('T')
        ? new Date(filters.to)
        : new Date(`${filters.to}T23:59:59.999Z`)
      : new Date();
    const fromDate = filters.from
      ? filters.from.includes('T')
        ? new Date(filters.from)
        : new Date(`${filters.from}T00:00:00.000Z`)
      : new Date(toDate.getTime() - 30 * 24 * 60 * 60 * 1000);

    const startUtcMidnight = Date.UTC(
      fromDate.getUTCFullYear(),
      fromDate.getUTCMonth(),
      fromDate.getUTCDate(),
      0,
      0,
      0,
      0,
    );
    const endUtcMidnight = Date.UTC(
      toDate.getUTCFullYear(),
      toDate.getUTCMonth(),
      toDate.getUTCDate(),
      0,
      0,
      0,
      0,
    );

    const MS_PER_DAY = 24 * 60 * 60 * 1000;
    const diffDays = Math.round((endUtcMidnight - startUtcMidnight) / MS_PER_DAY);
    const inclusiveDays = Math.max(1, diffDays + 1);

    const prevToMidnight = startUtcMidnight - MS_PER_DAY;
    const prevFromMidnight = prevToMidnight - (inclusiveDays - 1) * MS_PER_DAY;

    const prevFromDate = new Date(prevFromMidnight);
    const prevToDate = new Date(prevToMidnight + MS_PER_DAY - 1);

    const conditions = [
      eq(transactions.userId, filters.userId),
      eq(transactions.kind, 'regular'),
      gte(transactions.date, prevFromDate),
      lte(transactions.date, toDate),
    ];

    if (filters.accountId) {
      conditions.push(eq(transactions.accountId, filters.accountId));
    }

    const rows = await db
      .select()
      .from(transactions)
      .where(and(...conditions))
      .orderBy(transactions.date);

    const currentRows: typeof rows = [];
    const prevExpenseCategoryMap = new Map<number, number>();

    const fromTime = fromDate.getTime();
    const toTime = toDate.getTime();
    const prevFromTime = prevFromDate.getTime();
    const prevToTime = prevToDate.getTime();

    for (const row of rows) {
      const rowTime = row.date.getTime();
      if (rowTime >= fromTime && rowTime <= toTime) {
        currentRows.push(row);
      } else if (rowTime >= prevFromTime && rowTime <= prevToTime && row.type === 'expense') {
        const current = prevExpenseCategoryMap.get(row.categoryId) ?? 0;
        prevExpenseCategoryMap.set(row.categoryId, current + row.amountUnits);
      }
    }

    let totalIncomeUnits = 0;
    let totalExpenseUnits = 0;

    for (const row of currentRows) {
      if (row.type === 'income') {
        totalIncomeUnits += row.amountUnits;
      } else if (row.type === 'expense') {
        totalExpenseUnits += row.amountUnits;
      }
    }

    const netSavingsUnits = totalIncomeUnits - totalExpenseUnits;
    const savingsRate = totalIncomeUnits > 0 ? (netSavingsUnits / totalIncomeUnits) * 100 : 0;

    const categoryAmountMap = new Map<number, number>();
    for (const row of currentRows) {
      if (row.type === 'expense') {
        const current = categoryAmountMap.get(row.categoryId) ?? 0;
        categoryAmountMap.set(row.categoryId, current + row.amountUnits);
      }
    }

    const allCategoryIds = Array.from(
      new Set([...categoryAmountMap.keys(), ...prevExpenseCategoryMap.keys()]),
    );
    const cats =
      allCategoryIds.length > 0
        ? await db.query.categories.findMany({
            where: (c, { inArray }) => inArray(c.id, allCategoryIds),
          })
        : [];
    const catMap = new Map<number, string>(cats.map(c => [c.id, c.label]));
    const categoriesBreakdown = Array.from(categoryAmountMap.entries())
      .map(([catId, amountUnits]) => {
        const label = catMap.get(catId) ?? 'Uncategorized';
        const percentage = totalExpenseUnits > 0 ? (amountUnits / totalExpenseUnits) * 100 : 0;
        return {
          id: catId,
          label,
          amount: unitsToNumber(amountUnits),
          percentage: Math.round(percentage * 100) / 100,
        };
      })
      .sort((a, b) => b.amount - a.amount);

    const dailyMap = new Map<string, { incomeUnits: number; expenseUnits: number }>();

    const currentDate = new Date(fromDate);
    let safetyCounter = 0;
    while (currentDate <= toDate && safetyCounter < 1000) {
      const dateStr = currentDate.toISOString().split('T')[0];
      dailyMap.set(dateStr, { incomeUnits: 0, expenseUnits: 0 });
      currentDate.setDate(currentDate.getDate() + 1);
      safetyCounter++;
    }
    const toDateStr = toDate.toISOString().split('T')[0];
    if (!dailyMap.has(toDateStr)) {
      dailyMap.set(toDateStr, { incomeUnits: 0, expenseUnits: 0 });
    }

    for (const row of currentRows) {
      const dateStr = row.date.toISOString().split('T')[0];
      const dayData = dailyMap.get(dateStr) ?? { incomeUnits: 0, expenseUnits: 0 };

      if (row.type === 'income') {
        dayData.incomeUnits += row.amountUnits;
      } else if (row.type === 'expense') {
        dayData.expenseUnits += row.amountUnits;
      }

      dailyMap.set(dateStr, dayData);
    }

    const dailyStats = Array.from(dailyMap.entries())
      .map(([date, data]) => ({
        date,
        income: unitsToNumber(data.incomeUnits),
        expense: unitsToNumber(data.expenseUnits),
      }))
      .sort((a, b) => a.date.localeCompare(b.date));

    const increasesCandidates: CategorySpendingChange[] = [];
    const decreasesCandidates: CategorySpendingChange[] = [];

    for (const catId of allCategoryIds) {
      const currentAmountUnits = categoryAmountMap.get(catId) ?? 0;
      const previousAmountUnits = prevExpenseCategoryMap.get(catId) ?? 0;
      const amountChangeUnits = currentAmountUnits - previousAmountUnits;
      const label = catMap.get(catId) ?? 'Uncategorized';

      let percentageChange: number | null = null;
      if (previousAmountUnits > 0) {
        percentageChange = Math.round((amountChangeUnits / previousAmountUnits) * 100 * 100) / 100;
      }

      const changeItem: CategorySpendingChange = {
        id: catId,
        label,
        currentAmount: unitsToNumber(currentAmountUnits),
        previousAmount: unitsToNumber(previousAmountUnits),
        amountChange: unitsToNumber(amountChangeUnits),
        percentageChange,
      };

      if (amountChangeUnits > 0) {
        increasesCandidates.push(changeItem);
      } else if (amountChangeUnits < 0) {
        decreasesCandidates.push(changeItem);
      }
    }

    increasesCandidates.sort((a, b) => {
      const diff = Math.abs(b.amountChange) - Math.abs(a.amountChange);
      if (diff !== 0) return diff;
      return a.label.localeCompare(b.label);
    });

    decreasesCandidates.sort((a, b) => {
      const diff = Math.abs(b.amountChange) - Math.abs(a.amountChange);
      if (diff !== 0) return diff;
      return a.label.localeCompare(b.label);
    });

    const spendingChanges: SpendingChanges = {
      increases: increasesCandidates.slice(0, 3),
      decreases: decreasesCandidates.slice(0, 3),
    };

    return {
      summary: {
        totalIncome: unitsToNumber(totalIncomeUnits),
        totalExpense: unitsToNumber(totalExpenseUnits),
        netSavings: unitsToNumber(netSavingsUnits),
        savingsRate: Math.round(savingsRate * 100) / 100,
      },
      categories: categoriesBreakdown,
      daily: dailyStats,
      spendingChanges,
    };
  }
}

export const transactionService = new TransactionService();
