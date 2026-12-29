import { type ToolSet, tool } from 'ai';
import { z } from 'zod';
import { BadRequestError } from '@/lib/error';
import { logger } from '@/lib/logger';
import {
  deleteTransactionSchema,
  extractedTransactionSchema,
  manageAccountActionSchema,
  queryFiltersSchema,
  transferFundsSchema,
  updateTransactionSchema,
} from './chat.ai-schema';
import { handleAddTransaction } from './handlers/add-transaction.handler';
import { handleDeleteTransaction } from './handlers/delete-transaction.handler';
import { handleManageAccount } from './handlers/manage-account.handler';
import { handleManageCategory } from './handlers/manage-category.handler';
import { handleQuery } from './handlers/query.handler';
import { handleTransferFunds } from './handlers/transfer-funds.handler';
import { handleUpdateTransaction } from './handlers/update-transaction.handler';

const addTransactionParams = z.object({
  transactions: z
    .array(extractedTransactionSchema)
    .min(1)
    .describe('One or more transactions extracted from the message'),
});

const queryParams = z.object({
  queryType: z.enum([
    'biggest_expense',
    'biggest_income',
    'total_spent',
    'total_income',
    'transaction_count',
    'recent_transactions',
    'category_breakdown',
    'account_balances',
  ]),
  filters: queryFiltersSchema,
});

const manageAccountParams = z.object({
  action: manageAccountActionSchema,
  accountName: z.string().optional(),
  accountType: z.string().optional(),
  currency: z.string().optional(),
  initialBalance: z.number().optional(),
});

const manageCategoryParams = z.object({
  action: z.enum(['create_category', 'rename_category', 'list_categories']),
  name: z.string().optional().describe('Original name of the category'),
  newName: z.string().optional().describe('New name for the category (if renaming)'),
});

async function runTool<TArgs>(
  toolName: string,
  args: TArgs,
  run: (args: TArgs) => Promise<unknown>,
): Promise<unknown> {
  try {
    return await run(args);
  } catch (error) {
    if (error instanceof BadRequestError) {
      throw error;
    }
    logger.error(
      { event: 'ai_tool_execution_failed', toolName, err: error },
      'tool execution failed',
    );
    throw new BadRequestError('Unable to complete that action. Please try again.');
  }
}

export function buildChatTools(userId: string, timezone: string = 'Asia/Jakarta'): ToolSet {
  return {
    add_transaction: tool({
      description: 'Record one or more transactions (expenses or income).',
      inputSchema: addTransactionParams,
      execute: async (args: z.infer<typeof addTransactionParams>) =>
        runTool('add_transaction', args, a =>
          handleAddTransaction(a.transactions, userId, timezone),
        ),
    }),
    query_finances: tool({
      description:
        "Query existing transactions or account balances to answer user questions about their finances. Use queryType 'account_balances' for checking account balances.",
      inputSchema: queryParams,
      execute: async (args: z.infer<typeof queryParams>) =>
        runTool('query_finances', args, a => handleQuery(a.queryType, a.filters, userId, timezone)),
    }),
    manage_account: tool({
      description: 'Manage financial accounts (create, set default, list).',
      inputSchema: manageAccountParams,
      execute: async (args: z.infer<typeof manageAccountParams>) =>
        runTool('manage_account', args, a => handleManageAccount(a, userId)),
    }),
    manage_category: tool({
      description: 'Manage custom transaction categories (create, rename, list).',
      inputSchema: manageCategoryParams,
      execute: async (args: z.infer<typeof manageCategoryParams>) =>
        runTool('manage_category', args, a => handleManageCategory(a, userId)),
    }),
    transfer_funds: tool({
      description: 'Transfer funds between two financial accounts.',
      inputSchema: transferFundsSchema,
      execute: async (args: z.infer<typeof transferFundsSchema>) =>
        runTool('transfer_funds', args, a => handleTransferFunds(a, userId, timezone)),
    }),
    update_transaction: tool({
      description:
        "Update or correct an existing transaction (e.g., mistyped amount, category, account, or description). Can target a specific transaction ID or the user's most recent transaction.",
      inputSchema: updateTransactionSchema,
      execute: async (args: z.infer<typeof updateTransactionSchema>) =>
        runTool('update_transaction', args, a => handleUpdateTransaction(a, userId, timezone)),
    }),
    delete_transaction: tool({
      description:
        'Delete or cancel a recorded transaction (e.g. user says "cancel that", "delete last expense", "undo"). Can target a specific transaction ID or the user\'s most recent transaction.',
      inputSchema: deleteTransactionSchema,
      execute: async (args: z.infer<typeof deleteTransactionSchema>) =>
        runTool('delete_transaction', args, a => handleDeleteTransaction(a, userId)),
    }),
  };
}
