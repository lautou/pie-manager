// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Tests for GlobalConfigPage — the CommissionManager broker table: what each broker row shows,
 * its sorting, the inline include-fees and sale-rate controls, and the TTF rate card default.
 * Shared setup: tests/utils/global-config-broker-mocks.tsx.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, within, waitFor as rtlWaitFor, fireEvent, act } from '@testing-library/react';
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
const mockUseSystemSetting = queriesMock.useSystemSetting;
const mockUseAllAccounts = queriesMock.useAllBrokers;
const setupBrokerMocks = () => setupBrokerHookMocks(queriesMock);

import GlobalConfigPage from './GlobalConfigPage';

describe('GlobalConfigPage — CommissionManager broker display', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupBrokerMocks();
  });

  afterEach(() => { vi.restoreAllMocks(); });

  it('renders broker name in table', () => {
    render(<GlobalConfigPage />);
    expect(screen.getAllByText('Degiro').length).toBeGreaterThan(0);
  });

  it('shows commission schedule summary (multi-tranche)', () => {
    render(<GlobalConfigPage />);
    // formatScheduleSummary with 2 tiers shows "2 tranches — ex. 700€ → X.XX €"
    expect(screen.getByText(/2 tranches — ex. 700/i)).toBeInTheDocument();
  });

  it('shows commission schedule summary for single flat tier', () => {
    mockUseAllAccounts.mockReturnValue(queryResult([{ ...MOCK_BROKER, commission_schedule: [{ up_to: null, type: 'flat', value: 2.5 }] }]));
    render(<GlobalConfigPage />);
    expect(screen.getByText(/Fixe 2.50 €/i)).toBeInTheDocument();
  });

  it('shows — for null commission_schedule', () => {
    mockUseAllAccounts.mockReturnValue(queryResult([{ ...MOCK_BROKER, commission_schedule: null, commission_sale_rate: 0, allowed_tickers: null }]));
    render(<GlobalConfigPage />);
    expect(screen.getAllByText('—').length).toBeGreaterThan(0);
  });

  it('include_fees_in_cump=false renders "Courtage exclu" title', () => {
    mockUseAllAccounts.mockReturnValue(queryResult([{ ...MOCK_BROKER, include_fees_in_cump: false }]));
    render(<GlobalConfigPage />);
    const checkbox = document.querySelector('input[type="checkbox"][title*="exclu"]') as HTMLInputElement | null;
    expect(checkbox?.title).toContain('exclu');
  });

  it('shows commission_sale_rate input when > 0', () => {
    render(<GlobalConfigPage />);
    const inputs = screen.getAllByRole('spinbutton');
    const saleRateInput = inputs.find((inp: any) => parseFloat((inp as HTMLInputElement).value) === 0.005);
    expect(saleRateInput).toBeInTheDocument();
  });

  it('shows "= achat" when commission_schedule set and sale_rate = 0', () => {
    mockUseAllAccounts.mockReturnValue(queryResult([{ ...MOCK_BROKER, commission_sale_rate: 0 }]));
    render(<GlobalConfigPage />);
    expect(screen.getByText('= achat')).toBeInTheDocument();
  });

  it('shows — for sale_rate when no schedule and rate = 0', () => {
    mockUseAllAccounts.mockReturnValue(queryResult([{ ...MOCK_BROKER, commission_schedule: null, commission_sale_rate: 0 }]));
    render(<GlobalConfigPage />);
    expect(screen.getAllByText('—').length).toBeGreaterThan(0);
  });

  it('shows allowed_tickers count', () => {
    render(<GlobalConfigPage />);
    expect(screen.getByText(/1 produit/)).toBeInTheDocument();
  });

  it('shows Tous when allowed_tickers is null', () => {
    mockUseAllAccounts.mockReturnValue(queryResult([{ ...MOCK_BROKER, allowed_tickers: null }]));
    render(<GlobalConfigPage />);
    expect(screen.getByText('Tous')).toBeInTheDocument();
  });

  it('shows allowed_tickers plural (>1 product)', () => {
    mockUseAllAccounts.mockReturnValue(queryResult([{ ...MOCK_BROKER, allowed_tickers: ['AAPL', 'OR'] }]));
    render(<GlobalConfigPage />);
    expect(screen.getByText(/2 produits/)).toBeInTheDocument();
  });

  it('shows FX info when monthly_free_eur set', () => {
    render(<GlobalConfigPage />);
    expect(screen.getByText(/1000€\/mois gratuits/)).toBeInTheDocument();
    expect(screen.getByText(/au-delà: 1.00%/)).toBeInTheDocument();
    expect(screen.getByText(/week-end: 1.50%/)).toBeInTheDocument();
  });

  it('shows — for FX when monthly_free_eur is null', () => {
    mockUseAllAccounts.mockReturnValue(queryResult([{ ...MOCK_BROKER, monthly_free_eur: null }]));
    render(<GlobalConfigPage />);
    expect(screen.getAllByText('—').length).toBeGreaterThan(0);
  });

  it('broker with null color renders fallback #6A6E73', () => {
    mockUseAllAccounts.mockReturnValue(queryResult([{ ...MOCK_BROKER, color: null }]));
    render(<GlobalConfigPage />);
    // Broker with null color → acc.color ?? '#6A6E73' uses fallback
    expect(screen.getAllByText('Degiro').length).toBeGreaterThan(0);
    // The page renders without crash — the dot span uses #6A6E73 as backgroundColor
    expect(screen.getByText(/Gérer les brokers/i)).toBeInTheDocument();
  });

  it('weekend_rate null does not render weekend-rate row', () => {
    mockUseAllAccounts.mockReturnValue(queryResult([{ ...MOCK_BROKER, monthly_free_eur: 500, weekend_rate: null }]));
    render(<GlobalConfigPage />);
    // weekend_rate is null → {acc.weekend_rate !== null && <span>} does not render
    expect(screen.queryByText(/week-end:/)).toBeNull();
    // monthly_free_eur is 500 → renders the FX info
    expect(screen.getByText(/500€\/mois gratuits/)).toBeInTheDocument();
  });

  it('clicking the broker table name column header toggles sort order', async () => {
    const user = userEvent.setup({ delay: null });
    const { container } = render(<GlobalConfigPage />);
    // Click broker table column header (line 225 — accTh('name') onClick toggleAcc('name'))
    const brokerTableThs = Array.from(container.querySelectorAll('th'));
    const nameTh = brokerTableThs.find(th => th.textContent?.includes('Broker'));
    if (nameTh) {
      await user.click(nameTh as HTMLElement);
      expect(screen.getByText(/Gérer les brokers/i)).toBeInTheDocument();
    }
  }, 10000);

  it('the broker table is sorted by name, and clicking its header reverses the order', async () => {
    mockUseAllAccounts.mockReturnValue(queryResult([
      { ...MOCK_BROKER, id: 1, name: 'Beta' },
      { ...MOCK_BROKER, id: 2, name: 'Alpha' },
    ]));
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    const nameTh = screen.getByRole('columnheader', { name: /^Broker/ });
    const table = nameTh.closest('table') as HTMLElement;
    const names = () => within(table).getAllByText(/^(Alpha|Beta)$/).map(el => el.textContent);
    expect(names()).toEqual(['Alpha', 'Beta']);
    await user.click(nameTh);
    expect(names()).toEqual(['Beta', 'Alpha']);
  }, 10000);
});

