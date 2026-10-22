import { describe, expect, test } from 'bun:test';
import React from 'react';
import { renderToString } from 'react-dom/server';
import '@/core/i18n';
import i18n from '@/core/i18n';
import type { SpendingChanges } from '../types';
import { SpendingInsights } from './spending-insights';

describe('SpendingInsights', () => {
  const mockChanges: SpendingChanges = {
    increases: [
      {
        id: 1,
        label: 'Food & Dining',
        currentAmount: 250000,
        previousAmount: 100000,
        amountChange: 150000,
        percentageChange: 150,
      },
      {
        id: 2,
        label: 'Gym Membership',
        currentAmount: 200000,
        previousAmount: 0,
        amountChange: 200000,
        percentageChange: null,
      },
    ],
    decreases: [
      {
        id: 3,
        label: 'Transportation',
        currentAmount: 20000,
        previousAmount: 80000,
        amountChange: -60000,
        percentageChange: -75,
      },
    ],
  };

  test('renders ranked increases and decreases with amounts and percentages in English', async () => {
    await i18n.changeLanguage('en');
    const html = renderToString(
      React.createElement(SpendingInsights, { spendingChanges: mockChanges }),
    );

    expect(html).toContain('Spending Changes by Category');
    expect(html).toContain('Top Increases');
    expect(html).toContain('Top Decreases');

    // Food & Dining item
    expect(html).toContain('Food &amp; Dining');
    expect(html).toContain('+150.0%');
    expect(html).toContain('+Rp150.000');
    expect(html).toContain('250.000');
    expect(html).toContain('100.000');

    // Transportation item
    expect(html).toContain('Transportation');
    expect(html).toContain('-75.0%');
    expect(html).toContain('-Rp60.000');
    expect(html).toContain('20.000');
    expect(html).toContain('80.000');
  });

  test('renders localized "New" badge for null percentageChange in English and Indonesian', async () => {
    // English
    await i18n.changeLanguage('en');
    const htmlEn = renderToString(
      React.createElement(SpendingInsights, { spendingChanges: mockChanges }),
    );
    expect(htmlEn).toContain('Gym Membership');
    expect(htmlEn).toContain('New');

    // Indonesian
    await i18n.changeLanguage('id');
    const htmlId = renderToString(
      React.createElement(SpendingInsights, { spendingChanges: mockChanges }),
    );
    expect(htmlId).toContain('Perubahan Pengeluaran per Kategori');
    expect(htmlId).toContain('Peningkatan Terbesar');
    expect(htmlId).toContain('Penurunan Terbesar');
    expect(htmlId).toContain('Gym Membership');
    expect(htmlId).toContain('Baru');
  });

  test('renders overall empty state when both increases and decreases are empty', async () => {
    await i18n.changeLanguage('en');
    const emptyChanges: SpendingChanges = {
      increases: [],
      decreases: [],
    };
    const html = renderToString(
      React.createElement(SpendingInsights, { spendingChanges: emptyChanges }),
    );

    expect(html).toContain('Spending Changes by Category');
    expect(html).toContain('No spending changes to compare for this period');
    expect(html).toContain('spending-insights-empty');
  });

  test('renders partial empty state when only one list has items', async () => {
    await i18n.changeLanguage('en');
    const onlyIncreases: SpendingChanges = {
      increases: [
        {
          id: 1,
          label: 'Shopping',
          currentAmount: 500000,
          previousAmount: 100000,
          amountChange: 400000,
          percentageChange: 400,
        },
      ],
      decreases: [],
    };
    const html = renderToString(
      React.createElement(SpendingInsights, { spendingChanges: onlyIncreases }),
    );

    expect(html).toContain('Shopping');
    expect(html).toContain('No spending decreases in this period');
  });
});
