import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { app } from '@/app';
import { db } from '@/db';
import {
  account,
  categories,
  financialAccounts,
  session,
  transactions,
  user,
  verification,
} from '@/db/schema';
import { parseMoneyToUnits } from '@/lib/money';
import { auth } from '@/modules/auth';

async function clearDatabase(): Promise<void> {
  await db.delete(transactions);
  await db.delete(financialAccounts);
  await db.delete(session);
  await db.delete(account);
  await db.delete(verification);
  await db.delete(user);
}

async function getAuthCookies(email: string): Promise<string> {
  const res = await auth.handler(
    new Request('http://localhost/api/sign-up/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: 'password123', name: 'TX Test' }),
    }),
  );
  return res.headers.getSetCookie().join('; ');
}

async function createAccount(cookies: string, name: string): Promise<{ id: string }> {
  const res = await app.handle(
    new Request('http://localhost/api/financial-accounts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookies },
      body: JSON.stringify({ name, type: 'bank', initialBalance: 1000000 }),
    }),
  );
  return ((await res.json()) as { data: { id: string } }).data;
}

async function createTransaction(
  cookies: string,
  data: Record<string, unknown>,
): Promise<{ id: string; amount: number; accountId: string }> {
  // Insert via direct DB since the chat endpoint needs a mock LLM server
  // Instead, use the PATCH/GET test approach — create via direct insert
  let cat = await db.query.categories.findFirst({
    where: (c, { eq }) => eq(c.name, 'coffee'),
  });
  if (!cat) {
    const [newCat] = await db
      .insert(categories)
      .values({ name: 'coffee', label: 'Coffee' })
      .returning();
    cat = newCat;
  }
  const sessionRes = await app.handle(
    new Request('http://localhost/api/financial-accounts', {
      headers: { Cookie: cookies },
    }),
  );
  const accounts = ((await sessionRes.json()) as { data: Array<{ id: string }> }).data;
  const accountId = data.accountId ?? accounts[0]?.id ?? null;

  // We need the userId - get it from a whoami-like call
  const whoami = await auth.handler(
    new Request('http://localhost/api/get-session', {
      headers: { Cookie: cookies },
    }),
  );
  const sessionData = (await whoami.json()) as { user: { id: string } };
  const userId = sessionData.user.id;

  const amount = (data.amount as number) ?? 25000;
  const [row] = await db
    .insert(transactions)
    .values({
      userId,
      accountId: accountId as string,
      type: (data.type as 'expense' | 'income') ?? 'expense',
      kind: (data.kind as 'regular' | 'transfer') ?? 'regular',
      amount: amount.toString(),
      amountUnits: parseMoneyToUnits(amount),
      currency: (data.currency as string) ?? 'IDR',
      categoryId: (data.categoryId as number) ?? cat?.id ?? 0,
      description: (data.description as string) ?? 'Test coffee',
      date: data.date
        ? data.date instanceof Date
          ? data.date
          : new Date(data.date as string)
        : new Date(),
    })
    .returning();

  return { id: row.id, amount: Number(row.amount), accountId: row.accountId as string };
}

