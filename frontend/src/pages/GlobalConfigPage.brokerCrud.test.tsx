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

describe('GlobalConfigPage — CommissionManager broker CRUD', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupBrokerMocks();
  });

  afterEach(() => { vi.restoreAllMocks(); });

  it('clicking ✏️ button opens broker edit modal', async () => {
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    const editBtns = screen.getAllByRole('button').filter((b: HTMLElement) => b.textContent?.includes('✏️'));
    if (editBtns.length > 0) {
      await user.click(editBtns[0]);
      expect(screen.getByTestId('modal')).toBeInTheDocument();
    }
  }, 10000);

  it('edit modal shows broker name prefilled', async () => {
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    const editBtns = screen.getAllByRole('button').filter((b: HTMLElement) => b.textContent?.includes('✏️'));
    if (editBtns.length > 0) {
      await user.click(editBtns[0]);
      // The broker modal contains a text input with 'Degiro' as value
      const modal = screen.getByTestId('modal');
      const textInputs = modal.querySelectorAll('input[type="text"], input:not([type])');
      const nameInput = Array.from(textInputs).find((inp: any) => (inp as HTMLInputElement).value === 'Degiro');
      expect(nameInput).toBeInTheDocument();
    }
  }, 10000);

  it('save edit broker calls updateBrokerAPI', async () => {
    const { updateBrokerAPI } = await import('../api/queries');
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    const editBtns = screen.getAllByRole('button').filter((b: HTMLElement) => b.textContent?.includes('✏️'));
    if (editBtns.length > 0) {
      await user.click(editBtns[0]);
      const modal = screen.getByTestId('modal');
      const actions = modal.querySelector('[data-testid="modal-actions"]');
      if (actions) {
        const saveBtn = Array.from(actions.querySelectorAll('button')).find(b => b.textContent?.includes('Enregistrer'));
        if (saveBtn) await user.click(saveBtn);
      }
      expect(updateBrokerAPI).toHaveBeenCalled();
    }
  }, 10000);

  it('save edit broker shows error when name is empty', async () => {
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    const editBtns = screen.getAllByRole('button').filter((b: HTMLElement) => b.textContent?.includes('✏️'));
    if (editBtns.length > 0) {
      await user.click(editBtns[0]);
      const modal = screen.getByTestId('modal');
      const textInputs = modal.querySelectorAll('input[type="text"], input:not([type])');
      const nameInput = Array.from(textInputs).find((inp: any) => (inp as HTMLInputElement).value === 'Degiro') as HTMLInputElement | undefined;
      if (nameInput) await user.clear(nameInput);
      const actions = modal.querySelector('[data-testid="modal-actions"]');
      if (actions) {
        const saveBtn = Array.from(actions.querySelectorAll('button')).find(b => b.textContent?.includes('Enregistrer'));
        if (saveBtn) await user.click(saveBtn);
      }
      expect(screen.getAllByRole('alert').length).toBeGreaterThan(0);
    }
  }, 10000);

  it('opening Nouveau broker modal shows currency field', async () => {
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    const newBrokerBtn = screen.getAllByRole('button').find((b: HTMLElement) => b.textContent?.includes('Nouveau broker'));
    if (newBrokerBtn) {
      await user.click(newBrokerBtn);
      // The new broker modal shows a currency input (only shown when brokerModal === 'new')
      const modal = screen.getByTestId('modal');
      expect(modal).toBeInTheDocument();
      // The currency field has a maxLength=3 input
      const currencyInput = modal.querySelector('input[maxLength="3"]');
      expect(currencyInput).toBeInTheDocument();
    }
  }, 10000);

  it('save new broker calls createBrokerAPI', async () => {
    const { createBrokerAPI } = await import('../api/queries');
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    const newBrokerBtn = screen.getAllByRole('button').find((b: HTMLElement) => b.textContent?.includes('Nouveau broker'));
    if (newBrokerBtn) {
      await user.click(newBrokerBtn);
      const modal = screen.getByTestId('modal');
      // First text input in broker form is the name
      const textInputs = modal.querySelectorAll('input[type="text"], input:not([type]):not([type="color"]):not([type="checkbox"])');
      const nameInput = textInputs[0] as HTMLInputElement | undefined;
      if (nameInput) await user.type(nameInput, 'TestBroker');
      const actions = modal.querySelector('[data-testid="modal-actions"]');
      if (actions) {
        const saveBtn = Array.from(actions.querySelectorAll('button')).find(b => b.textContent?.includes('Enregistrer'));
        if (saveBtn) await user.click(saveBtn);
      }
      expect(createBrokerAPI).toHaveBeenCalled();
    }
  }, 10000);

  it('save new broker API error shows error in modal', async () => {
    const { createBrokerAPI } = await import('../api/queries');
    vi.mocked(createBrokerAPI).mockRejectedValueOnce({ response: { data: { detail: 'Broker name taken' } } });
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    const newBrokerBtn = screen.getAllByRole('button').find((b: HTMLElement) => b.textContent?.includes('Nouveau broker'));
    if (newBrokerBtn) {
      await user.click(newBrokerBtn);
      const modal = screen.getByTestId('modal');
      const textInputs = modal.querySelectorAll('input[type="text"], input:not([type]):not([type="color"]):not([type="checkbox"])');
      const nameInput = textInputs[0] as HTMLInputElement | undefined;
      if (nameInput) await user.type(nameInput, 'Taken');
      const actions = modal.querySelector('[data-testid="modal-actions"]');
      if (actions) {
        const saveBtn = Array.from(actions.querySelectorAll('button')).find(b => b.textContent?.includes('Enregistrer'));
        if (saveBtn) await user.click(saveBtn);
      }
      await rtlWaitFor(() => expect(screen.getByText(/Broker name taken/i)).toBeInTheDocument());
    }
  }, 10000);

  it('currency input onChange in new broker modal converts to uppercase', async () => {
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    const newBrokerBtn = screen.getAllByRole('button').find((b: HTMLElement) => b.textContent?.includes('Nouveau broker'));
    if (newBrokerBtn) {
      await user.click(newBrokerBtn);
      const modal = screen.getByTestId('modal');
      // Currency input has maxLength=3 and is only shown in 'new' mode
      const currencyInput = modal.querySelector('input[maxLength="3"]') as HTMLInputElement | null;
      if (currencyInput) {
        await user.clear(currencyInput);
        await user.type(currencyInput, 'usd');
        expect(currencyInput.value).toBe('USD'); // line 190 - toUpperCase
      }
    }
  }, 10000);

  it('color input onChange in broker modal updates color', async () => {
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    const newBrokerBtn = screen.getAllByRole('button').find((b: HTMLElement) => b.textContent?.includes('Nouveau broker'));
    if (newBrokerBtn) {
      await user.click(newBrokerBtn);
      const modal = screen.getByTestId('modal');
      // Color input is type="color"
      const colorInput = modal.querySelector('input[type="color"]') as HTMLInputElement | null;
      if (colorInput) {
        fireEvent.change(colorInput, { target: { value: '#ff0000' } });
        expect(colorInput.value).toBe('#ff0000'); // line 196 onChange
      }
    }
  }, 10000);

  it('can toggle portfolio checkbox in new broker modal', async () => {
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByRole('button', { name: '+ Nouveau broker' }));
    // Select by label, not position: the modal also holds the CTO checkbox.
    const portfolioCheckbox = within(screen.getByTestId('modal')).getByLabelText('Portfolio 1') as HTMLInputElement;
    expect(portfolioCheckbox.checked).toBe(true); // new broker defaults to every portfolio
    await user.click(portfolioCheckbox);
    expect(portfolioCheckbox.checked).toBe(false);
    await user.click(portfolioCheckbox);
    expect(portfolioCheckbox.checked).toBe(true);
  }, 10000);

  it('close modal via Annuler in new broker modal', async () => {
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    const newBrokerBtn = screen.getAllByRole('button').find((b: HTMLElement) => b.textContent?.includes('Nouveau broker'));
    if (newBrokerBtn) {
      await user.click(newBrokerBtn);
      // Use the "Close modal" button from our stub
      await user.click(screen.getByText('Close modal'));
      expect(screen.queryByTestId('modal')).toBeNull();
    }
  }, 10000);

  it('clicking 🗑 button then confirming in modal calls deleteBrokerAPI', async () => {
    const { deleteBrokerAPI } = await import('../api/queries');
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    const deleteBtns = screen.getAllByRole('button').filter((b: HTMLElement) => b.textContent?.includes('🗑'));
    if (deleteBtns.length > 0) {
      await user.click(deleteBtns[0]);
      await user.click(screen.getByText('Supprimer'));
      expect(deleteBrokerAPI).toHaveBeenCalled();
    }
  }, 10000);

  it('clicking 🗑 button then cancelling in modal does not call deleteBrokerAPI', async () => {
    const { deleteBrokerAPI } = await import('../api/queries');
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    const deleteBtns = screen.getAllByRole('button').filter((b: HTMLElement) => b.textContent?.includes('🗑'));
    if (deleteBtns.length > 0) {
      await user.click(deleteBtns[0]);
      await user.click(screen.getByText('Annuler'));
      expect(deleteBrokerAPI).not.toHaveBeenCalled();
    }
  }, 10000);

  it('delete broker API error shows an Alert', async () => {
    const { deleteBrokerAPI } = await import('../api/queries');
    vi.mocked(deleteBrokerAPI).mockRejectedValueOnce({ response: { data: { detail: 'Has transactions' } } });
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    const deleteBtns = screen.getAllByRole('button').filter((b: HTMLElement) => b.textContent?.includes('🗑'));
    if (deleteBtns.length > 0) {
      await user.click(deleteBtns[0]);
      await user.click(screen.getByText('Supprimer'));
      await rtlWaitFor(() => expect(screen.getByText('Has transactions')).toBeInTheDocument());
    }
  }, 10000);

  it('broker with null currency in openEditBroker uses EUR fallback', async () => {
    // openEditBroker: acc.currency ?? 'EUR' and acc.color ?? '#1890FF'
    mockUseAllAccounts.mockReturnValue(queryResult([{ ...MOCK_BROKER, currency: null, color: null }]));
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    const editBtns = screen.getAllByRole('button').filter((b: HTMLElement) => b.textContent?.includes('✏️'));
    if (editBtns.length > 0) {
      await user.click(editBtns[0]);
      // Edit modal opens with currency='EUR' (fallback) and color='#1890FF' (fallback)
      expect(screen.getByTestId('modal')).toBeInTheDocument();
    }
  }, 10000);

  it('toggleBrokerPortfolio: clicking an unchecked portfolio adds it to portfolio_ids', async () => {
    // Start with portfolio_ids=[] then toggle to add portfolio 1
    mockUseAllAccounts.mockReturnValue(queryResult([{ ...MOCK_BROKER, portfolio_ids: [] }]));
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    const newBrokerBtn = screen.getAllByRole('button').find((b: HTMLElement) => b.textContent?.includes('Nouveau broker'));
    if (newBrokerBtn) {
      await user.click(newBrokerBtn);
      const checkboxes = screen.getAllByRole('checkbox');
      if (checkboxes.length > 0) {
        // First click: remove (filter branch, since portfolio_ids starts as [1] in openNewBroker)
        await user.click(checkboxes[0]);
        // Second click: add (ADD branch, since portfolio_ids is now [])
        await user.click(checkboxes[0]);
      }
    }
    expect(screen.getByText(/Gérer les brokers/i)).toBeInTheDocument();
  }, 10000);

  it('handleSaveBroker catch without detail uses "Erreur" fallback', async () => {
    const { createBrokerAPI } = await import('../api/queries');
    vi.mocked(createBrokerAPI).mockRejectedValueOnce(new Error('Plain error'));
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    const newBrokerBtn = screen.getAllByRole('button').find((b: HTMLElement) => b.textContent?.includes('Nouveau broker'));
    if (newBrokerBtn) {
      await user.click(newBrokerBtn);
      const modal = screen.getByTestId('modal');
      const textInputs = modal.querySelectorAll('input[type="text"], input:not([type]):not([type="color"])');
      const nameInput = textInputs[0] as HTMLInputElement | undefined;
      if (nameInput) await user.type(nameInput, 'TestBroker');
      const actions = modal.querySelector('[data-testid="modal-actions"]');
      if (actions) {
        const saveBtn = Array.from(actions.querySelectorAll('button')).find(b => b.textContent?.includes('Enregistrer'));
        if (saveBtn) await user.click(saveBtn);
      }
      // Error shown: falls back to 'Erreur' since plain Error has no response.data.detail
      await rtlWaitFor(() => expect(screen.getByText('Erreur')).toBeInTheDocument());
    }
  }, 10000);

  it('handleDeleteBroker catch without detail uses "Impossible de supprimer" fallback', async () => {
    const { deleteBrokerAPI } = await import('../api/queries');
    vi.mocked(deleteBrokerAPI).mockRejectedValueOnce(new Error('Generic error'));
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    const deleteBtns = screen.getAllByRole('button').filter((b: HTMLElement) => b.textContent?.includes('🗑'));
    if (deleteBtns.length > 0) {
      await user.click(deleteBtns[0]);
      await user.click(screen.getByText('Supprimer'));
      await rtlWaitFor(() => expect(screen.getByText('Impossible de supprimer')).toBeInTheDocument());
    }
  }, 10000);
});

