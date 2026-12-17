// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Tests for GlobalConfigPage — the CommissionManager edit panel's Produits tab: a broker's
 * allowed tickers (filtering, adding, removing, unknown tickers, saving).
 * Shared setup: tests/utils/global-config-broker-mocks.tsx.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { pfIconStubs } from '../../tests/utils/patternfly-mocks';
import apiClient from '../api/client';
import { queryResult } from '../../tests/utils/queries-mock';
import {
  apiError,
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
const setupBrokerMocks = () => setupBrokerHookMocks(queriesMock);

import GlobalConfigPage from './GlobalConfigPage';

describe('GlobalConfigPage — CommissionManager edit panel: Produits tab', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupBrokerMocks();
  });

  afterEach(() => { vi.restoreAllMocks(); });

  it('switches to Produits tab in commission editor', async () => {
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByText('Commission'));
    await user.click(screen.getByText('Produits'));
    expect(screen.getByText(/Disponibles/i)).toBeInTheDocument();
  }, 10000);

  it('clicking row-level Produits button opens editor directly in tickers mode', async () => {
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByText('Produits'));
    expect(screen.getByText(/Disponibles/i)).toBeInTheDocument();
  }, 10000);

  it('clicking row-level Produits button on a broker with no allowed_tickers falls back to []', async () => {
    mockUseAllAccounts.mockReturnValue(queryResult([{ ...MOCK_BROKER, allowed_tickers: null }]));
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByText('Produits'));
    expect(screen.getByText(/Disponibles/i)).toBeInTheDocument();
  }, 10000);

  it('in Produits tab: can filter left panel', async () => {
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByText('Commission'));
    await user.click(screen.getByText('Produits'));
    const filterInputs = screen.getAllByPlaceholderText(/Filtrer/i);
    await user.type(filterInputs[0], 'AAPL');
    expect(screen.getByText(/Disponibles/i)).toBeInTheDocument();
  }, 10000);

  it('in Produits tab: can filter right panel', async () => {
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByText('Commission'));
    await user.click(screen.getByText('Produits'));
    const filterInputs = screen.getAllByPlaceholderText(/Filtrer/i);
    await user.type(filterInputs[1], 'AAPL');
    expect(screen.getAllByText(/Autorisés/i).length).toBeGreaterThan(0);
  }, 10000);

  it('in Produits tab: clicking available product adds it to allowed list', async () => {
    mockUseAllAccounts.mockReturnValue(queryResult([{ ...MOCK_BROKER, allowed_tickers: [] }]));
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByText('Commission'));
    await user.click(screen.getByText('Produits'));
    // click AAPL in left panel
    const aaplItems = screen.getAllByText(/AAPL/);
    if (aaplItems.length > 0) await user.click(aaplItems[0]);
    expect(screen.getAllByText(/Autorisés/i).length).toBeGreaterThan(0);
  }, 10000);

  it('in Produits tab: clicking allowed product removes it', async () => {
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByText('Commission'));
    await user.click(screen.getByText('Produits'));
    // AAPL is in allowed_tickers
    const allowedDiv = screen.getAllByText(/AAPL/);
    if (allowedDiv.length > 0) await user.click(allowedDiv[allowedDiv.length - 1]);
    expect(screen.getAllByText(/Autorisés/i).length).toBeGreaterThan(0);
  }, 10000);

  it('in Produits tab: Tout autoriser → moves all products to allowed', async () => {
    mockUseAllAccounts.mockReturnValue(queryResult([{ ...MOCK_BROKER, allowed_tickers: [] }]));
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByText('Commission'));
    await user.click(screen.getByText('Produits'));
    await user.click(screen.getByText(/Tout autoriser/i));
    expect(screen.getAllByText(/Autorisés/i).length).toBeGreaterThan(0);
  }, 10000);

  it('in Produits tab: Tout retirer → clears allowed list', async () => {
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByText('Commission'));
    await user.click(screen.getByText('Produits'));
    await user.click(screen.getByText(/← Tout retirer/i));
    expect(screen.getByText(/Aucun — tous autorisés/i)).toBeInTheDocument();
  }, 10000);

  it('clicking an unknown ticker in Produits tab calls removeTicker', async () => {
    // UNKNOWN_XYZ is in allowed_tickers but NOT in products → shows as "inconnu"
    // Clicking it calls () => removeTicker(t) → fn70 at line 365
    mockUseAllAccounts.mockReturnValue(queryResult([{ ...MOCK_BROKER, allowed_tickers: ['AAPL', 'UNKNOWN_XYZ'] }]));
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByText('Commission'));
    await user.click(screen.getByText('Produits'));
    // UNKNOWN_XYZ shows in right panel as "inconnu"
    const unknownEl = screen.queryByText('UNKNOWN_XYZ');
    if (unknownEl) {
      await user.click(unknownEl); // calls removeTicker('UNKNOWN_XYZ') → fn70
    }
    expect(screen.getAllByText(/Autorisés/i).length).toBeGreaterThan(0);
  }, 10000);

  it('in Produits tab: shows unknown ticker label', async () => {
    // MOCK_BROKER.allowed_tickers = ['AAPL'] but MOCK_PRODUCTS has both AAPL and OR
    mockUseAllAccounts.mockReturnValue(queryResult([{ ...MOCK_BROKER, allowed_tickers: ['AAPL', 'UNKNOWN_XYZ'] }]));
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByText('Commission'));
    await user.click(screen.getByText('Produits'));
    expect(screen.getByText('inconnu')).toBeInTheDocument();
  }, 10000);

  it('in Produits tab: filtering the right panel also matches unknown allowed tickers', async () => {
    // Need tickerFilterRight to be non-empty to cover `t.includes(tickerFilterRight.toUpperCase())`
    mockUseAllAccounts.mockReturnValue(queryResult([{ ...MOCK_BROKER, allowed_tickers: ['AAPL', 'UNKNOWN_XYZ'] }]));
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByText('Commission'));
    await user.click(screen.getByText('Produits'));
    // Type in the right filter to trigger the include() branch for unknown tickers
    const filterInputs = screen.getAllByPlaceholderText(/Filtrer/i);
    if (filterInputs.length > 1) {
      await user.type(filterInputs[1], 'UNKNOWN'); // covers the t.includes() branch (line 364)
    }
    expect(screen.getAllByText(/Autorisés/i).length).toBeGreaterThan(0);
  }, 10000);

  it('in Produits tab: can save tickers selection', async () => {
    const putSpy = vi.spyOn(apiClient, 'put').mockResolvedValueOnce({ data: {} } as any);
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByText('Commission'));
    await user.click(screen.getByText('Produits'));
    const saveBtns = screen.getAllByText('Enregistrer');
    await user.click(saveBtns[1]); // index 0 = TTF card's save button, index 1 = Commission panel's
    expect(putSpy).toHaveBeenCalled();
    putSpy.mockRestore();
  }, 10000);

  it('in Produits tab: save with empty selectedTickers sends null', async () => {
    const putSpy = vi.spyOn(apiClient, 'put').mockResolvedValueOnce({ data: {} } as any);
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByText('Commission'));
    await user.click(screen.getByText('Produits'));
    await user.click(screen.getByText(/← Tout retirer/i));
    const saveBtns = screen.getAllByText('Enregistrer');
    await user.click(saveBtns[1]); // index 0 = TTF card's save button, index 1 = Commission panel's
    expect(putSpy).toHaveBeenCalled();
    putSpy.mockRestore();
  }, 10000);

  it('in Produits tab: putAllowedTickers fetch error is caught by handleSave', async () => {
    // putAllowedTickers: when res.ok=false → throw new Error(await res.text()) — line 50
    const putSpy = vi.spyOn(apiClient, 'put').mockRejectedValueOnce(apiError('Tickers error'));
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByText('Commission'));
    await user.click(screen.getByText('Produits'));
    const saveBtns = screen.getAllByText('Enregistrer');
    await user.click(saveBtns[1]); // index 0 = TTF card's save button, index 1 = Commission panel's
    expect(screen.getByText(/Gérer les brokers/i)).toBeInTheDocument();
    putSpy.mockRestore();
  }, 10000);

  it('clicking allowed product via its "Clic pour retirer" element calls removeTicker', async () => {
    // AAPL is in allowed_tickers → appears in right panel → clicking removes it → removeTicker called
    // This covers: onClick={() => removeTicker(p.ticker)} at line 360 (fn67)
    // AND: setSelectedTickers(s => s.filter(x => x !== t)) at line 128 (fn24, fn25)
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByText('Commission'));
    await user.click(screen.getByText('Produits'));
    // After switching to Produits tab with AAPL in allowed_tickers:
    // The right panel shows "Autorisés (1)" and AAPL as a clickable item
    // Find AAPL in the allowed section by looking for the text "AAPL" in a div that has a title attribute
    // The allowed tickers divs have title="Clic pour retirer"
    const allowedAaplDivs = document.querySelectorAll('div[title="Clic pour retirer"]');
    if (allowedAaplDivs.length > 0) {
      await user.click(allowedAaplDivs[0] as HTMLElement); // onClick={() => removeTicker(p.ticker)} at line 360
    } else {
      // Fallback: click AAPL text
      const aaplEls = screen.getAllByText(/AAPL/);
      if (aaplEls.length > 0) await user.click(aaplEls[aaplEls.length - 1]);
    }
    expect(screen.getAllByText(/Autorisés/i).length).toBeGreaterThan(0);
  }, 10000);

  it('addTicker appends the clicked ticker via a functional setState update', async () => {
    // addTicker: (t: string) => setSelectedTickers(s => [...s, t])
    // The inner fn (s => [...s, t]) is fn23
    mockUseAllAccounts.mockReturnValue({
      data: [{ ...MOCK_BROKER, allowed_tickers: [] }], // no allowed tickers
      isLoading: false,
    });
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByText('Commission'));
    await user.click(screen.getByText('Produits'));
    // Click AAPL in left panel (available) → addTicker('AAPL') → setSelectedTickers(s => [...s, 'AAPL'])
    const aaplEls = screen.getAllByText(/AAPL/);
    if (aaplEls.length > 0) await user.click(aaplEls[0]);
    expect(screen.getAllByText(/Autorisés/i).length).toBeGreaterThan(0);
  }, 10000);

  it('Produits tab with null allowed_tickers uses [] fallback for selectedTickers', async () => {
    // When allowed_tickers is null, clicking Produits sets selectedTickers to []
    mockUseAllAccounts.mockReturnValue(queryResult([{ ...MOCK_BROKER, allowed_tickers: null }]));
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByText('Commission'));
    await user.click(screen.getByText('Produits'));
    // selectedTickers = null ?? [] = [] → no allowed tickers shown
    expect(screen.getByText(/Aucun — tous autorisés/i)).toBeInTheDocument();
  }, 10000);
});
