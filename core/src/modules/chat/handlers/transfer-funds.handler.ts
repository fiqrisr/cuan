import { and, eq, sql } from 'drizzle-orm';
import { db } from '@/db';
import { financialAccounts, transactions } from '@/db/schema';
import { BadRequestError } from '@/lib/error';
import {
  formatMoneyUnits,
  type MoneyInput,
  parsePositiveMoneyToUnits,
  unitsToNumber,
} from '@/lib/money';
import { logger } from '@/middleware/logger';
import { financialAccountService } from '@/modules/financial-account/financial-account.service';
import { formatLocalDate } from '../chat.prompt';
export type TransferFundsParams = {
  sourceAccount: string;
  destinationAccount: string;
  amount: MoneyInput;
  date: string;
  currency?: string;
};

export async function handleTransferFunds(
  params: TransferFundsParams,
  userId: string,
  timezone: string = 'Asia/Jakarta',
) {
  const { sourceAccount, destinationAccount, amount, date, currency = 'IDR' } = params;
  const amountUnits = parsePositiveMoneyToUnits(amount);
  const amountText = formatMoneyUnits(amountUnits);

  logger.info(
    { event: 'handle_transfer_funds', sourceAccount, destinationAccount, amount },
    'processing transfer funds intent',
  );

  if (sourceAccount.toLowerCase() === destinationAccount.toLowerCase()) {
    throw new BadRequestError('Source account and destination account cannot be the same.');
  }

  const sourceAcct = await financialAccountService.getByName(sourceAccount, userId);
  if (!sourceAcct) {
    throw new BadRequestError(`Source account '${sourceAccount}' not found.`);
  }

  const destinationAcct = await financialAccountService.getByName(destinationAccount, userId);
  if (!destinationAcct) {
    throw new BadRequestError(`Destination account '${destinationAccount}' not found.`);
  }

  const cat = await db.query.categories.findFirst({
    where: (c, { eq, and, or, isNull }) =>
      and(eq(c.name, 'transfer'), or(eq(c.userId, userId), isNull(c.userId))),
  });
  if (!cat) {
    throw new BadRequestError("System category 'transfer' not found. Please seed the database.");
  }

  const [sourceRows, destRows] = await db.batch([
    db
      .insert(transactions)
      .values({
        userId,
        accountId: sourceAcct.id,
        type: 'expense',
        kind: 'transfer',
        amount: amountText,
        amountUnits,
        currency,
        categoryId: cat.id,
        description: `Transfer to ${destinationAcct.name}`,
        date: new Date(date),
      })
      .returning(),
    db
      .insert(transactions)
      .values({
        userId,
        accountId: destinationAcct.id,
        type: 'income',
        kind: 'transfer',
        amount: amountText,
        amountUnits,
        currency,
        categoryId: cat.id,
        description: `Transfer from ${sourceAcct.name}`,
        date: new Date(date),
      })
      .returning(),
    db
      .update(financialAccounts)
      .set({
        balanceUnits: sql`${financialAccounts.balanceUnits} - ${amountUnits}`,
        updatedAt: new Date(),
      })
      .where(and(eq(financialAccounts.id, sourceAcct.id), eq(financialAccounts.userId, userId))),
    db
      .update(financialAccounts)
      .set({
        balanceUnits: sql`${financialAccounts.balanceUnits} + ${amountUnits}`,
        updatedAt: new Date(),
      })
      .where(
        and(eq(financialAccounts.id, destinationAcct.id), eq(financialAccounts.userId, userId)),
      ),
  ]);
  const [sourceTx] = sourceRows;
  const [destTx] = destRows;

  logger.info(
    { event: 'transfer_recorded', sourceTxId: sourceTx.id, destTxId: destTx.id },
    'transfer recorded successfully',
  );

  const updatedSource = await financialAccountService.getById(sourceAcct.id, userId);
  const updatedDest = await financialAccountService.getById(destinationAcct.id, userId);

  return {
    transfer: {
      sourceAccount: {
        id: sourceAcct.id,
        name: sourceAcct.name,
        balance: Number(updatedSource?.balance ?? 0),
      },
      destinationAccount: {
        id: destinationAcct.id,
        name: destinationAcct.name,
        balance: Number(updatedDest?.balance ?? 0),
      },
      amount: unitsToNumber(amountUnits),
      currency,
      date,
      localDate: formatLocalDate(date, timezone),
      transactions: [
        {
          id: sourceTx.id,
          userId: sourceTx.userId,
          accountId: sourceTx.accountId,
          type: sourceTx.type,
          amount: unitsToNumber(sourceTx.amountUnits),
          currency: sourceTx.currency,
          category: cat.label,
          description: sourceTx.description,
          date: sourceTx.date.toISOString(),
          localDate: formatLocalDate(sourceTx.date, timezone),
          createdAt: sourceTx.createdAt.toISOString(),
          updatedAt: sourceTx.updatedAt.toISOString(),
        },
        {
          id: destTx.id,
          userId: destTx.userId,
          accountId: destTx.accountId,
          type: destTx.type,
          amount: unitsToNumber(destTx.amountUnits),
          currency: destTx.currency,
          category: cat.label,
          description: destTx.description,
          date: destTx.date.toISOString(),
          localDate: formatLocalDate(destTx.date, timezone),
          createdAt: destTx.createdAt.toISOString(),
          updatedAt: destTx.updatedAt.toISOString(),
        },
      ],
    },
  };
}
