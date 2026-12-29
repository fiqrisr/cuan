import { describe, expect, it } from 'bun:test';
import {
  addMoneyUnits,
  compareMoneyUnits,
  formatMoneyUnits,
  MAX_MONEY_AMOUNT,
  parseMoneyToUnits,
  parsePositiveMoneyToUnits,
  subtractMoneyUnits,
  sumMoneyUnits,
  unitsToNumber,
} from '@/lib/money';

describe('money utility', () => {
  it('adds fractional amounts without floating-point drift', () => {
    const a = parseMoneyToUnits('0.1');
    const b = parseMoneyToUnits('0.2');

    expect(a).toBe(1000);
    expect(b).toBe(2000);
    expect(addMoneyUnits(a, b)).toBe(3000);
    expect(unitsToNumber(addMoneyUnits(a, b))).toBe(0.3);
    expect(formatMoneyUnits(addMoneyUnits(a, b))).toBe('0.3');
  });

  it('parses and formats negative balances', () => {
    const units = parseMoneyToUnits('-125.5');

    expect(units).toBe(-1_255_000);
    expect(formatMoneyUnits(units)).toBe('-125.5');
  });

  it('trims trailing fractional zeros in formatted strings', () => {
    expect(formatMoneyUnits(parseMoneyToUnits('1000.0000'))).toBe('1000');
    expect(formatMoneyUnits(parseMoneyToUnits('1000.5000'))).toBe('1000.5');
    expect(formatMoneyUnits(parseMoneyToUnits('1000.0500'))).toBe('1000.05');
    expect(formatMoneyUnits(parseMoneyToUnits('0'))).toBe('0');
  });

  it('rejects precision above four fractional digits', () => {
    expect(() => parseMoneyToUnits('1.23456')).toThrow(/at most 4 decimal places/);
    expect(() => parseMoneyToUnits(0.12345)).toThrow(/at most 4 decimal places/);
  });

  it('rejects non-positive transaction amounts', () => {
    expect(() => parsePositiveMoneyToUnits('0')).toThrow(/greater than zero/);
    expect(() => parsePositiveMoneyToUnits('-1.5')).toThrow(/greater than zero/);
  });

  it('rejects values above the safe integer bound', () => {
    expect(() => parseMoneyToUnits(MAX_MONEY_AMOUNT + 1)).toThrow(/maximum supported value/);
    expect(MAX_MONEY_AMOUNT).toBeGreaterThan(0);
  });

  it('supports aggregate and comparison helpers', () => {
    expect(sumMoneyUnits([parseMoneyToUnits('0.1'), parseMoneyToUnits('0.2')])).toBe(3000);
    expect(subtractMoneyUnits(parseMoneyToUnits('10'), parseMoneyToUnits('2.5'))).toBe(75_000);
    expect(compareMoneyUnits(parseMoneyToUnits('10'), parseMoneyToUnits('2'))).toBeGreaterThan(0);
  });
});
