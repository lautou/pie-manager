// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Tests for GlobalConfigPage — creating, editing and deleting a broker in the CommissionManager,
 * including its CTO flag (#172) and default fees (#173).
 * Shared setup: tests/utils/global-config-broker-mocks.tsx.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, within, waitFor as rtlWaitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { pfIconStubs } from '../../tests/utils/patternfly-mocks';
import { queryResult } from '../../tests/utils/queries-mock';
import { makeProduct } from '../../tests/utils/factories';
import { MOCK_PRODUCTS } from '../../tests/utils/global-config-fixtures';
import { DEFAULT_ENTITY_COLOR } from '../theme/chartPalette';
import {
  MOCK_BROKER,
  globalConfigPfCoreMock,
  globalConfigRouterMock,
  reactQueryClientMock,
  setupBrokerHookMocks,
} from '../../tests/utils/global-config-broker-mocks';

vi.mock('react-router-dom', () => globalConfigRouterMock);
vi.mock('@tanstack/react-query', () => reactQueryClientMock);
vi.mock('@patternfly/react-core', () => globalConfigPfCoreMock);
vi.mock('@patternfly/react-icons', () => pfIconStubs);

vi.mock('../utils/commission', () => ({
  computeCommission: vi.fn().mockReturnValue(3.5),
}));

vi.mock('../api/queries', async (importOriginal) =>
  (await import('../../tests/utils/queries-mock')).createGlobalConfigQueriesMock(await importOriginal()));

// The hooks the page reads, configured per test (shared mock: tests/utils/queries-mock.ts).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const queriesMock = vi.mocked(await import('../api/queries')) as any;
const mockUseAllAccounts = queriesMock.useAllBrokers;
const mockUseProducts = queriesMock.useProducts;
const setupBrokerMocks = () => setupBrokerHookMocks(queriesMock);

import GlobalConfigPage from './GlobalConfigPage';

type User = ReturnType<typeof userEvent.setup>;

const setup = () => {
  const user = userEvent.setup({ delay: null });
  render(<GlobalConfigPage />);
  return user;
};
const openNewBroker = async (user: User) => {
  await user.click(screen.getByRole('button', { name: '+ Nouveau broker' }));
  return screen.getByTestId('modal');
};
const openEditBroker = async (user: User) => {
  await user.click(screen.getByTitle('Modifier le broker et ses paramètres de trading'));
  return screen.getByTestId('modal');
};
const nameInput = (modal: HTMLElement) => within(modal).getByLabelText(/^Nom/) as HTMLInputElement;
const saveModal = async (user: User) => {
  const actions = within(screen.getByTestId('modal')).getByTestId('modal-actions');
  await user.click(within(actions).getByRole('button', { name: 'Enregistrer' }));
};
const confirmDeleteModal = async (user: User) => {
  await user.click(screen.getByTitle('Supprimer le broker'));
  return screen.getByTestId('modal');
};
const failure = (detail?: string) => (detail ? { response: { data: { detail } } } : new Error('Plain error'));

describe('GlobalConfigPage — CommissionManager broker CRUD', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupBrokerMocks();
  });

  afterEach(() => { vi.restoreAllMocks(); });

  it('the ✏️ button opens the edit modal pre-filled with the broker', async () => {
    const user = setup();
    const modal = await openEditBroker(user);
    expect(within(modal).getByTestId('modal-title')).toHaveTextContent('Modifier le broker — Degiro');
    expect(nameInput(modal)).toHaveValue('Degiro');
    expect(modal.querySelector('#broker-currency')).toHaveValue('EUR');
    expect(within(modal).getByText('#ff0000')).toHaveClass('gc-color-value');
    expect(within(modal).getByLabelText('Portfolio 1')).toBeChecked();
  }, 10000);

  it('saving the edit modal unchanged sends nothing and closes it', async () => {
    const { updateBrokerAPI, updateBrokerPortfoliosAPI } = await import('../api/queries');
    const user = setup();
    await openEditBroker(user);
    await saveModal(user);
    await rtlWaitFor(() => expect(screen.queryByTestId('modal')).toBeNull());
    expect(updateBrokerAPI).not.toHaveBeenCalled();
    expect(updateBrokerPortfoliosAPI).not.toHaveBeenCalled();
  }, 10000);

  it('renaming a broker sends the name alone, trimmed, then closes the modal', async () => {
    const { updateBrokerAPI, updateBrokerPortfoliosAPI } = await import('../api/queries');
    const user = setup();
    const modal = await openEditBroker(user);
    await user.clear(nameInput(modal));
    await user.type(nameInput(modal), ' Degiro NL ');
    await saveModal(user);
    await rtlWaitFor(() => expect(screen.queryByTestId('modal')).toBeNull());
    expect(updateBrokerAPI).toHaveBeenCalledTimes(1);
    expect(updateBrokerAPI).toHaveBeenCalledWith(1, { name: 'Degiro NL' });
    expect(updateBrokerPortfoliosAPI).not.toHaveBeenCalled();
  }, 10000);

  it('unticking a portfolio sends the broker\'s portfolios alone, with the broker save', async () => {
    const { updateBrokerAPI, updateBrokerPortfoliosAPI } = await import('../api/queries');
    const user = setup();
    const modal = await openEditBroker(user);
    await user.click(within(modal).getByLabelText('Portfolio 1'));
    await saveModal(user);
    await rtlWaitFor(() => expect(updateBrokerAPI).toHaveBeenCalledWith(1, { portfolio_ids: [] }));
    expect(updateBrokerPortfoliosAPI).not.toHaveBeenCalled();
  }, 10000);

  it('saving with an empty name shows "Le nom est requis" and saves nothing', async () => {
    const { updateBrokerAPI } = await import('../api/queries');
    const user = setup();
    const modal = await openEditBroker(user);
    await user.clear(nameInput(modal));
    await saveModal(user);
    expect(within(modal).getByRole('alert')).toHaveTextContent('Le nom est requis');
    expect(updateBrokerAPI).not.toHaveBeenCalled();
  }, 10000);

  it('editing a broker with no currency or colour falls back to EUR and the default colour', async () => {
    mockUseAllAccounts.mockReturnValue(queryResult([{ ...MOCK_BROKER, currency: null, color: null }]));
    const user = setup();
    const modal = await openEditBroker(user);
    expect(modal.querySelector('#broker-currency')).toHaveValue('EUR');
    expect(within(modal).getByText(DEFAULT_ENTITY_COLOR)).toHaveClass('gc-color-value');
  }, 10000);

  it('the new broker modal starts blank, in EUR, with the default colour', async () => {
    const user = setup();
    const modal = await openNewBroker(user);
    expect(within(modal).getByTestId('modal-title')).toHaveTextContent('Nouveau broker');
    expect(nameInput(modal)).toHaveValue('');
    expect(modal.querySelector('#broker-currency')).toHaveValue('EUR');
    expect(within(modal).getByText(DEFAULT_ENTITY_COLOR)).toHaveClass('gc-color-value');
  }, 10000);

  it('saving a new broker sends every field in one request, then closes', async () => {
    const { createBrokerAPI } = await import('../api/queries');
    const user = setup();
    const modal = await openNewBroker(user);
    await user.type(nameInput(modal), ' TestBroker ');
    fireEvent.change(modal.querySelector('input[type="color"]')!, { target: { value: '#00ff00' } });
    expect(within(modal).getByText('#00ff00')).toHaveClass('gc-color-value');
    await saveModal(user);
    await rtlWaitFor(() => expect(screen.queryByTestId('modal')).toBeNull());
    expect(createBrokerAPI).toHaveBeenCalledTimes(1);
    expect(createBrokerAPI).toHaveBeenCalledWith({
      name: 'TestBroker', currency: 'EUR', cash_currencies: [], color: '#00ff00', is_cto: false, portfolio_ids: [1],
      default_fee_tickers: [], commission_schedule: [], commission_sale_rate: 0, include_fees_in_cump: true,
      allowed_tickers: null, monthly_free_eur: null, above_monthly_rate: 0, weekend_rate: null,
    });
  }, 10000);

  it.each([
    ['the API detail', 'Broker name taken', 'Broker name taken'],
    ['"Erreur" when the error has no detail', undefined, 'Erreur'],
  ])('a failed save keeps the modal open and shows %s', async (_case, detail, expected) => {
    const { createBrokerAPI } = await import('../api/queries');
    vi.mocked(createBrokerAPI).mockRejectedValueOnce(failure(detail));
    const user = setup();
    const modal = await openNewBroker(user);
    await user.type(nameInput(modal), 'Taken');
    await saveModal(user);
    await rtlWaitFor(() => expect(within(modal).getByRole('alert')).toHaveTextContent(expected));
    expect(screen.getByTestId('modal')).toBe(modal);
  }, 10000);

  it('the currency input converts what is typed to uppercase', async () => {
    const user = setup();
    const modal = await openNewBroker(user);
    const currencyInput = modal.querySelector('#broker-currency') as HTMLInputElement;
    await user.clear(currencyInput);
    await user.type(currencyInput, 'usd');
    expect(currencyInput).toHaveValue('USD');
  }, 10000);

  it('a portfolio checkbox toggles the portfolio, and the saved broker carries the result', async () => {
    const { createBrokerAPI } = await import('../api/queries');
    const user = setup();
    const modal = await openNewBroker(user);
    // Select by label, not position: the modal also holds the CTO checkbox.
    const portfolioCheckbox = within(modal).getByLabelText('Portfolio 1') as HTMLInputElement;
    expect(portfolioCheckbox.checked).toBe(true); // new broker defaults to every portfolio
    await user.click(portfolioCheckbox);
    expect(portfolioCheckbox.checked).toBe(false);
    await user.click(portfolioCheckbox);
    expect(portfolioCheckbox.checked).toBe(true);
    await user.click(portfolioCheckbox);
    await user.type(nameInput(modal), 'Solo');
    await saveModal(user);
    await rtlWaitFor(() => expect(createBrokerAPI).toHaveBeenCalledWith(expect.objectContaining({ portfolio_ids: [] })));
  }, 10000);

  it.each(['Close modal', 'Annuler'])('the "%s" button closes the broker modal without saving', async (label) => {
    const { createBrokerAPI } = await import('../api/queries');
    const user = setup();
    const modal = await openNewBroker(user);
    await user.click(within(modal).getByRole('button', { name: label }));
    expect(screen.queryByTestId('modal')).toBeNull();
    expect(createBrokerAPI).not.toHaveBeenCalled();
  }, 10000);

  it('the 🗑 button asks for confirmation, confirming deletes the broker and closes the modal', async () => {
    const { deleteBrokerAPI } = await import('../api/queries');
    const user = setup();
    const modal = await confirmDeleteModal(user);
    expect(modal).toHaveTextContent('Supprimer le broker "Degiro" ?');
    expect(deleteBrokerAPI).not.toHaveBeenCalled();
    await user.click(within(modal).getByRole('button', { name: 'Supprimer' }));
    expect(deleteBrokerAPI).toHaveBeenCalledWith(1);
    await rtlWaitFor(() => expect(screen.queryByTestId('modal')).toBeNull());
  }, 10000);

  it('cancelling the delete confirmation closes it without deleting', async () => {
    const { deleteBrokerAPI } = await import('../api/queries');
    const user = setup();
    const modal = await confirmDeleteModal(user);
    await user.click(within(modal).getByRole('button', { name: 'Annuler' }));
    expect(deleteBrokerAPI).not.toHaveBeenCalled();
    expect(screen.queryByTestId('modal')).toBeNull();
  }, 10000);

  it.each([
    ['the API detail', 'Has transactions', 'Has transactions'],
    ['"Impossible de supprimer" when the error has no detail', undefined, 'Impossible de supprimer'],
  ])('a failed delete shows %s in an alert', async (_case, detail, expected) => {
    const { deleteBrokerAPI } = await import('../api/queries');
    vi.mocked(deleteBrokerAPI).mockRejectedValueOnce(failure(detail));
    const user = setup();
    const modal = await confirmDeleteModal(user);
    await user.click(within(modal).getByRole('button', { name: 'Supprimer' }));
    expect(await screen.findByText(expected)).toBeInTheDocument();
  }, 10000);
});

