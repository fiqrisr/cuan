import type { z } from 'zod';
import { db } from '@/db';
import { BadRequestError } from '@/lib/error';
import { logger } from '@/middleware/logger';
import type { SavedTransaction } from '@/modules/chat/chat.types';
import { financialAccountService } from '@/modules/financial-account/financial-account.service';
import { transactionService } from '@/modules/transaction/transaction.service';
import type { extractedTransactionSchema } from '../chat.ai-schema';
import { formatLocalDate } from '../chat.prompt';

type ExtractedTransaction = z.infer<typeof extractedTransactionSchema>;

type ResolvedTransaction = {
  input: ExtractedTransaction;
  accountId?: string;
  accountName: string | null;
  categoryId: number;
  date: Date;
};

export async function handleAddTransaction(
  transactionsParams: ExtractedTransaction[],
  userId: string,
  timezone: string = 'Asia/Jakarta',
) {
  logger.info(
    { event: 'handle_add_transaction', transactionCount: transactionsParams.length },
    'adding transactions from chat',
  );

  const resolved: ResolvedTransaction[] = [];
  for (const tx of transactionsParams) {
    let accountId: string | undefined;
    let accountName: string | null = null;

    if (tx.accountName) {
      const acct = await financialAccountService.getByName(tx.accountName, userId);
      if (!acct) {
        throw new BadRequestError(`Financial account '${tx.accountName}' not found.`);
      }
      accountId = acct.id;
      accountName = acct.name;
    } else {
      const defaultAcct = await financialAccountService.getDefault(userId);
      if (defaultAcct) {
        accountId = defaultAcct.id;
        accountName = defaultAcct.name;
      }
    }

    const cat = await db.query.categories.findFirst({
      where: (c, { eq, and, or, isNull }) =>
        and(eq(c.name, tx.category), or(eq(c.userId, userId), isNull(c.userId))),
    });
    if (!cat) {
      logger.warn({ event: 'category_not_found', category: tx.category }, 'category not found');
      throw new BadRequestError(`Category '${tx.category}' not found.`);
    }

    const date = new Date(tx.date);
    if (Number.isNaN(date.getTime())) {
      throw new BadRequestError('Invalid transaction date.');
    }

    resolved.push({
      input: tx,
      accountId,
      accountName,
      categoryId: cat.id,
      date,
    });
  }

  const created = await transactionService.createMany(
    resolved.map(item => ({
      userId,
      accountId: item.accountId,
      type: item.input.type,
      amount: item.input.amount,
      currency: item.input.currency,
      categoryId: item.categoryId,
      description: item.input.description,
      date: item.date,
    })),
  );

  const saved: SavedTransaction[] = created.map((transaction, index) => {
    const item = resolved[index];
    return {
      id: transaction.id,
      userId: transaction.userId,
      accountId: transaction.accountId,
      accountName: item.accountName,
      type: transaction.type as 'expense' | 'income',
      amount: transaction.amount,
      currency: transaction.currency,
      category: transaction.category ?? item.input.category,
      description: transaction.description,
      date: transaction.date,
      localDate: formatLocalDate(transaction.date, timezone),
      createdAt: transaction.createdAt,
      updatedAt: transaction.updatedAt,
    };
  });

  return { savedTransactions: saved };
}
