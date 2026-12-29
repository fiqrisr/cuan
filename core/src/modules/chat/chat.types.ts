import type { UIMessage } from 'ai';

export type ChatUIMessage = UIMessage;

export type ChatToolError = {
  toolName: string;
  toolCallId: string;
  message: string;
};

export type ChatResult = {
  intent: string;
  reply: string;
  transactions?: SavedTransaction[];
  queryResult?: unknown;
  account?: unknown;
  accounts?: unknown[];
  categories?: unknown;
  transfer?: SavedTransfer;
  updatedTransaction?: unknown;
  deletedTransaction?: unknown;
  toolErrors?: ChatToolError[];
};

export type SavedTransfer = {
  sourceAccount: { id: string; name: string; balance: number };
  destinationAccount: { id: string; name: string; balance: number };
  amount: number;
  date: string;
  localDate?: string;
  transactions: SavedTransaction[];
};

export type ChatResponse = {
  data: ChatResult;
};

export type SavedTransaction = {
  id: string;
  userId: string;
  accountId: string | null;
  accountName?: string | null;
  type: string;
  amount: number;
  currency: string;
  category: string;
  description: string;
  date: string;
  localDate?: string;
  createdAt: string;
  updatedAt: string;
};