describe('GlobalConfigPage — broker CTO flag (#172)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupBrokerMocks();
  });

  afterEach(() => { vi.restoreAllMocks(); });

  it('shows a check mark in the CTO column only for a CTO-flagged broker', () => {
    mockUseAllAccounts.mockReturnValue(queryResult([{ ...MOCK_BROKER, is_cto: false }]));
    const { unmount } = render(<GlobalConfigPage />);
    const before = screen.queryAllByText('✓').length;
    unmount();

    mockUseAllAccounts.mockReturnValue(queryResult([{ ...MOCK_BROKER, is_cto: true }]));
    render(<GlobalConfigPage />);
    expect(screen.queryAllByText('✓').length).toBe(before + 1);
  });

  it('edit modal pre-fills the CTO checkbox and sends the toggled value', async () => {
    const { updateBrokerAPI } = await import('../api/queries');
    mockUseAllAccounts.mockReturnValue(queryResult([{ ...MOCK_BROKER, is_cto: true }]));
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByTitle('Modifier le broker et ses paramètres de trading'));

    const checkbox = within(screen.getByTestId('modal')).getByLabelText('Compte-titres ordinaire (CTO)') as HTMLInputElement;
    expect(checkbox.checked).toBe(true);
    await user.click(checkbox);
    await saveModal(user);

    await rtlWaitFor(() => expect(updateBrokerAPI).toHaveBeenCalledWith(1, { is_cto: false }));
    // The save went through and closed the modal; refreshing the Tax page's figures (they
    // depend on is_cto) is useUpdateBroker's job, covered in api/brokers.test.ts.
    await rtlWaitFor(() => expect(screen.queryByTestId('modal')).toBeNull());
  }, 10000);

  it('new broker modal defaults CTO to unchecked and sends is_cto when checked', async () => {
    const { createBrokerAPI } = await import('../api/queries');
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByRole('button', { name: '+ Nouveau broker' }));

    const modal = screen.getByTestId('modal');
    const checkbox = within(modal).getByLabelText('Compte-titres ordinaire (CTO)') as HTMLInputElement;
    expect(checkbox.checked).toBe(false);
    await user.type(nameInput(modal), 'New CTO');
    await user.click(checkbox);
    await saveModal(user);

    await rtlWaitFor(() => expect(createBrokerAPI).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'New CTO', is_cto: true }),
    ));
  }, 10000);

  it('new broker modal sends its currency and the other currencies held in cash (#186)', async () => {
    const { createBrokerAPI } = await import('../api/queries');
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByRole('button', { name: '+ Nouveau broker' }));
    const modal = screen.getByTestId('modal');
    await user.type(nameInput(modal), 'MS');
    const currency = modal.querySelector('#broker-currency') as HTMLInputElement;
    await user.clear(currency);
    await user.type(currency, 'usd');
    await user.type(modal.querySelector('#broker-cash-currencies') as HTMLInputElement, 'eur; gbp');
    await saveModal(user);
    await rtlWaitFor(() => expect(createBrokerAPI).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'MS', currency: 'USD', cash_currencies: ['EUR', 'GBP'] }),
    ));
  }, 10000);
});

