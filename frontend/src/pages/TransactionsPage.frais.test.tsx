// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Tests for TransactionsPage's Frais (fee) transaction form: its forfait / par unité toggle, and
 * how the edit form initialises it from an existing row (quantity -1 = forfait, any other
 * quantity = par unité). Shared setup: tests/utils/transactions-page-mocks.tsx.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { pfTableStubs, pfIconStubs } from '../../tests/utils/patternfly-mocks';
import { makeProduct, makeTransaction, makeBroker } from '../../tests/utils/factories';
import {
  fillField,
  formSelect,
  frDatePickerMock,
  mockTransactionsPage,
  openEditForm,
  openNewTransactionForm,
  submitForm,
  transactionsFormatOverrides,
  transactionsPfCoreMock,
  transactionsQueriesMock,
  transactionsRouterMock,
} from '../../tests/utils/transactions-page-mocks';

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

const mockAccount = makeBroker({ id: 1, name: 'Degiro', currency: 'EUR' });
const mockProduct = makeProduct({ ticker: 'COURTAGE', name: 'Frais de courtage', category: 'Frais', currency: 'EUR' });

const fraisTx = (quantity: number, unit_price: number) => makeTransaction({
  id: 10, date: '2024-01-15', type: 'Frais', ticker: 'COURTAGE', currency: 'EUR', exchange_rate: 1.0,
  quantity, unit_price, unit_price_eur: unit_price, total_amount: quantity * unit_price, total_amount_eur: quantity * unit_price,
});

const FLAT_DESC = 'Montant total fixe (taxe, frais de garde…)';
const PER_UNIT_DESC = "Frais proportionnel — saisir le nombre d'unités et le tarif unitaire";

import TransactionsPage from './TransactionsPage';

describe('TransactionsPage — the edit form starts a Frais row in its recorded fee mode', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('a Frais row with quantity -1 opens in forfait mode: a total, no quantity', async () => {
    mockTransactionsPage({ transactions: [fraisTx(-1, 9.99)], brokers: [mockAccount], products: [mockProduct] });
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);

    const modal = await openEditForm(user);
    expect(modal.getByText(FLAT_DESC)).toBeInTheDocument();
    expect(modal.getByText('Total')).toBeInTheDocument();
    expect(document.getElementById('tx-quantity')).toBeNull();
    expect(document.getElementById('tx-unit-price')).toHaveValue(9.99);
  }, 10000);

  it('a Frais row with quantity -5 opens in par unité mode: its quantity and unit price', async () => {
    mockTransactionsPage({ transactions: [fraisTx(-5, 2)], brokers: [mockAccount], products: [mockProduct] });
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);

    const modal = await openEditForm(user);
    expect(modal.getByText(PER_UNIT_DESC)).toBeInTheDocument();
    expect(modal.getByText('Prix unitaire')).toBeInTheDocument();
    expect(document.getElementById('tx-quantity')).toHaveValue(5);
  }, 10000);
});

describe('TransactionsPage — Frais forfait / par unité toggle', () => {
  let create: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    ({ create } = mockTransactionsPage({ brokers: [mockAccount], products: [mockProduct] }));
  });

  async function openNewFrais(user: ReturnType<typeof userEvent.setup>) {
    const modal = await openNewTransactionForm(user);
    await user.selectOptions(formSelect('Type'), 'Frais');
    await user.selectOptions(formSelect('Compte'), '1');
    await user.selectOptions(formSelect('Ticker'), 'COURTAGE');
    return modal;
  }

  it('a new Frais row starts in forfait mode and is sent with quantity -1', async () => {
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    const modal = await openNewFrais(user);
    expect(modal.getByText(FLAT_DESC)).toBeInTheDocument();
    expect(document.getElementById('tx-quantity')).toBeNull();

    fillField('tx-unit-price', '12');
    await submitForm(user);
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ type: 'Frais', quantity: -1, unit_price: 12 }));
  }, 10000);

  it('par unité shows the fee quantity note and sends the typed quantity, negative', async () => {
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    const modal = await openNewFrais(user);

    await user.click(modal.getByRole('button', { name: '✖️ Par unité' }));
    expect(modal.getByText(PER_UNIT_DESC)).toBeInTheDocument();
    expect(modal.getByText("⚠️ Nombre d'unités (le signe négatif est appliqué automatiquement)")).toBeInTheDocument();
    fillField('tx-quantity', '4');
    fillField('tx-unit-price', '2');
    await submitForm(user);
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ type: 'Frais', quantity: -4, unit_price: 2 }));
  }, 10000);

  it('clicking Forfait goes back to forfait mode and resets the quantity to 1', async () => {
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    const modal = await openNewFrais(user);

    await user.click(modal.getByRole('button', { name: '✖️ Par unité' }));
    fillField('tx-quantity', '4');
    await user.click(modal.getByRole('button', { name: '💶 Forfait' }));
    expect(modal.getByText(FLAT_DESC)).toBeInTheDocument();
    expect(document.getElementById('tx-quantity')).toBeNull();

    await user.click(modal.getByRole('button', { name: '✖️ Par unité' }));
    expect(document.getElementById('tx-quantity')).toHaveValue(1);
  }, 10000);
});
