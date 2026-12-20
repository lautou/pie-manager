// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Tests for TransactionsPage's automatic fee estimate on a trade: courtage and TTF (including
 * the configured ttf_rate) and the Revolut FX weekday/weekend notice.
 * Shared setup: tests/utils/transactions-page-mocks.tsx.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { pfTableStubs, pfIconStubs } from '../../tests/utils/patternfly-mocks';
import { makeProduct, makeBroker } from '../../tests/utils/factories';
import {
  fillField,
  formSelect,
  frDatePickerMock,
  mockTransactionsPage,
  openNewTransactionForm,
  submitForm,
  transactionsFormatOverrides,
  transactionsPfCoreMock,
  transactionsQueriesMock,
  transactionsRouterMock,
  txQueries,
} from '../../tests/utils/transactions-page-mocks';
import * as commissionModule from '../utils/commission';

vi.mock('react-router-dom', () => transactionsRouterMock);
vi.mock('@patternfly/react-core', () => transactionsPfCoreMock);
vi.mock('@patternfly/react-table', () => pfTableStubs);
vi.mock('@patternfly/react-icons', () => pfIconStubs);
vi.mock('../components/FrDatePicker', () => frDatePickerMock);
vi.mock('../utils/format', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../utils/format')>()),
  ...transactionsFormatOverrides,
}));
vi.mock('../api/queries', () => transactionsQueriesMock());

const mockSystemSettings = txQueries.systemSettings;

const mockAccount = makeBroker({ id: 1, name: 'Degiro', currency: 'EUR' });
const ttfProduct = makeProduct({ ticker: 'MSFT', name: 'Microsoft', category: 'Actif', instrument_type: 'Action', currency: 'EUR', is_ttf_eligible: true });

import TransactionsPage from './TransactionsPage';

type User = ReturnType<typeof userEvent.setup>;

/** Fills a new trade of 10 × 100 € (sell when asked) and submits it; returns the fees sent. */
async function submitTradeOf1000Eur(user: User, create: ReturnType<typeof vi.fn>, sell = false) {
  const modal = await openNewTransactionForm(user);
  if (sell) await user.click(modal.getByRole('button', { name: '📈 Vente' }));
  await user.selectOptions(formSelect('Compte'), '1');
  await user.selectOptions(formSelect('Ticker'), 'MSFT');
  fillField('tx-quantity', '10');
  fillField('tx-unit-price', '100');
  await submitForm(user);
  await waitFor(() => expect(create).toHaveBeenCalled());
  return create.mock.calls[0][0].fees as { ticker: string; amount: number }[];
}

describe('TransactionsPage — courtage and TTF estimate', () => {
  const accountWithFees = makeBroker({
    id: 1, name: 'Degiro', currency: 'EUR', commission_schedule: [{ up_to: null, type: 'percent', value: 0.005 }],
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("a buy of a TTF-eligible product estimates the broker's courtage and the TTF", async () => {
    const { create } = mockTransactionsPage({ brokers: [accountWithFees], products: [ttfProduct] });
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    const fees = await submitTradeOf1000Eur(user, create);
    expect(fees).toEqual([{ ticker: 'FRAIS.COURTAGE.EUR', amount: 5 }, { ticker: 'FRAIS.TTF.EUR', amount: 4 }]);
  }, 10000);

  it('a sell estimates the courtage but no TTF, even on a TTF-eligible product', async () => {
    const { create } = mockTransactionsPage({ brokers: [accountWithFees], products: [ttfProduct] });
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    const fees = await submitTradeOf1000Eur(user, create, true);
    expect(fees).toEqual([{ ticker: 'FRAIS.COURTAGE.EUR', amount: 5 }]);
  }, 10000);
});

describe('TransactionsPage — TTF estimate uses the configured rate', () => {
  let create: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    for (const key of Object.keys(mockSystemSettings)) delete mockSystemSettings[key];
    ({ create } = mockTransactionsPage({ brokers: [mockAccount], products: [ttfProduct] }));
  });

  it('applies the ttf_rate system setting', async () => {
    mockSystemSettings.ttf_rate = '0.003';
    render(<TransactionsPage />);
    const fees = await submitTradeOf1000Eur(userEvent.setup({ delay: null }), create);
    expect(fees).toContainEqual({ ticker: 'FRAIS.TTF.EUR', amount: 3 });
  }, 10000);

  it('falls back to 0.4% when the setting is unset', async () => {
    render(<TransactionsPage />);
    const fees = await submitTradeOf1000Eur(userEvent.setup({ delay: null }), create);
    expect(fees).toContainEqual({ ticker: 'FRAIS.TTF.EUR', amount: 4 });
  }, 10000);

  it("shows the backend's error detail, not Axios's generic message, when saving fails", async () => {
    create.mockRejectedValue({
      message: 'Request failed with status code 400',
      response: { data: { detail: 'This account holds no EUR cash' } },
    });
    render(<TransactionsPage />);
    await submitTradeOf1000Eur(userEvent.setup({ delay: null }), create);
    expect(await screen.findByText('This account holds no EUR cash')).toBeInTheDocument();
  }, 10000);
});

describe('TransactionsPage — Revolut FX weekend-surcharge notice', () => {
  const fxAccount = makeBroker({
    id: 1, name: 'Revolut', currency: 'EUR', monthly_free_eur: 1000, above_monthly_rate: 0.01, weekend_rate: 0.02,
  });
  const jpyProduct = makeProduct({ ticker: 'JPYEUR=X', name: 'Yen/Euro', category: 'Cash', currency: 'JPY' });

  beforeEach(() => {
    vi.clearAllMocks();
    mockTransactionsPage({ brokers: [fxAccount], products: [jpyProduct] });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function openFxConversion(user: User) {
    const modal = await openNewTransactionForm(user);
    await user.selectOptions(formSelect('Compte'), '1');
    await user.selectOptions(formSelect('Ticker'), 'JPYEUR=X');
    fillField('tx-quantity', '50000');
    fillField('tx-unit-price', '0.0064');
    return modal;
  }

  it('a weekday Revolut FX conversion shows this month\'s volume against the free allowance', async () => {
    vi.spyOn(commissionModule, 'isWeekendNewYork').mockReturnValue(false);
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    const modal = await openFxConversion(user);
    expect(modal.getByText(/0\s€ échangés ce mois \/ 1\s000\s€ gratuits/)).toBeInTheDocument();
    expect(modal.queryByText(/Week-end NY/)).not.toBeInTheDocument();
  }, 10000);

  it('a weekend Revolut FX conversion shows the weekend-surcharge warning with its rate', async () => {
    vi.spyOn(commissionModule, 'isWeekendNewYork').mockReturnValue(true);
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    const modal = await openFxConversion(user);
    expect(modal.getByText(/⚠️ Week-end NY — change payant \(2,0 %\)/)).toBeInTheDocument();
    expect(modal.queryByText(/échangés ce mois/)).not.toBeInTheDocument();
  }, 10000);
});