describe('GlobalConfigPage — broker default fees (#173)', () => {
  const FEE_PRODUCTS = [
    ...MOCK_PRODUCTS,
    makeProduct({ ticker: 'FRAIS.COURTAGE.USD', name: 'Commission USD', category: 'Frais', fee_type: 'Courtage', currency: 'USD', is_ttf_eligible: false }),
    makeProduct({ ticker: 'FRAIS.BOURSE.USD', name: 'SEC fee', category: 'Frais', fee_type: 'Bourse', currency: 'USD', is_ttf_eligible: false }),
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    setupBrokerMocks();
    mockUseProducts.mockReturnValue({ data: FEE_PRODUCTS, refetch: vi.fn() });
  });

  it('lists only fee products, pre-checks the saved ones and saves the toggled list', async () => {
    const { updateBrokerAPI } = await import('../api/queries');
    mockUseAllAccounts.mockReturnValue(queryResult([{ ...MOCK_BROKER, default_fee_tickers: ['FRAIS.COURTAGE.USD'] }]));
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByTitle('Modifier le broker et ses paramètres de trading'));

    const modal = within(screen.getByTestId('modal'));
    expect(modal.queryByText('AAPL')).not.toBeInTheDocument();
    const courtage = modal.getByRole('checkbox', { name: /FRAIS\.COURTAGE\.USD/ }) as HTMLInputElement;
    const bourse = modal.getByRole('checkbox', { name: /FRAIS\.BOURSE\.USD/ }) as HTMLInputElement;
    expect(courtage.checked).toBe(true);
    expect(bourse.checked).toBe(false);
    await user.click(courtage);
    await user.click(bourse);
    await saveModal(user);

    await rtlWaitFor(() => expect(updateBrokerAPI).toHaveBeenCalledWith(1, { default_fee_tickers: ['FRAIS.BOURSE.USD'] }));
  }, 10000);

  it('a broker with no saved default fees starts with nothing checked', async () => {
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByTitle('Modifier le broker et ses paramètres de trading'));
    const box = within(screen.getByTestId('modal')).getByRole('checkbox', { name: /FRAIS\.BOURSE\.USD/ }) as HTMLInputElement;
    expect(box.checked).toBe(false);
  }, 10000);

  it('a new broker sends its default fees with the rest of it', async () => {
    const { createBrokerAPI, updateBrokerAPI } = await import('../api/queries');
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);

    await user.click(screen.getByRole('button', { name: '+ Nouveau broker' }));
    const modal = within(screen.getByTestId('modal'));
    await user.type(modal.getByLabelText(/^Nom/), 'Example');
    await user.click(modal.getByRole('checkbox', { name: /FRAIS\.BOURSE\.USD/ }));
    await saveModal(user);
    await rtlWaitFor(() => expect(createBrokerAPI).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Example', default_fee_tickers: ['FRAIS.BOURSE.USD'] }),
    ));
    expect(createBrokerAPI).toHaveBeenCalledTimes(1);
    expect(updateBrokerAPI).not.toHaveBeenCalled();
  }, 10000);
});