describe('Transactions API', () => {
  beforeEach(clearDatabase);
  afterEach(clearDatabase);

  it('lists transactions with pagination', async () => {
    const cookies = await getAuthCookies(`tx-list-${Date.now()}@example.com`);
    const acct = await createAccount(cookies, 'TestBank');

    // Create 3 transactions
    await createTransaction(cookies, { accountId: acct.id, description: 'Coffee 1' });
    await createTransaction(cookies, { accountId: acct.id, description: 'Coffee 2' });
    await createTransaction(cookies, { accountId: acct.id, description: 'Coffee 3' });

    const response = await app.handle(
      new Request('http://localhost/api/transactions?limit=2&page=1', {
        headers: { Cookie: cookies },
      }),
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      data: unknown[];
      meta: {
        total: number;
        page: number;
        limit: number;
        totalPages: number;
        summary: {
          totalIncome: number;
          totalExpense: number;
          netCashflow: number;
        };
      };
    };
    expect(body.data).toHaveLength(2);
    expect(body.meta.total).toBe(3);
    expect(body.meta.page).toBe(1);
    expect(body.meta.limit).toBe(2);
    expect(body.meta.totalPages).toBe(2);
    expect(body.meta.summary).toBeDefined();
    expect(body.meta.summary.totalExpense).toBe(75000);
    expect(body.meta.summary.totalIncome).toBe(0);
    expect(body.meta.summary.netCashflow).toBe(-75000);
  });

  it('filters transactions by search query', async () => {
    const cookies = await getAuthCookies(`tx-search-${Date.now()}@example.com`);
    const acct = await createAccount(cookies, 'SearchBank');

    await createTransaction(cookies, {
      accountId: acct.id,
      description: 'Morning Vanilla Latte',
    });
    await createTransaction(cookies, {
      accountId: acct.id,
      description: 'Groceries supermarket',
    });

    const response = await app.handle(
      new Request('http://localhost/api/transactions?search=latte', {
        headers: { Cookie: cookies },
      }),
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      data: Array<{ description: string }>;
      meta: { total: number };
    };
    expect(body.data).toHaveLength(1);
    expect(body.data[0].description).toBe('Morning Vanilla Latte');
    expect(body.meta.total).toBe(1);
  });

  it('filters transactions by minAmount and maxAmount', async () => {
    const cookies = await getAuthCookies(`tx-amt-${Date.now()}@example.com`);
    const acct = await createAccount(cookies, 'AmtBank');

    await createTransaction(cookies, {
      accountId: acct.id,
      amount: 15000,
      description: 'Small snack',
    });
    await createTransaction(cookies, {
      accountId: acct.id,
      amount: 75000,
      description: 'Dinner',
    });
    await createTransaction(cookies, {
      accountId: acct.id,
      amount: 300000,
      description: 'Fancy dinner',
    });

    const response = await app.handle(
      new Request('http://localhost/api/transactions?minAmount=50000&maxAmount=100000', {
        headers: { Cookie: cookies },
      }),
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      data: Array<{ description: string; amount: number }>;
      meta: { total: number };
    };
    expect(body.data).toHaveLength(1);
    expect(body.data[0].description).toBe('Dinner');
    expect(body.data[0].amount).toBe(75000);
    expect(body.meta.total).toBe(1);
  });

  it('sorts transactions numerically by amount', async () => {
    const cookies = await getAuthCookies(`tx-sort-${Date.now()}@example.com`);
    const acct = await createAccount(cookies, 'SortBank');

    // If sorted lexicographically as strings, "25000" > "100000"
    await createTransaction(cookies, {
      accountId: acct.id,
      amount: 25000,
      description: 'Mid amount',
    });
    await createTransaction(cookies, {
      accountId: acct.id,
      amount: 100000,
      description: 'High amount',
    });
    await createTransaction(cookies, {
      accountId: acct.id,
      amount: 5000,
      description: 'Low amount',
    });

    const descRes = await app.handle(
      new Request('http://localhost/api/transactions?sort=amount&order=desc', {
        headers: { Cookie: cookies },
      }),
    );
    expect(descRes.status).toBe(200);
    const descBody = (await descRes.json()) as {
      data: Array<{ amount: number }>;
    };
    expect(descBody.data.map(d => d.amount)).toEqual([100000, 25000, 5000]);

    const ascRes = await app.handle(
      new Request('http://localhost/api/transactions?sort=amount&order=asc', {
        headers: { Cookie: cookies },
      }),
    );
    expect(ascRes.status).toBe(200);
    const ascBody = (await ascRes.json()) as {
      data: Array<{ amount: number }>;
    };
    expect(ascBody.data.map(d => d.amount)).toEqual([5000, 25000, 100000]);
  });
  it('filters transactions by type', async () => {
    const cookies = await getAuthCookies(`tx-filter-${Date.now()}@example.com`);
    const acct = await createAccount(cookies, 'TestBank');

    await createTransaction(cookies, {
      accountId: acct.id,
      type: 'expense',
      description: 'Coffee',
    });
    await createTransaction(cookies, {
      accountId: acct.id,
      type: 'income',
      description: 'Salary',
      amount: 1000000,
    });

    const response = await app.handle(
      new Request('http://localhost/api/transactions?type=income', {
        headers: { Cookie: cookies },
      }),
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: Array<{ type: string }> };
    expect(body.data).toHaveLength(1);
    expect(body.data[0].type).toBe('income');
  });

  it('gets a single transaction by id', async () => {
    const cookies = await getAuthCookies(`tx-get-${Date.now()}@example.com`);
    const acct = await createAccount(cookies, 'TestBank');
    const tx = await createTransaction(cookies, { accountId: acct.id });

    const response = await app.handle(
      new Request(`http://localhost/api/transactions/${tx.id}`, {
        headers: { Cookie: cookies },
      }),
    );
    const body = (await response.json()) as { data: { id: string; amount: number } };
    expect(body.data.id).toBe(tx.id);
    expect(body.data.amount).toBe(25000);
  });

  it('updates a transaction and adjusts account balance', async () => {
    const cookies = await getAuthCookies(`tx-update-${Date.now()}@example.com`);
    const acct = await createAccount(cookies, 'TestBank');
    const tx = await createTransaction(cookies, {
      accountId: acct.id,
      amount: 25000,
    });

    const response = await app.handle(
      new Request(`http://localhost/api/transactions/${tx.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: cookies },
        body: JSON.stringify({ amount: 50000, description: 'Updated coffee' }),
      }),
    );
    expect(response.status).toBe(200);
    const resJson = await response.json();
    expect(resJson).toBeDefined();
    const body = resJson as { data: { amount: number; description: string } };
    expect(body.data.amount).toBe(50000);
    expect(body.data.description).toBe('Updated coffee');

    const acctRes = await app.handle(
      new Request('http://localhost/api/financial-accounts', {
        headers: { Cookie: cookies },
      }),
    );
    const acctJson = await acctRes.json();
    const acctData = acctJson as { data: Array<{ id: string; balance: number }> };
    const updatedAcct = acctData.data.find(a => a.id === acct.id);
    // initial was 1,000,000; old expense was 25,000, new expense is 50,000
    // oldDelta = +25,000, newDelta = -50,000 => balance should be 975,000
    expect(updatedAcct?.balance).toBe(975000);
  });

  it('updates only description without changing amount or balance', async () => {
    const cookies = await getAuthCookies(`tx-update-desc-${Date.now()}@example.com`);
    const acct = await createAccount(cookies, 'TestBank');
    const tx = await createTransaction(cookies, {
      accountId: acct.id,
      amount: 25000,
    });

    const response = await app.handle(
      new Request(`http://localhost/api/transactions/${tx.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: cookies },
        body: JSON.stringify({ description: 'Only description updated' }),
      }),
    );
    expect(response.status).toBe(200);
    const resJson = await response.json();
    const body = resJson as { data: { amount: number; description: string } };
    expect(body.data.amount).toBe(25000);
    expect(body.data.description).toBe('Only description updated');
  });

  it('updates only amount', async () => {
    const cookies = await getAuthCookies(`tx-update-amt-${Date.now()}@example.com`);
    const acct = await createAccount(cookies, 'TestBank');
    const tx = await createTransaction(cookies, {
      accountId: acct.id,
      amount: 25000,
    });

    const response = await app.handle(
      new Request(`http://localhost/api/transactions/${tx.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: cookies },
        body: JSON.stringify({ amount: 75000 }),
      }),
    );
    expect(response.status).toBe(200);
    const resJson = await response.json();
    const body = resJson as { data: { amount: number; description: string } };
    expect(body.data.amount).toBe(75000);
  });

  it('updates transaction with date and categoryId', async () => {
    const cookies = await getAuthCookies(`tx-update-date-${Date.now()}@example.com`);
    const acct = await createAccount(cookies, 'TestBank');
    const tx = await createTransaction(cookies, {
      accountId: acct.id,
      amount: 25000,
    });

    const newDate = '2026-09-25T10:00:00.000Z';
    const response = await app.handle(
      new Request(`http://localhost/api/transactions/${tx.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: cookies },
        body: JSON.stringify({ date: newDate }),
      }),
    );
    expect(response.status).toBe(200);
    const resJson = await response.json();
    const body = resJson as { data: { date: string } };
    expect(body.data.date).toBe(new Date(newDate).toISOString());
  });

  it('updates transaction moving from one account to another', async () => {
    const cookies = await getAuthCookies(`tx-update-accts-${Date.now()}@example.com`);
    const acct1 = await createAccount(cookies, 'Bank1');
    const acct2 = await createAccount(cookies, 'Bank2');
    const tx = await createTransaction(cookies, {
      accountId: acct1.id,
      amount: 25000,
      type: 'expense',
    });

    const response = await app.handle(
      new Request(`http://localhost/api/transactions/${tx.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: cookies },
        body: JSON.stringify({ accountId: acct2.id }),
      }),
    );
    expect(response.status).toBe(200);
    const resJson = await response.json();
    const body = resJson as { data: { accountId: string } };
    expect(body.data.accountId).toBe(acct2.id);
  });

  it('updates transaction created without account (accountId null)', async () => {
    const cookies = await getAuthCookies(`tx-no-acct-${Date.now()}@example.com`);
    const whoami = await auth.handler(
      new Request('http://localhost/api/get-session', {
        headers: { Cookie: cookies },
      }),
    );
    const sessionData = (await whoami.json()) as { user: { id: string } };
    const userId = sessionData.user.id;
    let cat = await db.query.categories.findFirst({
      where: (c, { eq }) => eq(c.name, 'coffee'),
    });
    if (!cat) {
      const [newCat] = await db
        .insert(categories)
        .values({ name: 'coffee', label: 'Coffee' })
        .returning();
      cat = newCat;
    }
    const [row] = await db
      .insert(transactions)
      .values({
        userId,
        accountId: null,
        type: 'expense',
        amount: '25000',
        amountUnits: parseMoneyToUnits('25000'),
        currency: 'IDR',
        categoryId: cat.id,
        description: 'No account coffee',
        date: new Date(),
      })
      .returning();

    const response = await app.handle(
      new Request(`http://localhost/api/transactions/${row.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: cookies },
        body: JSON.stringify({ amount: 30000, description: 'Updated no account' }),
      }),
    );
    expect(response.status).toBe(200);
    const resJson = await response.json();
    const body = resJson as {
      data: { amount: number; description: string; accountId: string | null };
    };
    expect(body.data.amount).toBe(30000);
    expect(body.data.description).toBe('Updated no account');
    expect(body.data.accountId).toBeNull();
  });

  it('unlinks an account from a transaction and refunds balance', async () => {
    const cookies = await getAuthCookies(`tx-unlink-${Date.now()}@example.com`);
    const acct = await createAccount(cookies, 'TestBank');
    const tx = await createTransaction(cookies, {
      accountId: acct.id,
      amount: 25000,
      type: 'expense',
    });

    const response = await app.handle(
      new Request(`http://localhost/api/transactions/${tx.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: cookies },
        body: JSON.stringify({ accountId: null }),
      }),
    );
    expect(response.status).toBe(200);
    const resJson = await response.json();
    const body = resJson as { data: { accountId: string | null } };
    expect(body.data.accountId).toBeNull();

    // Balance should be refunded by +25,000 (from 1,000,000 to 1,025,000)
    const acctRes = await app.handle(
      new Request('http://localhost/api/financial-accounts', {
        headers: { Cookie: cookies },
      }),
    );
    const acctJson = await acctRes.json();
    const acctData = acctJson as { data: Array<{ id: string; balance: number }> };
    const updatedAcct = acctData.data.find(a => a.id === acct.id);
    expect(updatedAcct?.balance).toBe(1025000);
  });

  it('updates transaction type from expense to income and adjusts balance', async () => {
    const cookies = await getAuthCookies(`tx-flip-${Date.now()}@example.com`);
    const acct = await createAccount(cookies, 'TestBank');
    const tx = await createTransaction(cookies, {
      accountId: acct.id,
      amount: 25000,
      type: 'expense',
    });

    const response = await app.handle(
      new Request(`http://localhost/api/transactions/${tx.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: cookies },
        body: JSON.stringify({ type: 'income' }),
      }),
    );
    expect(response.status).toBe(200);
    const resJson = await response.json();
    const body = resJson as { data: { type: string } };
    expect(body.data.type).toBe('income');

    // Initial was 1,000,000. Old expense was -25,000 impact. New income is +25,000 impact.
    // Net delta = +25,000 - (-25,000) = +50,000. Balance becomes 1,050,000.
    const acctRes = await app.handle(
      new Request('http://localhost/api/financial-accounts', {
        headers: { Cookie: cookies },
      }),
    );
    const acctJson = await acctRes.json();
    const acctData = acctJson as { data: Array<{ id: string; balance: number }> };
    const updatedAcct = acctData.data.find(a => a.id === acct.id);
    expect(updatedAcct?.balance).toBe(1050000);
  });

  it('returns 404 when updating with non-existent accountId', async () => {
    const cookies = await getAuthCookies(`tx-bad-acct-${Date.now()}@example.com`);
    const acct = await createAccount(cookies, 'TestBank');
    const tx = await createTransaction(cookies, {
      accountId: acct.id,
      amount: 25000,
    });

    const response = await app.handle(
      new Request(`http://localhost/api/transactions/${tx.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: cookies },
        body: JSON.stringify({ accountId: '00000000-0000-0000-0000-000000000000' }),
      }),
    );
    expect(response.status).toBe(404);
  });

  it('returns 404 when updating with non-existent categoryId', async () => {
    const cookies = await getAuthCookies(`tx-bad-cat-${Date.now()}@example.com`);
    const acct = await createAccount(cookies, 'TestBank');
    const tx = await createTransaction(cookies, {
      accountId: acct.id,
      amount: 25000,
    });

    const response = await app.handle(
      new Request(`http://localhost/api/transactions/${tx.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: cookies },
        body: JSON.stringify({ categoryId: 999999 }),
      }),
    );
    expect(response.status).toBe(404);
  });

  it('returns 400 when updating with invalid date format', async () => {
    const cookies = await getAuthCookies(`tx-bad-date-${Date.now()}@example.com`);
    const acct = await createAccount(cookies, 'TestBank');
    const tx = await createTransaction(cookies, {
      accountId: acct.id,
      amount: 25000,
    });

    const response = await app.handle(
      new Request(`http://localhost/api/transactions/${tx.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: cookies },
        body: JSON.stringify({ date: 'not-a-valid-date' }),
      }),
    );
    expect(response.status).toBe(400);
  });

  it('deletes a transaction', async () => {
    const cookies = await getAuthCookies(`tx-del-${Date.now()}@example.com`);
    const acct = await createAccount(cookies, 'TestBank');
    const tx = await createTransaction(cookies, { accountId: acct.id });

    const delRes = await app.handle(
      new Request(`http://localhost/api/transactions/${tx.id}`, {
        method: 'DELETE',
        headers: { Cookie: cookies },
      }),
    );
    expect(delRes.status).toBe(204);

    // Verify it's gone
    const getRes = await app.handle(
      new Request(`http://localhost/api/transactions/${tx.id}`, {
        headers: { Cookie: cookies },
      }),
    );
    expect(getRes.status).toBe(404);
  });

  it('returns 404 for non-existent transaction', async () => {
    const cookies = await getAuthCookies(`tx-404-${Date.now()}@example.com`);

    const response = await app.handle(
      new Request('http://localhost/api/transactions/00000000-0000-0000-0000-000000000000', {
        headers: { Cookie: cookies },
      }),
    );
    expect(response.status).toBe(404);
  });

  it('returns 401 without auth', async () => {
    const response = await app.handle(new Request('http://localhost/api/transactions'));
    expect(response.status).toBe(401);
  });

  it('fetches transaction stats successfully', async () => {
    const cookies = await getAuthCookies(`tx-stats-${Date.now()}@example.com`);
    const acct = await createAccount(cookies, 'StatsBank');

    // Create 1 income and 2 expense transactions
    await createTransaction(cookies, {
      type: 'income',
      amount: 150000,
      description: 'Monthly salary',
      accountId: acct.id,
    });

    await createTransaction(cookies, {
      type: 'expense',
      amount: 30000,
      description: 'Coffee',
      accountId: acct.id,
    });

    await createTransaction(cookies, {
      type: 'expense',
      amount: 20000,
      description: 'Snacks',
      accountId: acct.id,
    });

    const response = await app.handle(
      new Request('http://localhost/api/transactions/stats', {
        headers: { Cookie: cookies },
      }),
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      data: {
        summary: {
          totalIncome: number;
          totalExpense: number;
          netSavings: number;
          savingsRate: number;
        };
        categories: Array<{
          label: string;
          amount: number;
          percentage: number;
        }>;
        daily: Array<{
          date: string;
          income: number;
          expense: number;
        }>;
      };
    };

    expect(body.data.summary.totalIncome).toBe(150000);
    expect(body.data.summary.totalExpense).toBe(50000);
    expect(body.data.summary.netSavings).toBe(100000);
    expect(body.data.summary.savingsRate).toBe(66.67); // 100000 / 150000 * 100

    expect(body.data.categories.length).toBeGreaterThan(0);
    expect(body.data.categories[0].amount).toBe(50000);
    expect(body.data.categories[0].percentage).toBe(100);

    expect(body.data.daily.length).toBeGreaterThan(0);
    const todayStr = new Date().toISOString().split('T')[0];
    const todayData = body.data.daily.find(d => d.date === todayStr);
    expect(todayData).toBeDefined();
    expect(todayData?.income).toBe(150000);
    expect(todayData?.expense).toBe(50000);
  });

  it('calculates spending changes across equal-length adjacent windows with deltas and percentages', async () => {
    const cookies = await getAuthCookies(`spending-adj-${Date.now()}@example.com`);
    const acct = await createAccount(cookies, 'AdjBank');

    const [catFood] = await db
      .insert(categories)
      .values({ name: `food-${Date.now()}`, label: 'Food' })
      .returning();
    const [catTransport] = await db
      .insert(categories)
      .values({ name: `transport-${Date.now()}`, label: 'Transport' })
      .returning();

    // Current range: 2026-05-10 to 2026-05-16 (7 days)
    // Previous range: 2026-05-03 to 2026-05-09 (7 days)

    // Food: 100k previous (May 5), 250k current (May 12) -> +150k (+150%)
    await createTransaction(cookies, {
      type: 'expense',
      amount: 100000,
      categoryId: catFood.id,
      date: '2026-05-05T12:00:00.000Z',
      accountId: acct.id,
    });
    await createTransaction(cookies, {
      type: 'expense',
      amount: 250000,
      categoryId: catFood.id,
      date: '2026-05-12T12:00:00.000Z',
      accountId: acct.id,
    });

    // Transport: 80k previous (May 7), 20k current (May 14) -> -60k (-75%)
    await createTransaction(cookies, {
      type: 'expense',
      amount: 80000,
      categoryId: catTransport.id,
      date: '2026-05-07T12:00:00.000Z',
      accountId: acct.id,
    });
    await createTransaction(cookies, {
      type: 'expense',
      amount: 20000,
      categoryId: catTransport.id,
      date: '2026-05-14T12:00:00.000Z',
      accountId: acct.id,
    });

    // Out of bounds: May 2 (before previous) and May 17 (after current)
    await createTransaction(cookies, {
      type: 'expense',
      amount: 500000,
      categoryId: catFood.id,
      date: '2026-05-02T12:00:00.000Z',
      accountId: acct.id,
    });
    await createTransaction(cookies, {
      type: 'expense',
      amount: 500000,
      categoryId: catFood.id,
      date: '2026-05-17T12:00:00.000Z',
      accountId: acct.id,
    });

    const res = await app.handle(
      new Request('http://localhost/api/transactions/stats?from=2026-05-10&to=2026-05-16', {
        headers: { Cookie: cookies },
      }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      data: {
        spendingChanges: {
          increases: Array<{
            id: number | null;
            label: string;
            currentAmount: number;
            previousAmount: number;
            amountChange: number;
            percentageChange: number | null;
          }>;
          decreases: Array<{
            id: number | null;
            label: string;
            currentAmount: number;
            previousAmount: number;
            amountChange: number;
            percentageChange: number | null;
          }>;
        };
      };
    };

    expect(body.data.spendingChanges.increases).toHaveLength(1);
    expect(body.data.spendingChanges.increases[0]).toEqual({
      id: catFood.id,
      label: 'Food',
      currentAmount: 250000,
      previousAmount: 100000,
      amountChange: 150000,
      percentageChange: 150,
    });

    expect(body.data.spendingChanges.decreases).toHaveLength(1);
    expect(body.data.spendingChanges.decreases[0]).toEqual({
      id: catTransport.id,
      label: 'Transport',
      currentAmount: 20000,
      previousAmount: 80000,
      amountChange: -60000,
      percentageChange: -75,
    });
  });

  it('handles union of categories across periods and null percentage for zero baseline', async () => {
    const cookies = await getAuthCookies(`spending-union-${Date.now()}@example.com`);
    const acct = await createAccount(cookies, 'UnionBank');

    const [catNew] = await db
      .insert(categories)
      .values({ name: `gym-${Date.now()}`, label: 'Gym' })
      .returning();
    const [catDropped] = await db
      .insert(categories)
      .values({ name: `sub-${Date.now()}`, label: 'Subscription' })
      .returning();

    // Current: 2026-06-01 to 2026-06-07 (7 days)
    // Previous: 2026-05-25 to 2026-05-31 (7 days)

    // Gym: 0 in previous, 200k in current -> New category (null percentage)
    await createTransaction(cookies, {
      type: 'expense',
      amount: 200000,
      categoryId: catNew.id,
      date: '2026-06-03T10:00:00.000Z',
      accountId: acct.id,
    });

    // Subscription: 150k in previous, 0 in current -> -100%
    await createTransaction(cookies, {
      type: 'expense',
      amount: 150000,
      categoryId: catDropped.id,
      date: '2026-05-28T10:00:00.000Z',
      accountId: acct.id,
    });

    const res = await app.handle(
      new Request('http://localhost/api/transactions/stats?from=2026-06-01&to=2026-06-07', {
        headers: { Cookie: cookies },
      }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      data: {
        spendingChanges: {
          increases: Array<{
            id: number | null;
            label: string;
            currentAmount: number;
            previousAmount: number;
            amountChange: number;
            percentageChange: number | null;
          }>;
          decreases: Array<{
            id: number | null;
            label: string;
            currentAmount: number;
            previousAmount: number;
            amountChange: number;
            percentageChange: number | null;
          }>;
        };
      };
    };

    expect(body.data.spendingChanges.increases[0]).toEqual({
      id: catNew.id,
      label: 'Gym',
      currentAmount: 200000,
      previousAmount: 0,
      amountChange: 200000,
      percentageChange: null,
    });

    expect(body.data.spendingChanges.decreases[0]).toEqual({
      id: catDropped.id,
      label: 'Subscription',
      currentAmount: 0,
      previousAmount: 150000,
      amountChange: -150000,
      percentageChange: -100,
    });
  });

  it('ranks by absolute amount change, enforces tie-breaking by label, and caps at 3 items', async () => {
    const cookies = await getAuthCookies(`spending-rank-${Date.now()}@example.com`);
    const acct = await createAccount(cookies, 'RankBank');

    // 4 increase categories
    const [incA] = await db
      .insert(categories)
      .values({ name: `alpha-${Date.now()}`, label: 'Alpha' })
      .returning();
    const [incB] = await db
      .insert(categories)
      .values({ name: `beta-${Date.now()}`, label: 'Beta' })
      .returning();
    const [incC] = await db
      .insert(categories)
      .values({ name: `gamma-${Date.now()}`, label: 'Gamma' })
      .returning();
    const [incD] = await db
      .insert(categories)
      .values({ name: `delta-${Date.now()}`, label: 'Delta' })
      .returning();

    // Current: 2026-07-08 to 2026-07-14 (7 days)
    // Previous: 2026-07-01 to 2026-07-07 (7 days)

    // Gamma: +100k (10k -> 110k) [Rank 1]
    await createTransaction(cookies, {
      type: 'expense',
      amount: 10000,
      categoryId: incC.id,
      date: '2026-07-03T10:00:00.000Z',
      accountId: acct.id,
    });
    await createTransaction(cookies, {
      type: 'expense',
      amount: 110000,
      categoryId: incC.id,
      date: '2026-07-10T10:00:00.000Z',
      accountId: acct.id,
    });

    // Alpha: +50k (10k -> 60k) [Rank 2, tie with Beta, Alpha < Beta]
    await createTransaction(cookies, {
      type: 'expense',
      amount: 10000,
      categoryId: incA.id,
      date: '2026-07-03T10:00:00.000Z',
      accountId: acct.id,
    });
    await createTransaction(cookies, {
      type: 'expense',
      amount: 60000,
      categoryId: incA.id,
      date: '2026-07-10T10:00:00.000Z',
      accountId: acct.id,
    });

    // Beta: +50k (10k -> 60k) [Rank 3, tie with Alpha, Beta > Alpha]
    await createTransaction(cookies, {
      type: 'expense',
      amount: 10000,
      categoryId: incB.id,
      date: '2026-07-03T10:00:00.000Z',
      accountId: acct.id,
    });
    await createTransaction(cookies, {
      type: 'expense',
      amount: 60000,
      categoryId: incB.id,
      date: '2026-07-10T10:00:00.000Z',
      accountId: acct.id,
    });

    // Delta: +20k (10k -> 30k) [Rank 4, should be capped out]
    await createTransaction(cookies, {
      type: 'expense',
      amount: 10000,
      categoryId: incD.id,
      date: '2026-07-03T10:00:00.000Z',
      accountId: acct.id,
    });
    await createTransaction(cookies, {
      type: 'expense',
      amount: 30000,
      categoryId: incD.id,
      date: '2026-07-10T10:00:00.000Z',
      accountId: acct.id,
    });

    const res = await app.handle(
      new Request('http://localhost/api/transactions/stats?from=2026-07-08&to=2026-07-14', {
        headers: { Cookie: cookies },
      }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      data: {
        spendingChanges: {
          increases: Array<{ label: string; amountChange: number }>;
        };
      };
    };

    expect(body.data.spendingChanges.increases).toHaveLength(3);
    expect(body.data.spendingChanges.increases[0].label).toBe('Gamma');
    expect(body.data.spendingChanges.increases[0].amountChange).toBe(100000);
    expect(body.data.spendingChanges.increases[1].label).toBe('Alpha');
    expect(body.data.spendingChanges.increases[1].amountChange).toBe(50000);
    expect(body.data.spendingChanges.increases[2].label).toBe('Beta');
    expect(body.data.spendingChanges.increases[2].amountChange).toBe(50000);
  });

  it('filters spending changes by account and ignores income transactions', async () => {
    const cookies = await getAuthCookies(`spending-acct-${Date.now()}@example.com`);
    const acct1 = await createAccount(cookies, 'Acct1');
    const acct2 = await createAccount(cookies, 'Acct2');

    const [cat] = await db
      .insert(categories)
      .values({ name: `books-${Date.now()}`, label: 'Books' })
      .returning();

    // Current: 2026-08-10 to 2026-08-16
    // Acct1: Expense 40k in current, 0 in previous -> +40k
    await createTransaction(cookies, {
      type: 'expense',
      amount: 40000,
      categoryId: cat.id,
      date: '2026-08-12T10:00:00.000Z',
      accountId: acct1.id,
    });
    // Acct1: Income 100k in current -> MUST be ignored
    await createTransaction(cookies, {
      type: 'income',
      amount: 100000,
      categoryId: cat.id,
      date: '2026-08-12T10:00:00.000Z',
      accountId: acct1.id,
    });
    // Acct2: Expense 200k in current -> MUST be ignored when filtered to Acct1
    await createTransaction(cookies, {
      type: 'expense',
      amount: 200000,
      categoryId: cat.id,
      date: '2026-08-12T10:00:00.000Z',
      accountId: acct2.id,
    });

    const res = await app.handle(
      new Request(
        `http://localhost/api/transactions/stats?from=2026-08-10&to=2026-08-16&accountId=${acct1.id}`,
        { headers: { Cookie: cookies } },
      ),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      data: {
        spendingChanges: {
          increases: Array<{ label: string; currentAmount: number; amountChange: number }>;
        };
      };
    };

    expect(body.data.spendingChanges.increases).toHaveLength(1);
    expect(body.data.spendingChanges.increases[0].currentAmount).toBe(40000);
    expect(body.data.spendingChanges.increases[0].amountChange).toBe(40000);
  });

  it('returns empty increases and decreases when no expenses or unchanged spending', async () => {
    const cookies = await getAuthCookies(`spending-unchanged-${Date.now()}@example.com`);
    const acct = await createAccount(cookies, 'EmptyBank');

    // Case A: No expenses at all
    const resEmpty = await app.handle(
      new Request('http://localhost/api/transactions/stats?from=2026-09-01&to=2026-09-07', {
        headers: { Cookie: cookies },
      }),
    );
    const bodyEmpty = (await resEmpty.json()) as {
      data: { spendingChanges: { increases: unknown[]; decreases: unknown[] } };
    };
    expect(bodyEmpty.data.spendingChanges.increases).toEqual([]);
    expect(bodyEmpty.data.spendingChanges.decreases).toEqual([]);

    // Case B: Category spending is identical in both periods (amountChange === 0)
    const [cat] = await db
      .insert(categories)
      .values({ name: `same-${Date.now()}`, label: 'Same' })
      .returning();

    await createTransaction(cookies, {
      type: 'expense',
      amount: 50000,
      categoryId: cat.id,
      date: '2026-08-28T10:00:00.000Z', // Previous: 2026-08-25 to 2026-08-31
      accountId: acct.id,
    });
    await createTransaction(cookies, {
      type: 'expense',
      amount: 50000,
      categoryId: cat.id,
      date: '2026-09-03T10:00:00.000Z', // Current: 2026-09-01 to 2026-09-07
      accountId: acct.id,
    });

    const resSame = await app.handle(
      new Request('http://localhost/api/transactions/stats?from=2026-09-01&to=2026-09-07', {
        headers: { Cookie: cookies },
      }),
    );
    const bodySame = (await resSame.json()) as {
      data: { spendingChanges: { increases: unknown[]; decreases: unknown[] } };
    };
    expect(bodySame.data.spendingChanges.increases).toEqual([]);
    expect(bodySame.data.spendingChanges.decreases).toEqual([]);
  });

  it('keeps fractional create, update, and delete exact on the linked account', async () => {
    const cookies = await getAuthCookies(`tx-fractional-${Date.now()}@example.com`);
    const [cat] = await db
      .insert(categories)
      .values({ name: `fractional-${Date.now()}`, label: 'Fractional' })
      .returning();
    const accountRes = await app.handle(
      new Request('http://localhost/api/financial-accounts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookies },
        body: JSON.stringify({
          name: 'FractionalBank',
          type: 'bank',
          initialBalance: 10.3,
        }),
      }),
    );
    const account = ((await accountRes.json()) as { data: { id: string; balance: number } }).data;
    expect(account.balance).toBe(10.3);

    const createRes = await app.handle(
      new Request('http://localhost/api/transactions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookies },
        body: JSON.stringify({
          type: 'expense',
          amount: 0.1,
          currency: 'IDR',
          categoryId: cat.id,
          description: 'Fractional coffee',
          date: '2026-10-01T10:00:00.000Z',
          accountId: account.id,
        }),
      }),
    );
    expect(createRes.status).toBe(201);
    const created = ((await createRes.json()) as { data: { id: string; amount: number } }).data;
    expect(created.amount).toBe(0.1);

    const readBalance = async (): Promise<number> => {
      const res = await app.handle(
        new Request('http://localhost/api/financial-accounts', { headers: { Cookie: cookies } }),
      );
      const data = ((await res.json()) as { data: Array<{ id: string; balance: number }> }).data;
      return data.find(item => item.id === account.id)?.balance ?? Number.NaN;
    };
    expect(await readBalance()).toBe(10.2);

    const updateRes = await app.handle(
      new Request(`http://localhost/api/transactions/${created.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: cookies },
        body: JSON.stringify({ amount: 0.2 }),
      }),
    );
    expect(updateRes.status).toBe(200);
    expect(await readBalance()).toBe(10.1);

    const deleteRes = await app.handle(
      new Request(`http://localhost/api/transactions/${created.id}`, {
        method: 'DELETE',
        headers: { Cookie: cookies },
      }),
    );
    expect(deleteRes.status).toBe(204);
    expect(await readBalance()).toBe(10.3);
  });

  it('excludes transfer rows from list summaries and dashboard statistics', async () => {
    const cookies = await getAuthCookies(`tx-transfer-stats-${Date.now()}@example.com`);
    const acct = await createAccount(cookies, 'StatsTransferBank');
    const [regularCat] = await db
      .insert(categories)
      .values({ name: `regular-${Date.now()}`, label: 'Regular' })
      .returning();
    let transferCat = await db.query.categories.findFirst({
      where: (c, { eq }) => eq(c.name, 'transfer'),
    });
    if (!transferCat) {
      [transferCat] = await db
        .insert(categories)
        .values({ name: 'transfer', label: 'Transfer' })
        .returning();
    }

    await createTransaction(cookies, {
      accountId: acct.id,
      type: 'income',
      amount: 150000,
      categoryId: regularCat.id,
      date: new Date().toISOString(),
      description: 'Salary',
    });
    await createTransaction(cookies, {
      accountId: acct.id,
      type: 'expense',
      amount: 30000,
      categoryId: regularCat.id,
      date: new Date().toISOString(),
      description: 'Coffee',
    });
    await createTransaction(cookies, {
      accountId: acct.id,
      type: 'expense',
      kind: 'transfer',
      amount: 50000,
      categoryId: transferCat.id,
      date: new Date().toISOString(),
      description: 'Transfer to Bank',
    });
    await createTransaction(cookies, {
      accountId: acct.id,
      type: 'income',
      kind: 'transfer',
      amount: 50000,
      categoryId: transferCat.id,
      date: new Date().toISOString(),
      description: 'Transfer from Cash',
    });

    const listRes = await app.handle(
      new Request('http://localhost/api/transactions', { headers: { Cookie: cookies } }),
    );
    const listBody = (await listRes.json()) as {
      data: unknown[];
      meta: {
        total: number;
        summary: { totalIncome: number; totalExpense: number; netCashflow: number };
      };
    };
    expect(listBody.data).toHaveLength(4);
    expect(listBody.meta.total).toBe(4);
    expect(listBody.meta.summary).toEqual({
      totalIncome: 150000,
      totalExpense: 30000,
      netCashflow: 120000,
    });

    const statsRes = await app.handle(
      new Request(
        `http://localhost/api/transactions/stats?from=${new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10)}&to=${new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10)}`,
        { headers: { Cookie: cookies } },
      ),
    );
    const statsBody = (await statsRes.json()) as {
      data: {
        summary: {
          totalIncome: number;
          totalExpense: number;
          netSavings: number;
          savingsRate: number;
        };
        categories: Array<{ label: string; amount: number }>;
      };
    };
    expect(statsBody.data.summary).toEqual({
      totalIncome: 150000,
      totalExpense: 30000,
      netSavings: 120000,
      savingsRate: 80,
    });
    expect(statsBody.data.categories.map(item => item.label)).toEqual(['Regular']);
    expect(statsBody.data.categories[0].amount).toBe(30000);
  });
});
