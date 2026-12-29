import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { db } from '@/db';
import { categories, financialAccounts, transactions, user } from '@/db/schema';
import { queryFiltersSchema } from '@/modules/chat/chat.ai-schema';
import { handleQuery } from '@/modules/chat/handlers/query.handler';
import { handleTransferFunds } from '@/modules/chat/handlers/transfer-funds.handler';
import { financialAccountService } from '@/modules/financial-account/financial-account.service';
import { transactionService } from '@/modules/transaction/transaction.service';

async function clearDatabase() {
  await db.delete(transactions);
  await db.delete(financialAccounts);
  await db.delete(categories);
  await db.delete(user);
}

async function createUser(id = `query-user-${Date.now()}-${Math.random()}`) {
  await db.insert(user).values({ id, name: 'Query Test', email: `${id}@example.com` });
  return id;
}

async function createCategory(name: string, label: string) {
  const [cat] = await db.insert(categories).values({ name, label }).returning();
  return cat;
}

const filters = () => queryFiltersSchema.parse({});

describe('Chat financial queries', () => {
  beforeEach(clearDatabase);
  afterEach(clearDatabase);

  it('supports named, all, and unknown account balance queries', async () => {
    const userId = await createUser();
    await financialAccountService.create({
      userId,
      name: 'BCA',
      type: 'bank',
      currency: 'IDR',
      initialBalance: '100000',
    });
    await financialAccountService.create({
      userId,
      name: 'USD Wallet',
      type: 'e-wallet',
      currency: 'USD',
      initialBalance: '123.45',
    });

    const all = (await handleQuery('account_balances', filters(), userId)) as {
      accounts: Array<{ name: string; currency: string; balance: string }>;
    };
    expect(all.accounts).toHaveLength(2);
    expect(all.accounts.find(a => a.name === 'BCA')?.balance).toBe('100000');
    expect(all.accounts.find(a => a.name === 'USD Wallet')?.currency).toBe('USD');
    expect(all.accounts.find(a => a.name === 'USD Wallet')?.balance).toBe('123.45');

    const named = (await handleQuery(
      'account_balances',
      queryFiltersSchema.parse({ accountName: ' bca ' }),
      userId,
    )) as { accounts: Array<{ name: string }> };
    expect(named.accounts.map(a => a.name)).toEqual(['BCA']);

    const unknown = (await handleQuery(
      'account_balances',
      queryFiltersSchema.parse({ accountName: 'Missing' }),
      userId,
    )) as { accounts: unknown[] };
    expect(unknown.accounts).toEqual([]);
  });

  it('excludes transfer rows from income, expense, biggest, and category queries but keeps recent history', async () => {
    const userId = await createUser();
    const food = await createCategory('food-beverage', 'Makanan & Minuman');
    const transfer = await createCategory('transfer', 'Transfer');
    const wallet = await financialAccountService.create({
      userId,
      name: 'Wallet',
      type: 'cash',
      currency: 'IDR',
      initialBalance: '500000',
    });
    await financialAccountService.create({
      userId,
      name: 'Bank',
      type: 'bank',
      currency: 'IDR',
      initialBalance: '0',
    });

    await transactionService.create({
      userId,
      accountId: wallet.id,
      type: 'income',
      amount: '100000',
      currency: 'IDR',
      categoryId: food.id,
      description: 'Salary',
      date: new Date('2026-12-01T10:00:00.000Z'),
    });
    await transactionService.create({
      userId,
      accountId: wallet.id,
      type: 'expense',
      amount: '20000',
      currency: 'IDR',
      categoryId: food.id,
      description: 'Coffee',
      date: new Date('2026-12-02T10:00:00.000Z'),
    });
    await handleTransferFunds(
      {
        sourceAccount: 'Wallet',
        destinationAccount: 'Bank',
        amount: 50000,
        currency: 'IDR',
        date: '2026-12-03T10:00:00.000Z',
      },
      userId,
    );

    const totalSpent = (await handleQuery('total_spent', filters(), userId)) as {
      total: number;
      currency: string;
    };
    expect(totalSpent.total).toBe(20000);
    expect(totalSpent.currency).toBe('IDR');

    const totalIncome = (await handleQuery('total_income', filters(), userId)) as {
      total: number;
    };
    expect(totalIncome.total).toBe(100000);

    const biggest = (await handleQuery('biggest_expense', filters(), userId)) as {
      transaction: { amount: number; description: string };
    };
    expect(biggest.transaction.amount).toBe(20000);
    expect(biggest.transaction.description).toBe('Coffee');

    const breakdown = (await handleQuery('category_breakdown', filters(), userId)) as {
      breakdown: Array<{ category: string; total: number }>;
    };
    expect(breakdown.breakdown.map(item => item.category)).toEqual(['Makanan & Minuman']);
    expect(breakdown.breakdown[0].total).toBe(120000);

    const typedCount = (await handleQuery(
      'transaction_count',
      queryFiltersSchema.parse({ type: 'expense' }),
      userId,
    )) as { count: number };
    expect(typedCount.count).toBe(1);

    const allCount = (await handleQuery('transaction_count', filters(), userId)) as {
      count: number;
    };
    expect(allCount.count).toBe(4);

    const recent = (await handleQuery('recent_transactions', filters(), userId)) as {
      transactions: Array<{ description: string }>;
    };
    expect(recent.transactions.length).toBe(4);
    expect(recent.transactions.some(tx => tx.description.startsWith('Transfer to '))).toBe(true);
    expect(transfer.label).toBe('Transfer');
  });

  it('filters by currency and infers account currency without mixing currencies', async () => {
    const userId = await createUser();
    const food = await createCategory('food-beverage', 'Makanan & Minuman');
    const idrAccount = await financialAccountService.create({
      userId,
      name: 'IDR Cash',
      type: 'cash',
      currency: 'IDR',
      initialBalance: '100000',
    });
    const usdAccount = await financialAccountService.create({
      userId,
      name: 'USD Wallet',
      type: 'e-wallet',
      currency: 'USD',
      initialBalance: '1000',
    });

    await transactionService.create({
      userId,
      accountId: idrAccount.id,
      type: 'expense',
      amount: '20000',
      currency: 'IDR',
      categoryId: food.id,
      description: 'IDR coffee',
      date: new Date(),
    });
    await transactionService.create({
      userId,
      accountId: usdAccount.id,
      type: 'expense',
      amount: '5',
      currency: 'USD',
      categoryId: food.id,
      description: 'USD coffee',
      date: new Date(),
    });

    const defaultIdr = (await handleQuery('total_spent', filters(), userId)) as {
      total: number;
      currency: string;
    };
    expect(defaultIdr).toEqual({ total: 20000, currency: 'IDR' });

    const explicitUsd = (await handleQuery(
      'total_spent',
      queryFiltersSchema.parse({ currency: 'usd' }),
      userId,
    )) as { total: number; currency: string };
    expect(explicitUsd).toEqual({ total: 5, currency: 'USD' });

    const inferredUsd = (await handleQuery(
      'total_spent',
      queryFiltersSchema.parse({ accountName: 'USD Wallet' }),
      userId,
    )) as { total: number; currency: string };
    expect(inferredUsd).toEqual({ total: 5, currency: 'USD' });
  });

  it('does not expose another user account through account filters', async () => {
    const userId = await createUser();
    const otherUserId = await createUser(`other-${Date.now()}`);
    const food = await createCategory('food-beverage', 'Makanan & Minuman');
    const otherAccount = await financialAccountService.create({
      userId: otherUserId,
      name: 'Secret',
      type: 'bank',
      currency: 'IDR',
      initialBalance: '999',
    });
    await transactionService.create({
      userId: otherUserId,
      accountId: otherAccount.id,
      type: 'expense',
      amount: '100',
      currency: 'IDR',
      categoryId: food.id,
      description: 'Private',
      date: new Date(),
    });

    const result = (await handleQuery(
      'total_spent',
      queryFiltersSchema.parse({ accountName: 'Secret' }),
      userId,
    )) as { total: number };
    expect(result.total).toBe(0);
    const balances = (await handleQuery(
      'account_balances',
      queryFiltersSchema.parse({ accountName: 'Secret' }),
      userId,
    )) as { accounts: unknown[] };
    expect(balances.accounts).toEqual([]);
  });

  it('rejects invalid currency filters in the tool schema', () => {
    expect(queryFiltersSchema.safeParse({ currency: 'US' }).success).toBe(false);
    expect(queryFiltersSchema.safeParse({ currency: 'usd' }).success).toBe(true);
  });
});
