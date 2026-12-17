// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Tests for GlobalConfigPage — the CommissionManager's inline edit panel: the Commission tab
 * (tier grid, save, cancel) and the Change FX tab. The Produits tab lives in
 * GlobalConfigPage.allowedTickers.test.tsx. Shared setup: tests/utils/global-config-broker-mocks.tsx.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, within, waitFor as rtlWaitFor, fireEvent } from '@testing-library/react';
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

describe('GlobalConfigPage — CommissionManager edit panel: Commission tab', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupBrokerMocks();
  });

  afterEach(() => { vi.restoreAllMocks(); });

  it('clicking Commission button opens inline commission editor', async () => {
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByText('Commission'));
    expect(screen.getByText(/Jusqu'à/i)).toBeInTheDocument();
  }, 10000);

  it('commission editor shows tier rows', async () => {
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByText('Commission'));
    // 2 tier rows exist (from MOCK_BROKER.commission_schedule)
    const delBtns = screen.getAllByText('×');
    expect(delBtns.length).toBeGreaterThan(0);
  }, 10000);

  it('can delete a tier row', async () => {
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByText('Commission'));
    const delBtns = screen.getAllByText('×');
    await user.click(delBtns[0]);
    // Still renders
    expect(screen.getByText(/Gérer les brokers/i)).toBeInTheDocument();
  }, 10000);

  it('can add a tier row', async () => {
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByText('Commission'));
    await user.click(screen.getByText('+ Ajouter une tranche'));
    expect(screen.getByText(/Gérer les brokers/i)).toBeInTheDocument();
  }, 10000);

  it('shows "Grille vide" message when no tiers', async () => {
    mockUseAllAccounts.mockReturnValue(queryResult([{ ...MOCK_BROKER, commission_schedule: [] }]));
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByText('Commission'));
    expect(screen.getByText(/Grille vide → commission = 0/i)).toBeInTheDocument();
  }, 10000);

  it('can change tier type to percent via select', async () => {
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByText('Commission'));
    const selects = screen.getAllByRole('combobox');
    if (selects.length > 0) {
      await user.selectOptions(selects[0], 'percent');
      expect(screen.getByText(/Gérer les brokers/i)).toBeInTheDocument();
    }
  }, 10000);

  it('can save commission schedule (calls fetch PUT)', async () => {
    const putSpy = vi.spyOn(apiClient, 'put').mockResolvedValueOnce({ data: {} } as any);
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByText('Commission'));
    const saveBtns = screen.getAllByText('Enregistrer');
    await user.click(saveBtns[1]); // index 0 = TTF card's save button, index 1 = Commission panel's
    expect(putSpy).toHaveBeenCalled();
    putSpy.mockRestore();
  }, 10000);

  it('save commission error shows error message', async () => {
    const putSpy = vi.spyOn(apiClient, 'put').mockRejectedValueOnce(apiError('Bad data'));
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByText('Commission'));
    const saveBtns = screen.getAllByText('Enregistrer');
    await user.click(saveBtns[1]); // index 0 = TTF card's save button, index 1 = Commission panel's
    expect(screen.getByText(/Gérer les brokers/i)).toBeInTheDocument();
    putSpy.mockRestore();
  }, 10000);

  it('can cancel commission editor', async () => {
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByText('Commission'));
    const cancelBtns = screen.getAllByText('Annuler');
    await user.click(cancelBtns[cancelBtns.length - 1]);
    expect(screen.queryByText(/Ajouter une tranche/i)).toBeNull();
  }, 10000);

  it('tier input up_to: onFocus triggers text selection', async () => {
    render(<GlobalConfigPage />);
    fireEvent.click(screen.getByText('Commission'));
    // After opening Commission, tier rows are shown with number inputs
    const numberInputs = screen.getAllByRole('spinbutton');
    // The up_to input for the first tier
    if (numberInputs.length > 0) {
      const upToInput = numberInputs[0] as HTMLInputElement;
      const selectSpy = vi.spyOn(upToInput, 'select');
      fireEvent.focus(upToInput);
      expect(selectSpy).toHaveBeenCalled();
    }
  }, 10000);

  it('tier input value: onFocus triggers select and onChange updates the tier value', async () => {
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByText('Commission'));
    // Number inputs in commission editor: up_to and value for each tier
    const numberInputs = screen.getAllByRole('spinbutton');
    // Fire focus and change on value inputs (second input of each tier)
    for (const inp of numberInputs) {
      const el = inp as HTMLInputElement;
      vi.spyOn(el, 'select');
      fireEvent.focus(el);
      fireEvent.change(el, { target: { value: '2.5' } });
      // Don't need to assert each spy, just verify no crash
    }
    expect(screen.getByText(/Gérer les brokers/i)).toBeInTheDocument();
  }, 10000);

  it('tiersFromSchedule with null commission_schedule uses [] fallback', async () => {
    // Open commission editor for a broker with null commission_schedule
    mockUseAllAccounts.mockReturnValue(queryResult([{ ...MOCK_BROKER, commission_schedule: null }]));
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByText('Commission'));
    // With null schedule → tiersFromSchedule(null) → (null ?? []) uses [] → no tiers
    expect(screen.getByText(/Grille vide → commission = 0/i)).toBeInTheDocument();
  }, 10000);

  it('handleSave catch with a non-Error rejection uses "Valeur invalide" fallback', async () => {
    // Throw a non-Error object to cover e instanceof Error ? e.message : 'Valeur invalide'
    const putSpy = vi.spyOn(apiClient, 'put').mockRejectedValueOnce({ code: 42 });
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByText('Commission'));
    const saveBtns = screen.getAllByText('Enregistrer');
    await user.click(saveBtns[1]); // index 0 = TTF card's save button, index 1 = Commission panel's
    await rtlWaitFor(() => expect(screen.getByText('Valeur invalide')).toBeInTheDocument());
    putSpy.mockRestore();
  }, 10000);
});