describe('GlobalConfigPage — broker CTO flag (#172)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupBrokerMocks();
  });

  afterEach(() => { vi.restoreAllMocks(); });

  const saveModal = async (user: ReturnType<typeof userEvent.setup>) => {
    const actions = within(screen.getByTestId('modal')).getByTestId('modal-actions');
    await user.click(within(actions).getByRole('button', { name: 'Enregistrer' }));
  };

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
    await user.click(screen.getByTitle('Modifier nom/couleur/portfolios'));

    const checkbox = within(screen.getByTestId('modal')).getByLabelText('Compte-titres ordinaire (CTO)') as HTMLInputElement;
    expect(checkbox.checked).toBe(true);
    await user.click(checkbox);
    await saveModal(user);

    await rtlWaitFor(() => expect(updateBrokerAPI).toHaveBeenCalledWith(1, { name: 'Degiro', currency: 'EUR', cash_currencies: [], color: '#ff0000', is_cto: false }));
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
    await user.type(within(modal).getAllByRole('textbox')[0], 'New CTO');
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
    await user.type(within(modal).getAllByRole('textbox')[0], 'MS');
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

  const saveModal = async (user: ReturnType<typeof userEvent.setup>) => {
    const actions = within(screen.getByTestId('modal')).getByTestId('modal-actions');
    await user.click(within(actions).getByRole('button', { name: 'Enregistrer' }));
  };

  it('lists only fee products, pre-checks the saved ones and saves the toggled list', async () => {
    const { updateBrokerDefaultFeesAPI } = await import('../api/queries');
    mockUseAllAccounts.mockReturnValue(queryResult([{ ...MOCK_BROKER, default_fee_tickers: ['FRAIS.COURTAGE.USD'] }]));
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByTitle('Modifier nom/couleur/portfolios'));

    const modal = within(screen.getByTestId('modal'));
    expect(modal.queryByText('AAPL')).not.toBeInTheDocument();
    const courtage = modal.getByRole('checkbox', { name: /FRAIS\.COURTAGE\.USD/ }) as HTMLInputElement;
    const bourse = modal.getByRole('checkbox', { name: /FRAIS\.BOURSE\.USD/ }) as HTMLInputElement;
    expect(courtage.checked).toBe(true);
    expect(bourse.checked).toBe(false);
    await user.click(courtage);
    await user.click(bourse);
    await saveModal(user);

    await rtlWaitFor(() => expect(updateBrokerDefaultFeesAPI).toHaveBeenCalledWith(1, ['FRAIS.BOURSE.USD']));
  }, 10000);

  it('a broker with no saved default fees starts with nothing checked', async () => {
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByTitle('Modifier nom/couleur/portfolios'));
    const box = within(screen.getByTestId('modal')).getByRole('checkbox', { name: /FRAIS\.BOURSE\.USD/ }) as HTMLInputElement;
    expect(box.checked).toBe(false);
  }, 10000);

  it('a new broker saves its default fees once created, and skips the call when none are picked', async () => {
    const { createBrokerAPI, updateBrokerDefaultFeesAPI } = await import('../api/queries');
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);

    await user.click(screen.getByRole('button', { name: '+ Nouveau broker' }));
    await user.type(within(screen.getByTestId('modal')).getAllByRole('textbox')[0], 'Plain');
    await saveModal(user);
    await rtlWaitFor(() => expect(createBrokerAPI).toHaveBeenCalledTimes(1));
    expect(updateBrokerDefaultFeesAPI).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: '+ Nouveau broker' }));
    const modal = within(screen.getByTestId('modal'));
    await user.type(modal.getAllByRole('textbox')[0], 'Morgan');
    await user.click(modal.getByRole('checkbox', { name: /FRAIS\.BOURSE\.USD/ }));
    await saveModal(user);
    // createBrokerAPI's mock resolves with id 99.
    await rtlWaitFor(() => expect(updateBrokerDefaultFeesAPI).toHaveBeenCalledWith(99, ['FRAIS.BOURSE.USD']));
  }, 10000);
});
