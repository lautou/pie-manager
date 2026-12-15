// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, it, expect } from 'vitest';
import type { Broker, Product, Transaction } from '../types';
import {
  setFeeAmount, feeLinesFromLinked, defaultFeeLines, feeLinesPayload,
  feeLineEur, totalFeesEur, eligibleFeeProducts,
} from './feeLines';

const product = (ticker: string, currency: string, category = 'Frais') =>
  ({ ticker, name: ticker, category, currency, is_ttf_eligible: false }) as Product;
const PRODUCTS = [
  product('FRAIS.COURTAGE.EUR', 'EUR'), product('FRAIS.COURTAGE.USD', 'USD'),
  product('FRAIS.COURTAGE.JPY', 'JPY'), product('AAPL', 'USD', 'Actif'),
];

describe('setFeeAmount', () => {
  const lines = [{ ticker: 'A', amount: 1 }, { ticker: 'B', amount: 2 }];

  it('updates the matching line only', () => {
    expect(setFeeAmount(lines, 'B', 5)).toEqual([{ ticker: 'A', amount: 1 }, { ticker: 'B', amount: 5 }]);
  });

  it('returns the same array when the amount is unchanged', () => {
    expect(setFeeAmount(lines, 'A', 1)).toBe(lines);
  });

  it('appends a missing line with a non-zero amount, but never a zero one', () => {
    expect(setFeeAmount(lines, 'C', 3)).toEqual([...lines, { ticker: 'C', amount: 3 }]);
    expect(setFeeAmount(lines, 'C', 0)).toBe(lines);
  });
});

describe('feeLinesFromLinked', () => {
  it('maps linked fees by id order to their ticker and native amount (unit_price)', () => {
    const fees = [
      { id: 9, ticker: 'FRAIS.BOURSE.USD', unit_price: 0.03, total_amount_eur: -0.02 },
      { id: 3, ticker: 'FRAIS.COURTAGE.USD', unit_price: 7.95, total_amount_eur: -7.31 },
    ] as Transaction[];
    expect(feeLinesFromLinked(fees)).toEqual([
      { ticker: 'FRAIS.COURTAGE.USD', amount: 7.95 },
      { ticker: 'FRAIS.BOURSE.USD', amount: 0.03 },
    ]);
  });
});

describe('defaultFeeLines', () => {
  it('turns the broker default tickers into empty lines', () => {
    expect(defaultFeeLines({ default_fee_tickers: ['X', 'Y'] } as Broker)).toEqual([
      { ticker: 'X', amount: 0 }, { ticker: 'Y', amount: 0 },
    ]);
  });

  it('gives no lines for no broker or no defaults', () => {
    expect(defaultFeeLines(null)).toEqual([]);
    expect(defaultFeeLines({ default_fee_tickers: null } as Broker)).toEqual([]);
  });
});

describe('feeLinesPayload', () => {
  it('keeps only lines with a product and a positive amount', () => {
    expect(feeLinesPayload([
      { ticker: 'A', amount: 2 }, { ticker: '', amount: 4 }, { ticker: 'B', amount: 0 },
    ])).toEqual([{ ticker: 'A', amount: 2 }]);
  });
});

describe('EUR equivalents', () => {
  it('uses the amount as is for EUR (or unknown) products and the rate otherwise', () => {
    expect(feeLineEur({ ticker: 'FRAIS.COURTAGE.EUR', amount: 2 }, PRODUCTS, 0.9)).toBe(2);
    expect(feeLineEur({ ticker: '', amount: 2 }, PRODUCTS, 0.9)).toBe(2);
    expect(feeLineEur({ ticker: 'FRAIS.COURTAGE.USD', amount: 10 }, PRODUCTS, 0.9)).toBeCloseTo(9);
  });

  it('sums every line', () => {
    expect(totalFeesEur([
      { ticker: 'FRAIS.COURTAGE.EUR', amount: 2 }, { ticker: 'FRAIS.COURTAGE.USD', amount: 10 },
    ], PRODUCTS, 0.9)).toBeCloseTo(11);
  });
});

describe('eligibleFeeProducts', () => {
  it('keeps fee products in EUR or the transaction currency', () => {
    expect(eligibleFeeProducts(PRODUCTS, 'USD').map(p => p.ticker)).toEqual(['FRAIS.COURTAGE.EUR', 'FRAIS.COURTAGE.USD']);
    expect(eligibleFeeProducts(PRODUCTS, 'EUR').map(p => p.ticker)).toEqual(['FRAIS.COURTAGE.EUR']);
  });
});
