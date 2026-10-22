export type TransactionFilters = {
  userId: string;
  type?: 'expense' | 'income';
  category?: string;
  categoryId?: number;
  accountId?: string;
  search?: string;
  minAmount?: number;
  maxAmount?: number;
  from?: string;
  to?: string;
  page?: number;
  limit?: number;
  sort?: 'date' | 'amount' | 'created_at';
  order?: 'asc' | 'desc';
};

export type PaginatedResult = {
  data: FormattedTransaction[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    summary: {
      totalIncome: number;
      totalExpense: number;
      netCashflow: number;
    };
  };
};

export type FormattedTransaction = {
  id: string;
  userId: string;
  accountId: string | null;
  type: string;
  amount: number;
  currency: string;
  categoryId: number;
  category: string | null;
  description: string;
  date: string;
  createdAt: string;
  updatedAt: string;
};

export type TransactionStatsFilters = {
  userId: string;
  accountId?: string;
  from?: string;
  to?: string;
};
export type CategorySpendingChange = {
  id: number | null;
  label: string;
  currentAmount: number;
  previousAmount: number;
  amountChange: number;
  percentageChange: number | null;
};

export type SpendingChanges = {
  increases: CategorySpendingChange[];
  decreases: CategorySpendingChange[];
};

export type TransactionStats = {
  summary: {
    totalIncome: number;
    totalExpense: number;
    netSavings: number;
    savingsRate: number;
  };
  categories: {
    id: number | null;
    label: string;
    amount: number;
    percentage: number;
  }[];
  daily: {
    date: string;
    income: number;
    expense: number;
  }[];
  spendingChanges: SpendingChanges;
};