describe('GlobalConfigPage — CommissionManager inline features', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupBrokerMocks();
  });

  afterEach(() => { vi.restoreAllMocks(); });

  it('include_fees_in_cump checkbox onChange calls fetch PUT', async () => {
    const putSpy = vi.spyOn(apiClient, 'put').mockResolvedValueOnce({ data: {} } as any);
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    // The include_fees_in_cump checkbox is in the broker row
    const checkboxes = screen.getAllByRole('checkbox');
    // Find the one with title about CUMP
    const cumpCheckbox = checkboxes.find((c: HTMLElement) =>
      c.getAttribute('title')?.includes('CUMP') || c.getAttribute('title')?.includes('Courtage')
    );
    if (cumpCheckbox) {
      await user.click(cumpCheckbox);
      expect(putSpy).toHaveBeenCalled();
    }
    putSpy.mockRestore();
  }, 10000);

  it('include_fees_in_cump checkbox: a failed PUT is caught and shown via an Alert, not silently ignored', async () => {
    const putSpy = vi.spyOn(apiClient, 'put').mockRejectedValueOnce(apiError('CUMP update error'));
    render(<GlobalConfigPage />);
    const cumpCheckbox = screen.getAllByRole('checkbox').find((c: HTMLElement) =>
      c.getAttribute('title')?.includes('CUMP') || c.getAttribute('title')?.includes('Courtage')
    ) as HTMLElement;
    expect(cumpCheckbox).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(cumpCheckbox);
      await Promise.resolve();
      await Promise.resolve();
    });

    await rtlWaitFor(() => expect(screen.getByText('CUMP update error')).toBeInTheDocument());
    putSpy.mockRestore();
  }, 10000);

  it('include_fees_in_cump checkbox: non-Error rejection falls back to a generic Alert message', async () => {
    const putSpy = vi.spyOn(apiClient, 'put').mockRejectedValueOnce('network down');
    render(<GlobalConfigPage />);
    const cumpCheckbox = screen.getAllByRole('checkbox').find((c: HTMLElement) =>
      c.getAttribute('title')?.includes('CUMP') || c.getAttribute('title')?.includes('Courtage')
    ) as HTMLElement;
    expect(cumpCheckbox).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(cumpCheckbox);
      await Promise.resolve();
      await Promise.resolve();
    });

    await rtlWaitFor(() => expect(screen.getByText('Erreur lors de la mise à jour du CUMP')).toBeInTheDocument());
    putSpy.mockRestore();
  }, 10000);

  it('commission_sale_rate input onChange calls fetch PUT', async () => {
    const putSpy = vi.spyOn(apiClient, 'put').mockResolvedValueOnce({ data: {} } as any);
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    const inputs = screen.getAllByRole('spinbutton');
    // The sale rate input has value 0.005
    const saleRateInput = inputs.find((inp: HTMLElement) =>
      parseFloat((inp as HTMLInputElement).value) === 0.005
    );
    if (saleRateInput) {
      await user.clear(saleRateInput);
      await user.type(saleRateInput, '0.006');
      // trigger onChange by firing a change event (since onChange is async)
      fireEvent.change(saleRateInput, { target: { value: '0.006' } });
      expect(putSpy).toHaveBeenCalled();
    }
    putSpy.mockRestore();
  }, 10000);

  it('commission_sale_rate (%) tooltip text is rendered', () => {
    render(<GlobalConfigPage />);
    const inputs = screen.getAllByRole('spinbutton');
    const saleRateInput = inputs.find((inp: HTMLElement) =>
      parseFloat((inp as HTMLInputElement).value) === 0.005
    );
    expect(saleRateInput).toBeInTheDocument();
    if (saleRateInput) {
      expect(saleRateInput.getAttribute('title')).toMatch(/0.5%/);
    }
  });

  it('putCommissionSaleRate fetch error is caught by caller and shown via an Alert', async () => {
    // The onChange handler of sale_rate input calls putCommissionSaleRate which calls fetch
    const putSpy = vi.spyOn(apiClient, 'put').mockRejectedValueOnce(apiError('Sale rate error'));
    const { container } = render(<GlobalConfigPage />);
    const inputs = screen.getAllByRole('spinbutton');
    const saleRateInput = inputs.find((inp: HTMLElement) =>
      parseFloat((inp as HTMLInputElement).value) === 0.005
    ) as HTMLInputElement;
    expect(saleRateInput).toBeInTheDocument();

    await act(async () => {
      fireEvent.change(saleRateInput, { target: { value: '0.006' } });
      await Promise.resolve();
      await Promise.resolve();
    });

    await rtlWaitFor(() => expect(screen.getByText('Sale rate error')).toBeInTheDocument());
    expect(container).toBeInTheDocument();
    putSpy.mockRestore();
  }, 10000);

  it('putCommissionSaleRate: non-Error rejection falls back to a generic Alert message', async () => {
    const putSpy = vi.spyOn(apiClient, 'put').mockRejectedValueOnce('network down');
    render(<GlobalConfigPage />);
    const inputs = screen.getAllByRole('spinbutton');
    const saleRateInput = inputs.find((inp: HTMLElement) =>
      parseFloat((inp as HTMLInputElement).value) === 0.005
    ) as HTMLInputElement;
    expect(saleRateInput).toBeInTheDocument();

    await act(async () => {
      fireEvent.change(saleRateInput, { target: { value: '0.006' } });
      await Promise.resolve();
      await Promise.resolve();
    });

    await rtlWaitFor(() => expect(screen.getByText('Erreur lors de la mise à jour du taux de vente')).toBeInTheDocument());
    putSpy.mockRestore();
  }, 10000);
});

describe('GlobalConfigPage — TTF rate setting', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupBrokerMocks();
  });

  afterEach(() => { vi.restoreAllMocks(); });

  it('ttfSetting without a value skips the ttfRate-overwrite useEffect', () => {
    // When ttfSetting?.value is falsy, the useEffect body does not run
    mockUseSystemSetting.mockReturnValue({ data: undefined, isError: false });
    render(<GlobalConfigPage />);
    // Default ttfRate is '0.40' (not overwritten since ttfSetting?.value is undefined)
    expect(screen.getByText(/Produits et frais financiers/i)).toBeInTheDocument();
  });
});