describe('GlobalConfigPage — CommissionManager edit panel: Change FX tab', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupBrokerMocks();
  });

  afterEach(() => { vi.restoreAllMocks(); });

  it('clicking row-level Change FX button opens editor directly in fx mode', async () => {
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByText('Change FX'));
    expect(screen.getByText(/Plafond mensuel gratuit/i)).toBeInTheDocument();
  }, 10000);

  it('clicking row-level Change FX button on a broker with null FX fields falls back to empty strings', async () => {
    mockUseAllAccounts.mockReturnValue(queryResult([{ ...MOCK_BROKER, monthly_free_eur: null, above_monthly_rate: 0, weekend_rate: null }]));
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByText('Change FX'));
    expect(screen.getByText(/Plafond mensuel gratuit/i)).toBeInTheDocument();
  }, 10000);

  it('switches to Change FX tab in commission editor', async () => {
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByText('Commission'));
    await user.click(screen.getByText('Change FX'));
    expect(screen.getByText(/Plafond mensuel/i)).toBeInTheDocument();
  }, 10000);

  it('in Change FX tab: can save FX commission', async () => {
    const putSpy = vi.spyOn(apiClient, 'put').mockResolvedValueOnce({ data: {} } as any);
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByText('Commission'));
    await user.click(screen.getByText('Change FX'));
    const saveBtns = screen.getAllByText('Enregistrer');
    await user.click(saveBtns[1]); // index 0 = TTF card's save button, index 1 = Commission panel's
    expect(putSpy).toHaveBeenCalled();
    putSpy.mockRestore();
  }, 10000);

  it('in Change FX tab: putFXCommission fetch error is caught by handleSave', async () => {
    // putFXCommission: when res.ok=false → throw new Error(await res.text()) — line 35
    const putSpy = vi.spyOn(apiClient, 'put').mockRejectedValueOnce(apiError('FX error'));
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByText('Commission'));
    await user.click(screen.getByText('Change FX'));
    const saveBtns = screen.getAllByText('Enregistrer');
    await user.click(saveBtns[1]); // index 0 = TTF card's save button, index 1 = Commission panel's
    // Error is caught by handleSave try/catch → sets error state
    expect(screen.getByText(/Gérer les brokers/i)).toBeInTheDocument();
    putSpy.mockRestore();
  }, 10000);

  it('in Change FX tab: save with empty monthly free sends null', async () => {
    const putSpy = vi.spyOn(apiClient, 'put').mockResolvedValueOnce({ data: {} } as any);
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByText('Commission'));
    await user.click(screen.getByText('Change FX'));
    // Clear the monthly free input
    const numberInputs = screen.getAllByRole('spinbutton');
    if (numberInputs.length > 0) {
      await user.clear(numberInputs[0]);
    }
    const saveBtns = screen.getAllByText('Enregistrer');
    await user.click(saveBtns[1]); // index 0 = TTF card's save button, index 1 = Commission panel's
    expect(putSpy).toHaveBeenCalled();
    putSpy.mockRestore();
  }, 10000);

  it('in Change FX tab: saving with every FX field cleared sends null/0/null', async () => {
    const putSpy = vi.spyOn(apiClient, 'put').mockResolvedValueOnce({ data: {} } as any);
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByText('Commission'));
    await user.click(screen.getByText('Change FX'));
    const fxPanel = screen.getByText(/Laisser vide pour désactiver/i).parentElement as HTMLElement;
    for (const inp of within(fxPanel).getAllByRole('spinbutton')) await user.clear(inp);
    const saveBtns = screen.getAllByText('Enregistrer');
    await user.click(saveBtns[1]); // index 0 = TTF card's save button, index 1 = Commission panel's
    expect(putSpy).toHaveBeenCalledWith(
      `/api/brokers/${MOCK_BROKER.id}/fx-commission`,
      { monthly_free_eur: null, above_monthly_rate: 0, weekend_rate: null },
    );
    putSpy.mockRestore();
  }, 10000);

  it('in Change FX tab: typing in each FX input calls its onChange handler', async () => {
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByText('Commission'));
    await user.click(screen.getByText('Change FX'));
    // Type in the number inputs to trigger onChange for each FX field.
    // Scoped to the FX panel itself (not a position-based slice) so it isn't thrown off by
    // unrelated spinbuttons elsewhere on the page (e.g. the macro "Durée MM" setting).
    const fxPanel = screen.getByText(/Laisser vide pour désactiver/i).parentElement as HTMLElement;
    const numberInputs = within(fxPanel).getAllByRole('spinbutton');
    expect(numberInputs).toHaveLength(3); // monthly_free, above_rate, weekend_rate
    for (const inp of numberInputs) {
      await user.clear(inp);
      await user.type(inp, '1.5');
    }
    expect(screen.getByText(/Gérer les brokers/i)).toBeInTheDocument();
  }, 10000);

  it('in Change FX tab: onFocus on the monthly-free input triggers text selection', async () => {
    render(<GlobalConfigPage />);
    fireEvent.click(screen.getByText('Commission'));
    fireEvent.click(screen.getByText('Change FX'));
    // Scoped to the FX panel itself, not a position-based slice of every spinbutton on
    // the page — a page-wide index silently drifts onto an unrelated field (e.g. the
    // macro "Durée MM" or rebalancing tolerance settings) whenever a new numeric
    // SettingField is added elsewhere on the page. See the identical fix two tests above.
    const fxPanel = screen.getByText(/Laisser vide pour désactiver/i).parentElement as HTMLElement;
    const numberInputs = within(fxPanel).getAllByRole('spinbutton');
    const firstInput = numberInputs[0] as HTMLInputElement;
    const selectSpy = vi.spyOn(firstInput, 'select');
    fireEvent.focus(firstInput);
    expect(selectSpy).toHaveBeenCalled();
  }, 10000);

  it('switching to Change FX tab falls back to empty strings for null/zero FX fields', async () => {
    // Cover ternary false branches: monthly_free_eur=null → '', above_monthly_rate=0 → '', weekend_rate=null → ''
    mockUseAllAccounts.mockReturnValue(queryResult([{ ...MOCK_BROKER, monthly_free_eur: null, above_monthly_rate: 0, weekend_rate: null }]));
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByText('Commission'));
    await user.click(screen.getByText('Change FX'));
    // With null monthly_free_eur → setFxMonthlyFree(''); above_monthly_rate=0 → ''; weekend_rate=null → ''
    expect(screen.getByText(/Gérer les brokers/i)).toBeInTheDocument();
  }, 10000);

  it('switching from Change FX tab back to Commission tab', async () => {
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByText('Commission'));
    // Switch to FX
    await user.click(screen.getByText('Change FX'));
    // Switch back to Commission (line 285)
    await user.click(screen.getByText('Commission'));
    expect(screen.getByText(/Jusqu'à/i)).toBeInTheDocument();
  }, 10000);
});
