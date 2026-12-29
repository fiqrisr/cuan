import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { eq } from 'drizzle-orm';

type MockResponse = {
  toolToCall?: string;
  args?: unknown;
  text: string;
  abortedParts?: unknown[];
};

type MockTool = {
  execute?: (args: unknown) => Promise<unknown>;
};

let currentMockResponse: MockResponse | null = null;

mock.module('ai', () => ({
  generateText: async (options: { tools: Record<string, MockTool> }) => {
    const { tools } = options;
    const config = currentMockResponse;
    if (!config) throw new Error('Mock response not set');

    let toolContentPart: unknown = null;
    if (config.toolToCall && tools[config.toolToCall]?.execute) {
      try {
        const output = await tools[config.toolToCall].execute?.(config.args);
        toolContentPart = {
          type: 'tool-result',
          toolName: config.toolToCall,
          toolCallId: 'call-1',
          input: config.args,
          output,
        };
      } catch (error) {
        toolContentPart = {
          type: 'tool-error',
          toolName: config.toolToCall,
          toolCallId: 'call-1',
          input: config.args,
          error,
        };
      }
    }

    const steps: Array<{ content: unknown[] }> = [];
    if (toolContentPart) steps.push({ content: [toolContentPart] });
    if (config.text) steps.push({ content: [{ type: 'text', text: config.text }] });
    if (steps.length === 0) steps.push({ content: [] });

    return {
      text: config.text,
      usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
      steps,
    };
  },
  streamText: (options: { tools: Record<string, MockTool> }) => ({
    toUIMessageStream: () => {
      const prepare = async (): Promise<unknown[]> => {
        const config = currentMockResponse;
        if (!config) {
          return [
            { type: 'start' },
            { type: 'start-step' },
            { type: 'reasoning-start', id: 'r1' },
            { type: 'reasoning-delta', id: 'r1', delta: 'Thinking about the answer.' },
            { type: 'reasoning-end', id: 'r1' },
            { type: 'text-delta', id: 't1', delta: 'Hello!' },
            { type: 'finish' },
          ];
        }

        const events: unknown[] = [{ type: 'start' }, { type: 'start-step' }];
        if (config.toolToCall && options.tools[config.toolToCall]?.execute) {
          const toolName = config.toolToCall;
          const toolCallId = 'call-1';
          events.push({ type: 'tool-input-start', toolCallId, toolName });
          try {
            const output = await options.tools[toolName].execute?.(config.args);
            events.push({
              type: 'tool-input-available',
              toolCallId,
              toolName,
              input: config.args,
            });
            events.push({ type: 'tool-output-available', toolCallId, output });
          } catch (error) {
            const errorText = error instanceof Error ? error.message : 'Tool failed';
            events.push({ type: 'tool-output-error', toolCallId, errorText });
          }
        } else {
          events.push(
            { type: 'reasoning-start', id: 'r1' },
            { type: 'reasoning-delta', id: 'r1', delta: 'Thinking about the answer.' },
            { type: 'reasoning-end', id: 'r1' },
          );
        }

        const abortedText = config.abortedParts?.find(
          (part): part is { type: 'text'; text: string } =>
            typeof part === 'object' &&
            part !== null &&
            'type' in part &&
            part.type === 'text' &&
            'text' in part &&
            typeof part.text === 'string',
        )?.text;
        const text = abortedText ?? config.text;
        if (text) {
          events.push({ type: 'text-delta', id: 't1', delta: text });
        }
        events.push({ type: 'finish' });
        return events;
      };

      let built: Promise<unknown[]> | null = null;
      let events: unknown[] = [];
      let index = 0;

      return new ReadableStream({
        async pull(controller) {
          if (!built) {
            built = prepare();
            events = await built;
          }
          if (index < events.length) {
            controller.enqueue(events[index]);
            index++;
            return;
          }
          controller.close();
        },
      });
    },
  }),
  createUIMessageStreamResponse: ({ stream }: { stream: ReadableStream<unknown> }) => {
    const encoder = new TextEncoder();
    const sse = stream.pipeThrough(
      new TransformStream({
        transform(chunk, controller) {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`));
        },
        flush(controller) {
          controller.enqueue(encoder.encode('data: [DONE]\n\n'));
        },
      }),
    );
    return new Response(sse, { headers: { 'Content-Type': 'text/event-stream' } });
  },
  readUIMessageStream: ({ stream }: { stream: ReadableStream<Record<string, unknown>> }) => {
    async function* iterate() {
      const reader = stream.getReader();
      const message = {
        id: 'assistant-mock',
        role: 'assistant',
        parts: [] as Array<Record<string, unknown>>,
      };
      try {
        while (true) {
          const { done, value: chunk } = await reader.read();
          if (done) return;
          if (chunk.type === 'start-step') {
            message.parts.push({ type: 'step-start' });
          } else if (chunk.type === 'reasoning-delta') {
            const existing = message.parts.find(part => part.type === 'reasoning');
            if (existing) {
              existing.text = `${String(existing.text ?? '')}${String(chunk.delta ?? '')}`;
            } else {
              message.parts.push({ type: 'reasoning', text: String(chunk.delta ?? '') });
            }
          } else if (chunk.type === 'text-delta') {
            const existing = [...message.parts].reverse().find(part => part.type === 'text');
            if (existing) {
              existing.text = `${String(existing.text ?? '')}${String(chunk.delta ?? '')}`;
            } else {
              message.parts.push({ type: 'text', text: String(chunk.delta ?? '') });
            }
          } else if (chunk.type === 'tool-input-start') {
            message.parts.push({
              type: `tool-${String(chunk.toolName)}`,
              toolCallId: String(chunk.toolCallId),
              state: 'input-available',
            });
          } else if (chunk.type === 'tool-input-available') {
            const part = message.parts.find(item => item.toolCallId === chunk.toolCallId);
            if (part) part.input = chunk.input;
          } else if (chunk.type === 'tool-output-available') {
            const part = message.parts.find(item => item.toolCallId === chunk.toolCallId);
            if (part) {
              part.state = 'output-available';
              part.output = chunk.output;
            }
          } else if (chunk.type === 'tool-output-error') {
            const part = message.parts.find(item => item.toolCallId === chunk.toolCallId);
            if (part) {
              part.state = 'output-error';
              part.errorText = chunk.errorText;
            }
          }
          yield structuredClone(message);
        }
      } finally {
        reader.releaseLock();
      }
    }
    return iterate();
  },
  stepCountIs: () => () => false,
  convertToModelMessages: async (
    messages: Array<{ role: string; parts: Array<{ type: string; text?: string }> }>,
  ) =>
    messages.map(message => ({
      role: message.role,
      content: message.parts
        .filter(part => part.type === 'text')
        .map(part => part.text ?? '')
        .join(''),
    })),
  tool: (c: unknown) => c,
}));

import { app } from '@/app';
import { db } from '@/db';
import {
  account,
  categories,
  chatHistoryState,
  chatMessages,
  financialAccounts,
  session,
  transactions,
  user,
  verification,
} from '@/db/schema';
import { parseMoneyToUnits, unitsToNumber } from '@/lib/money';
import { auth } from '@/modules/auth';
import type { ChatResponse } from '@/modules/chat/chat.service';
import { chatHistoryService } from '@/modules/chat/chat-history.service';

async function clearDatabase(): Promise<void> {
  await db.delete(chatMessages);
  await db.delete(chatHistoryState);
  await db.delete(transactions);
  await db.delete(financialAccounts);
  await db.delete(categories);
  await db.delete(session);
  await db.delete(account);
  await db.delete(verification);
  await db.delete(user);

  const cats = [
    { name: 'food-beverage', label: 'Makanan & Minuman' },
    { name: 'transfer', label: 'Transfer' },
  ];
  for (const c of cats) {
    await db.insert(categories).values(c);
  }
}

async function signUpAndGetCookies(email: string): Promise<string> {
  const res = await auth.handler(
    new Request('http://localhost/api/sign-up/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: 'password123', name: 'Chat Test' }),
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
  // Tests expect this specific format from the API
  const parsed = (await res.json()) as { data: { id: string } };
  return parsed.data;
}

async function chat(cookies: string, message: string): Promise<Response> {
  return app.handle(
    new Request('http://localhost/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookies },
      body: JSON.stringify({ message }),
    }),
  );
}

async function chatStream(
  cookies: string,
  message: string,
  extra: { locale?: 'en' | 'id'; timezone?: string; retry?: boolean } = {},
): Promise<Response> {
  return app.handle(
    new Request('http://localhost/api/chat/stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookies },
      body: JSON.stringify({ message, ...extra }),
    }),
  );
}

describe('POST /api/chat', () => {
  beforeEach(() => {
    currentMockResponse = null;
    return clearDatabase();
  });
  afterEach(clearDatabase);

  it('saves a single transaction via add_transaction intent', async () => {
    currentMockResponse = {
      toolToCall: 'add_transaction',
      args: {
        transactions: [
          {
            type: 'expense',
            amount: 125000,
            currency: 'IDR',
            category: 'food-beverage',
            description: 'Weekly groceries',
            date: '2026-06-24T08:00:00.000Z',
          },
        ],
      },
      text: 'Pengeluaran groceries Rp125.000 berhasil dicatat.',
    };

    const cookies = await signUpAndGetCookies(`chat-single-${Date.now()}@example.com`);
    await createAccount(cookies, 'Cash');

    const response = await chat(cookies, 'belanja 125k');

    expect(response.status).toBe(201);
    const body = (await response.json()) as ChatResponse;
    expect(body.data.intent).toBe('add_transaction');
    expect(body.data.transactions?.length).toBe(1);
    expect(body.data.transactions?.[0].amount).toBe(125000);
    expect(body.data.transactions?.[0].category).toBe('Makanan & Minuman');
  });

  it('saves multiple transactions from one chat message', async () => {
    currentMockResponse = {
      toolToCall: 'add_transaction',
      args: {
        transactions: [
          {
            type: 'expense',
            amount: 15000,
            currency: 'IDR',
            category: 'food-beverage',
            description: 'Coffee',
            date: '2026-06-25T08:00:00.000Z',
          },
          {
            type: 'expense',
            amount: 30000,
            currency: 'IDR',
            category: 'food-beverage',
            description: 'Lunch',
            date: '2026-06-25T12:00:00.000Z',
          },
        ],
      },
      text: 'Berhasil catat 2 transaksi.',
    };

    const cookies = await signUpAndGetCookies(`chat-multi-${Date.now()}@example.com`);
    await createAccount(cookies, 'Cash');

    const response = await chat(cookies, 'coffee 15k, lunch 30k');

    expect(response.status).toBe(201);
    const body = (await response.json()) as ChatResponse;
    expect(body.data.intent).toBe('add_transaction');
    expect(body.data.transactions?.length).toBe(2);
    expect(body.data.transactions?.[0].amount).toBe(15000);
    expect(body.data.transactions?.[1].amount).toBe(30000);
    // Verify both saved in DB
    const allTx = await db.query.transactions.findMany();
    expect(allTx.length).toBeGreaterThanOrEqual(2);
  });

  it('does not partially save multi-transaction input when a later item fails validation', async () => {
    currentMockResponse = {
      toolToCall: 'add_transaction',
      args: {
        transactions: [
          {
            type: 'expense',
            amount: 15000,
            currency: 'IDR',
            category: 'food-beverage',
            description: 'Coffee',
            date: '2026-06-25T08:00:00.000Z',
          },
          {
            type: 'expense',
            amount: 30000,
            currency: 'IDR',
            category: 'missing-category',
            description: 'Lunch',
            date: '2026-06-25T12:00:00.000Z',
          },
        ],
      },
      text: 'Gagal.',
    };

    const cookies = await signUpAndGetCookies(`chat-multi-fail-${Date.now()}@example.com`);
    const acct = await createAccount(cookies, 'Cash');

    const response = await chat(cookies, 'coffee 15k, lunch 30k');

    expect(response.status).toBe(200);
    const body = (await response.json()) as ChatResponse;
    expect(body.data.transactions).toBeUndefined();
    expect(body.data.toolErrors?.[0].message).toContain("Category 'missing-category' not found");
    expect(await db.query.transactions.findMany()).toHaveLength(0);
    const accountRow = await db.query.financialAccounts.findFirst({
      where: (fa, { eq }) => eq(fa.id, acct.id),
    });
    expect(unitsToNumber(accountRow?.balanceUnits ?? 0)).toBe(1000000);
  });

  it('rejects multi-transaction input with an unknown account before writing anything', async () => {
    currentMockResponse = {
      toolToCall: 'add_transaction',
      args: {
        transactions: [
          {
            type: 'expense',
            amount: 15000,
            currency: 'IDR',
            category: 'food-beverage',
            description: 'Coffee',
            date: '2026-06-25T08:00:00.000Z',
          },
          {
            type: 'expense',
            amount: 30000,
            currency: 'IDR',
            category: 'food-beverage',
            accountName: 'Unknown Account',
            description: 'Lunch',
            date: '2026-06-25T12:00:00.000Z',
          },
        ],
      },
      text: 'Gagal.',
    };

    const cookies = await signUpAndGetCookies(`chat-multi-unknown-acct-${Date.now()}@example.com`);
    await createAccount(cookies, 'Cash');

    const response = await chat(cookies, 'coffee 15k, lunch 30k');

    expect(response.status).toBe(200);
    const body = (await response.json()) as ChatResponse;
    expect(body.data.transactions).toBeUndefined();
    expect(body.data.toolErrors?.[0].message).toContain(
      "Financial account 'Unknown Account' not found",
    );
    expect(await db.query.transactions.findMany()).toHaveLength(0);
  });

  it('creates transactions across multiple accounts in one atomic batch', async () => {
    currentMockResponse = {
      toolToCall: 'add_transaction',
      args: {
        transactions: [
          {
            type: 'expense',
            amount: 10000,
            currency: 'IDR',
            category: 'food-beverage',
            accountName: 'Wallet',
            description: 'Coffee',
            date: '2026-06-25T08:00:00.000Z',
          },
          {
            type: 'expense',
            amount: 20000,
            currency: 'IDR',
            category: 'food-beverage',
            accountName: 'Bank',
            description: 'Lunch',
            date: '2026-06-25T12:00:00.000Z',
          },
        ],
      },
      text: 'Berhasil catat 2 transaksi.',
    };

    const cookies = await signUpAndGetCookies(`chat-multi-accts-${Date.now()}@example.com`);
    const wallet = await createAccount(cookies, 'Wallet');
    const bank = await createAccount(cookies, 'Bank');

    const response = await chat(cookies, 'coffee 10k, lunch 20k');

    expect(response.status).toBe(201);
    const body = (await response.json()) as ChatResponse;
    expect(body.data.transactions?.map(tx => tx.amount)).toEqual([10000, 20000]);
    const walletRow = await db.query.financialAccounts.findFirst({
      where: (fa, { eq }) => eq(fa.id, wallet.id),
    });
    const bankRow = await db.query.financialAccounts.findFirst({
      where: (fa, { eq }) => eq(fa.id, bank.id),
    });
    expect(unitsToNumber(walletRow?.balanceUnits ?? 0)).toBe(990000);
    expect(unitsToNumber(bankRow?.balanceUnits ?? 0)).toBe(980000);
  });

  it('uses default account when no account name is specified', async () => {
    currentMockResponse = {
      toolToCall: 'add_transaction',
      args: {
        transactions: [
          {
            type: 'expense',
            amount: 20000,
            currency: 'IDR',
            category: 'food-beverage',
            description: 'Coffee',
            date: '2026-06-25T08:00:00.000Z',
          },
        ],
      },
      text: 'Pengeluaran coffee Rp20.000 dicatat.',
    };

    const cookies = await signUpAndGetCookies(`chat-default-${Date.now()}@example.com`);
    const acct = await createAccount(cookies, 'MyWallet');

    const response = await chat(cookies, 'coffee 20k');

    expect(response.status).toBe(201);
    const body = (await response.json()) as ChatResponse;
    expect(body.data.transactions?.[0].accountId).toBe(acct.id);
  });

  it('handles manage_account create intent', async () => {
    currentMockResponse = {
      toolToCall: 'manage_account',
      args: {
        action: 'create_account',
        accountName: 'BCA',
        accountType: 'bank',
        currency: 'IDR',
        initialBalance: 5000000,
      },
      text: 'Akun BCA berhasil dibuat dengan saldo Rp5.000.000.',
    };

    const cookies = await signUpAndGetCookies(`chat-acct-${Date.now()}@example.com`);

    const response = await chat(cookies, 'buat akun BCA bank 5jt');

    expect(response.status).toBe(200);
    const body = (await response.json()) as ChatResponse;
    expect(body.data.intent).toBe('manage_account');
    expect(body.data.account).toBeDefined();
    const acctResult = body.data.account as { name: string; balance: number };
    expect(acctResult.name).toBe('BCA');
    expect(acctResult.balance).toBe(5000000);
  });

  it('handles query intent (biggest_expense placeholder)', async () => {
    // First create a transaction to query
    const cookies = await signUpAndGetCookies(`chat-query-${Date.now()}@example.com`);
    const acct = await createAccount(cookies, 'Wallet');

    // Insert transaction directly
    const cat = await db.query.categories.findFirst({
      where: (c, { eq }) => eq(c.name, 'food-beverage'),
    });
    const sessionRes = await auth.handler(
      new Request('http://localhost/api/get-session', {
        headers: { Cookie: cookies },
      }),
    );
    // Tests expect this specific format from the API
    const sessionData = (await sessionRes.json()) as { user: { id: string } };
    const userId = sessionData.user.id;

    await db.insert(transactions).values({
      userId,
      accountId: acct.id,
      type: 'expense',
      amount: '50000',
      amountUnits: parseMoneyToUnits('50000'),
      currency: 'IDR',
      categoryId: cat?.id ?? 0,
      description: 'Expensive coffee',
      date: new Date(),
    });

    currentMockResponse = {
      toolToCall: 'query_finances',
      args: {
        queryType: 'biggest_expense',
        filters: {
          period: {
            from: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString(),
            to: new Date().toISOString(),
          },
          limit: 1,
        },
      },
      text: 'Pengeluaran terbesar minggu ini adalah Rp 50.000',
    };

    const response = await chat(cookies, 'pengeluaran terbesar minggu ini?');

    expect(response.status).toBe(200);
    const body = (await response.json()) as ChatResponse;
    expect(body.data.intent).toBe('query');
    expect(body.data.reply).toContain('50');
    expect(body.data.queryResult).toBeDefined();
  });

  it('handles transfer_funds intent', async () => {
    const cookies = await signUpAndGetCookies(`chat-transfer-${Date.now()}@example.com`);

    // Create two accounts
    await createAccount(cookies, 'Wallet');
    await createAccount(cookies, 'Bank');

    // Set initial balance of Wallet and Bank by updating them directly
    const wallet = await db.query.financialAccounts.findFirst({
      where: (fa, { eq }) => eq(fa.name, 'Wallet'),
    });
    if (wallet) {
      await db
        .update(financialAccounts)
        .set({ balance: '100000', balanceUnits: parseMoneyToUnits('100000.00') })
        .where(eq(financialAccounts.id, wallet.id));
    }
    const bank = await db.query.financialAccounts.findFirst({
      where: (fa, { eq }) => eq(fa.name, 'Bank'),
    });
    if (bank) {
      await db
        .update(financialAccounts)
        .set({ balance: '0', balanceUnits: parseMoneyToUnits('0.00') })
        .where(eq(financialAccounts.id, bank.id));
    }

    currentMockResponse = {
      toolToCall: 'transfer_funds',
      args: {
        sourceAccount: 'Wallet',
        destinationAccount: 'Bank',
        amount: 30000,
        currency: 'IDR',
        date: '2026-06-25T08:00:00.000Z',
      },
      text: 'Transfer Rp30.000 dari Wallet ke Bank berhasil.',
    };

    const response = await chat(cookies, 'transfer 30k dari Wallet ke Bank');

    expect(response.status).toBe(201); // 201 because transactions were created
    const body = (await response.json()) as ChatResponse;
    expect(body.data.intent).toBe('transfer_funds');
    expect(body.data.transfer).toBeDefined();
    expect(body.data.transfer?.amount).toBe(30000);
    expect(body.data.transfer?.sourceAccount?.name).toBe('Wallet');
    expect(body.data.transfer?.sourceAccount?.balance).toBe(70000);
    expect(body.data.transfer?.destinationAccount?.name).toBe('Bank');
    expect(body.data.transfer?.destinationAccount?.balance).toBe(30000);
    expect(body.data.transactions?.length).toBe(2);

    // Verify DB states
    const sourceDb = await db.query.financialAccounts.findFirst({
      where: (fa, { eq }) => eq(fa.name, 'Wallet'),
    });
    const destDb = await db.query.financialAccounts.findFirst({
      where: (fa, { eq }) => eq(fa.name, 'Bank'),
    });
    expect(unitsToNumber(sourceDb?.balanceUnits ?? 0)).toBe(70000);
    expect(unitsToNumber(destDb?.balanceUnits ?? 0)).toBe(30000);
    const transferRows = await db.query.transactions.findMany();
    expect(transferRows).toHaveLength(2);
    expect(transferRows.every(row => row.kind === 'transfer')).toBe(true);
    expect(transferRows.map(row => unitsToNumber(row.amountUnits))).toEqual([30000, 30000]);
  });

  it('handles off-topic requests without calling tools or creating transactions', async () => {
    currentMockResponse = {
      text: 'Maaf, saya hanya bisa membantu pencatatan dan pengelolaan keuangan pribadi di Cuan. Anda bisa mencatat transaksi, transfer antar akun, atau melihat ringkasan keuangan.',
    };

    const cookies = await signUpAndGetCookies(`chat-offtopic-${Date.now()}@example.com`);
    await createAccount(cookies, 'Cash');

    const response = await chat(cookies, 'tuliskan kode python untuk game ular');

    expect(response.status).toBe(200);
    const body = (await response.json()) as ChatResponse;
    expect(body.data.intent).toBe('out_of_scope');
    expect(body.data.transactions).toBeUndefined();
    expect(body.data.reply).toContain('hanya bisa membantu pencatatan dan pengelolaan keuangan');

    // Ensure no transactions were created in DB
    const allTx = await db.query.transactions.findMany();
    expect(allTx.length).toBe(0);
  });

  it('records transaction when description contains tech/entertainment keywords', async () => {
    currentMockResponse = {
      toolToCall: 'add_transaction',
      args: {
        transactions: [
          {
            type: 'expense',
            amount: 150000,
            currency: 'IDR',
            category: 'food-beverage',
            description: 'Buku pemrograman Python',
            date: '2026-06-25T08:00:00.000Z',
          },
        ],
      },
      text: 'Pengeluaran Buku pemrograman Python Rp150.000 berhasil dicatat.',
    };

    const cookies = await signUpAndGetCookies(`chat-valid-desc-${Date.now()}@example.com`);
    await createAccount(cookies, 'Cash');

    const response = await chat(cookies, 'beli buku pemrograman python 150rb');

    expect(response.status).toBe(201);
    const body = (await response.json()) as ChatResponse;
    expect(body.data.intent).toBe('add_transaction');
    expect(body.data.transactions?.length).toBe(1);
    expect(body.data.transactions?.[0].amount).toBe(150000);
    expect(body.data.transactions?.[0].description).toBe('Buku pemrograman Python');
  });

  it('keeps tool results when the final step has no text', async () => {
    currentMockResponse = {
      toolToCall: 'add_transaction',
      args: {
        transactions: [
          {
            type: 'expense',
            amount: 20000,
            currency: 'IDR',
            category: 'food-beverage',
            description: 'Coffee',
            date: '2026-06-25T08:00:00.000Z',
          },
        ],
      },
      text: '',
    };

    const cookies = await signUpAndGetCookies(`chat-step-limit-${Date.now()}@example.com`);
    await createAccount(cookies, 'Cash');

    const response = await chat(cookies, 'kopi 20k');

    expect(response.status).toBe(201);
    const body = (await response.json()) as ChatResponse;
    expect(body.data.intent).toBe('add_transaction');
    expect(body.data.transactions?.length).toBe(1);
    expect(body.data.reply).toBe('');
  });

  it('reports tool errors without aborting the turn', async () => {
    currentMockResponse = {
      toolToCall: 'add_transaction',
      args: {
        transactions: [
          {
            type: 'expense',
            amount: 20000,
            currency: 'IDR',
            category: 'missing-category',
            description: 'Coffee',
            date: '2026-06-25T08:00:00.000Z',
          },
        ],
      },
      text: 'Kategori tidak ditemukan.',
    };

    const cookies = await signUpAndGetCookies(`chat-tool-error-${Date.now()}@example.com`);
    await createAccount(cookies, 'Cash');

    const response = await chat(cookies, 'kopi 20k');

    expect(response.status).toBe(200);
    const body = (await response.json()) as ChatResponse;
    expect(body.data.intent).toBe('add_transaction');
    expect(body.data.transactions).toBeUndefined();
    expect(body.data.toolErrors?.[0].toolName).toBe('add_transaction');
    expect(body.data.toolErrors?.[0].message).toContain("Category 'missing-category' not found");
    expect(body.data.reply).toContain('Kategori tidak ditemukan');
  });

  it('returns 401 without auth', async () => {
    const response = await app.handle(
      new Request('http://localhost/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'test' }),
      }),
    );
    expect(response.status).toBe(401);
  });
});

describe('POST /api/chat/stream', () => {
  beforeEach(() => {
    currentMockResponse = null;
    return clearDatabase();
  });
  afterEach(clearDatabase);

  async function getHistory(cookies: string) {
    const res = await app.handle(
      new Request('http://localhost/api/chat/messages', {
        headers: { Cookie: cookies },
      }),
    );
    return (await res.json()) as { data: Array<{ role: string; parts: unknown[] }> };
  }

  it('returns SSE stream with reasoning and text deltas and persists parts', async () => {
    const cookies = await signUpAndGetCookies(`chat-stream-${Date.now()}@example.com`);

    const response = await chatStream(cookies, 'hello');

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/event-stream');

    const body = await response.text();
    expect(body).toContain('data: {"type":"start"}');
    expect(body).toContain('"type":"reasoning-start"');
    expect(body).toContain('"type":"reasoning-delta"');
    expect(body).toContain('"type":"text-delta"');
    expect(body).toContain('data: [DONE]');

    const history = await getHistory(cookies);
    expect(history.data.length).toBe(2);
    expect(history.data[1].role).toBe('assistant');
    expect(history.data[1].parts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'reasoning', text: 'Thinking about the answer.' }),
        expect.objectContaining({ type: 'text', text: 'Hello!' }),
      ]),
    );
  });

  it('streams and persists a tool-only turn with no assistant text', async () => {
    currentMockResponse = {
      toolToCall: 'add_transaction',
      args: {
        transactions: [
          {
            type: 'expense',
            amount: 20000,
            currency: 'IDR',
            category: 'food-beverage',
            description: 'Coffee',
            date: '2026-06-25T08:00:00.000Z',
          },
        ],
      },
      text: '',
    };

    const cookies = await signUpAndGetCookies(`chat-stream-tool-${Date.now()}@example.com`);
    await createAccount(cookies, 'Cash');

    const response = await chatStream(cookies, 'kopi 20k');
    const body = await response.text();

    expect(response.status).toBe(200);
    expect(body).toContain('"type":"tool-input-start"');
    expect(body).toContain('"type":"tool-output-available"');

    const history = await getHistory(cookies);
    expect(history.data.length).toBe(2);
    expect(history.data[1].parts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'tool-add_transaction', state: 'output-available' }),
      ]),
    );
    expect(await db.query.transactions.findMany()).toHaveLength(1);
  });

  it('streams tool errors, persists the error part, and keeps the turn', async () => {
    currentMockResponse = {
      toolToCall: 'add_transaction',
      args: {
        transactions: [
          {
            type: 'expense',
            amount: 20000,
            currency: 'IDR',
            category: 'missing-category',
            description: 'Coffee',
            date: '2026-06-25T08:00:00.000Z',
          },
        ],
      },
      text: '',
    };

    const cookies = await signUpAndGetCookies(`chat-stream-tool-error-${Date.now()}@example.com`);
    await createAccount(cookies, 'Cash');

    const response = await chatStream(cookies, 'kopi 20k');
    const body = await response.text();

    expect(body).toContain('"type":"tool-output-error"');
    expect(body).toContain("Category 'missing-category' not found");

    const history = await getHistory(cookies);
    expect(history.data.length).toBe(2);
    expect(history.data[1].parts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'tool-add_transaction',
          state: 'output-error',
          errorText: "Category 'missing-category' not found.",
        }),
      ]),
    );
  });

  it('persists partial assistant output when the stream is cancelled', async () => {
    currentMockResponse = {
      text: 'Full reply',
      abortedParts: [{ type: 'text', text: 'Partial reply' }],
    };
    const cookies = await signUpAndGetCookies(`chat-stream-abort-${Date.now()}@example.com`);
    await createAccount(cookies, 'Cash');

    const response = await chatStream(cookies, 'hello');
    const reader = response.body?.getReader();
    if (!reader) throw new Error('Missing response body');
    const decoder = new TextDecoder();
    let received = '';
    while (!received.includes('Partial reply')) {
      const { done, value } = await reader.read();
      if (done) break;
      received += decoder.decode(value, { stream: true });
    }
    await reader.cancel();

    const history = await getHistory(cookies);
    expect(history.data.length).toBe(2);
    expect(history.data[1].parts).toEqual(
      expect.arrayContaining([{ type: 'text', text: 'Partial reply' }]),
    );
  });

  it('does not persist a late assistant save after chat is cleared', async () => {
    currentMockResponse = { text: 'Late reply' };
    const cookies = await signUpAndGetCookies(`chat-stream-clear-${Date.now()}@example.com`);
    await createAccount(cookies, 'Cash');

    const response = await chatStream(cookies, 'hello');
    const clearRes = await app.handle(
      new Request('http://localhost/api/chat/messages', {
        method: 'DELETE',
        headers: { Cookie: cookies },
      }),
    );
    expect(clearRes.status).toBe(200);

    await response.text();

    const history = await getHistory(cookies);
    expect(history.data).toEqual([]);
  });

  it('retries a failed partial turn without duplicating the user message', async () => {
    const email = `chat-stream-retry-${Date.now()}@example.com`;
    const cookies = await signUpAndGetCookies(email);
    const dbUser = await db.query.user.findFirst({
      where: (u, { eq }) => eq(u.email, email),
    });
    if (!dbUser) throw new Error('User not found');
    const generation = await chatHistoryService.getGeneration(dbUser.id);
    const turn = await chatHistoryService.startTurn(dbUser.id, generation, 'Retry me');
    await chatHistoryService.saveAssistantTurn(dbUser.id, generation, turn.turnId, {
      id: 'partial-assistant',
      parts: [{ type: 'text', text: 'Partial reply' }],
    });

    currentMockResponse = { text: 'Retry succeeded' };
    const response = await chatStream(cookies, 'Retry me', { retry: true });
    expect(response.status).toBe(200);
    await response.text();

    const rows = await chatHistoryService.getMessages(dbUser.id);
    expect(rows.filter(row => row.role === 'user')).toHaveLength(1);
    expect(rows.filter(row => row.role === 'user')[0].parts).toEqual([
      { type: 'text', text: 'Retry me' },
    ]);
    expect(rows.filter(row => row.role === 'assistant')).toHaveLength(1);
    const assistantText = rows
      .filter(row => row.role === 'assistant')[0]
      .parts.filter(part => part.type === 'text')
      .map(part => part.text)
      .join('');
    expect(assistantText).toContain('Retry succeeded');
    expect(assistantText).not.toContain('Partial reply');
  });

  it('falls back to a normal new turn when retrying without a matching latest user message', async () => {
    currentMockResponse = { text: 'Fresh reply' };
    const cookies = await signUpAndGetCookies(
      `chat-stream-retry-fallback-${Date.now()}@example.com`,
    );

    const response = await chatStream(cookies, 'first message', { retry: true });
    expect(response.status).toBe(200);
    await response.text();

    const history = await getHistory(cookies);
    expect(history.data).toHaveLength(2);
    expect(history.data[0].role).toBe('user');
    expect(history.data[1].role).toBe('assistant');
  });

  it('rejects retry deletion and save when the history generation changed', async () => {
    const email = `chat-stream-retry-stale-${Date.now()}@example.com`;
    const cookies = await signUpAndGetCookies(email);
    const dbUser = await db.query.user.findFirst({
      where: (u, { eq }) => eq(u.email, email),
    });
    if (!dbUser) throw new Error('User not found');
    const generation = await chatHistoryService.getGeneration(dbUser.id);
    const turn = await chatHistoryService.startTurn(dbUser.id, generation, 'Retry me');
    await chatHistoryService.saveAssistantTurn(dbUser.id, generation, turn.turnId, {
      id: 'partial-assistant',
      parts: [{ type: 'text', text: 'Partial reply' }],
    });

    await db
      .insert(chatHistoryState)
      .values({ userId: dbUser.id, generation: generation + 1 })
      .onConflictDoUpdate({
        target: chatHistoryState.userId,
        set: { generation: generation + 1 },
      });

    const retryTurn = await chatHistoryService.prepareRetryTurn(dbUser.id, generation, 'Retry me');
    expect(retryTurn?.persisted).toBe(false);
    const rowsBeforeSave = await chatHistoryService.getMessages(dbUser.id);
    expect(rowsBeforeSave.some(row => row.role === 'assistant')).toBe(true);

    const saved = await chatHistoryService.saveAssistantTurn(dbUser.id, generation, turn.turnId, {
      id: 'replacement-assistant',
      parts: [{ type: 'text', text: 'Replacement reply' }],
    });
    expect(saved).toBe(false);
    const history = await getHistory(cookies);
    expect(history.data.filter(row => row.role === 'assistant')).toHaveLength(1);
  });

  it('stops a turn with client partial parts and invalidates in-flight saves', async () => {
    const email = `chat-stream-stop-${Date.now()}@example.com`;
    const cookies = await signUpAndGetCookies(email);
    const dbUser = await db.query.user.findFirst({
      where: (u, { eq }) => eq(u.email, email),
    });
    if (!dbUser) throw new Error('User not found');
    const generation = await chatHistoryService.getGeneration(dbUser.id);
    const turn = await chatHistoryService.startTurn(dbUser.id, generation, 'Stop me');
    await chatHistoryService.saveAssistantTurn(dbUser.id, generation, turn.turnId, {
      id: 'stale-assistant',
      parts: [{ type: 'text', text: 'Server partial' }],
    });

    const stopRes = await app.handle(
      new Request('http://localhost/api/chat/stop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookies },
        body: JSON.stringify({
          message: 'Stop me',
          parts: [{ type: 'step-start' }, { type: 'text', text: 'Client partial' }],
        }),
      }),
    );
    expect(stopRes.status).toBe(200);
    const stopBody = (await stopRes.json()) as { success: boolean; persisted: boolean };
    expect(stopBody).toEqual({ success: true, persisted: true });
    expect(await chatHistoryService.getGeneration(dbUser.id)).toBe(generation + 1);

    const staleSaved = await chatHistoryService.saveAssistantTurn(
      dbUser.id,
      generation,
      turn.turnId,
      { id: 'stale-assistant', parts: [{ type: 'text', text: 'Late server partial' }] },
    );
    expect(staleSaved).toBe(false);

    const history = await getHistory(cookies);
    expect(history.data).toHaveLength(2);
    expect(history.data[0].role).toBe('user');
    expect(history.data[1].role).toBe('assistant');
    expect(history.data[1].parts).toEqual([
      { type: 'step-start' },
      { type: 'text', text: 'Client partial' },
    ]);
  });

  it('returns 401 without auth', async () => {
    const response = await app.handle(
      new Request('http://localhost/api/chat/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'test' }),
      }),
    );
    expect(response.status).toBe(401);
  });
});
