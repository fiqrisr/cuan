import { BadRequestError } from './error';

export const MONEY_SCALE_DIGITS = 4;
export const MONEY_SCALE = 10_000;
export const MAX_MONEY_UNITS = Number.MAX_SAFE_INTEGER;
export const MAX_MONEY_AMOUNT = Math.floor(MAX_MONEY_UNITS / MONEY_SCALE);

export type MoneyInput = string | number;

function parseDecimal(value: MoneyInput): { negative: boolean; whole: string; fraction: string } {
  let raw: string;

  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new BadRequestError('Invalid amount');
    }
    raw = String(value);
  } else {
    raw = value.trim();
  }

  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(raw);
  if (!match) {
    throw new BadRequestError('Invalid amount');
  }

  const fraction = match[3] ?? '';
  if (fraction.length > MONEY_SCALE_DIGITS) {
    throw new BadRequestError(`Amount supports at most ${MONEY_SCALE_DIGITS} decimal places`);
  }

  return {
    negative: match[1] === '-',
    whole: match[2],
    fraction: fraction.padEnd(MONEY_SCALE_DIGITS, '0'),
  };
}

export function parseMoneyToUnits(value: MoneyInput): number {
  const { negative, whole, fraction } = parseDecimal(value);
  return finalizeUnits(Number(whole) * MONEY_SCALE + Number(fraction), negative);
}

export function parsePositiveMoneyToUnits(value: MoneyInput): number {
  const units = parseMoneyToUnits(value);
  if (units <= 0) {
    throw new BadRequestError('Amount must be greater than zero');
  }
  return units;
}

function finalizeUnits(units: number, negative: boolean): number {
  if (!Number.isSafeInteger(units) || units > MAX_MONEY_UNITS) {
    throw new BadRequestError('Amount exceeds the maximum supported value');
  }
  return negative && units !== 0 ? -units : units;
}

export function formatMoneyUnits(units: number): string {
  if (!Number.isSafeInteger(units)) {
    throw new BadRequestError('Invalid money units');
  }
  const negative = units < 0;
  const abs = Math.abs(units);
  const whole = Math.trunc(abs / MONEY_SCALE);
  const remainder = abs % MONEY_SCALE;
  if (remainder === 0) {
    return `${negative ? '-' : ''}${whole}`;
  }
  const fraction = String(remainder).padStart(MONEY_SCALE_DIGITS, '0').replace(/0+$/, '');
  return `${negative ? '-' : ''}${whole}.${fraction}`;
}

export function unitsToNumber(units: number): number {
  return units / MONEY_SCALE;
}

export function addMoneyUnits(a: number, b: number): number {
  return finalizeUnits(a + b, a + b < 0);
}

export function subtractMoneyUnits(a: number, b: number): number {
  return addMoneyUnits(a, -b);
}

export function compareMoneyUnits(a: number, b: number): number {
  return a - b;
}

export function sumMoneyUnits(values: Iterable<number>): number {
  let total = 0;
  for (const value of values) {
    total += value;
    if (!Number.isSafeInteger(total)) {
      throw new BadRequestError('Amount exceeds the maximum supported value');
    }
  }
  return total;
}

export function signedImpact(type: 'expense' | 'income', units: number): number {
  return type === 'expense' ? -units : units;
}
