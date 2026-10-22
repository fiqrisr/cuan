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

export type DashboardStats = {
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

export type DashboardStatsResponse = {
  data: DashboardStats;
};
