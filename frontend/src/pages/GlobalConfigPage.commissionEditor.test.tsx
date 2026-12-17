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

type User = ReturnType<typeof userEvent.setup>;

const editorPanel = () => document.querySelector('.gc-row-editor') as HTMLElement | null;
const tierRows = () => Array.from(editorPanel()!.querySelectorAll('tbody .gc-tier-row')) as HTMLElement[];
const tierInputs = (row: HTMLElement) => row.querySelectorAll('input, select') as NodeListOf<HTMLInputElement>;
const tierValues = () => tierRows().map(row => Array.from(tierInputs(row)).map(el => el.value));
const fxInputs = () => within(editorPanel()!.querySelector('.gc-fx-editor') as HTMLElement).getAllByRole('spinbutton');
const renderBroker = (overrides: Record<string, unknown> = {}) => {
  mockUseAllAccounts.mockReturnValue(queryResult([{ ...MOCK_BROKER, ...overrides }]));
  const user = userEvent.setup({ delay: null });
  render(<GlobalConfigPage />);
  return user;
};
const saveEditor = (user: User) => user.click(within(editorPanel()!).getByRole('button', { name: 'Enregistrer' }));
const mockPut = () => vi.spyOn(apiClient, 'put').mockResolvedValueOnce({ data: {} } as any);
const MOCK_SCHEDULE_ROWS = [['1000', 'flat', '2'], ['', 'percent', '0.1']];

describe('GlobalConfigPage — CommissionManager edit panel: Commission tab', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupBrokerMocks();
  });

  afterEach(() => { vi.restoreAllMocks(); });

  it('the Commission button opens the inline editor with one row per tier of the schedule', async () => {
    const user = renderBroker();
    await user.click(screen.getByText('Commission'));
    expect(within(editorPanel()!).getByText("Jusqu'à (€)")).toBeInTheDocument();
    expect(tierValues()).toEqual(MOCK_SCHEDULE_ROWS);
    expect(tierRows().map(row => row.querySelector('.gc-tier-unit')!.textContent)).toEqual(['€', '%']);
  }, 10000);

  it('the × button deletes its tier row', async () => {
    const user = renderBroker();
    await user.click(screen.getByText('Commission'));
    await user.click(within(tierRows()[0]).getByText('×'));
    expect(tierValues()).toEqual([MOCK_SCHEDULE_ROWS[1]]);
  }, 10000);

  it('"+ Ajouter une tranche" appends an empty flat tier', async () => {
    const user = renderBroker();
    await user.click(screen.getByText('Commission'));
    await user.click(screen.getByText('+ Ajouter une tranche'));
    expect(tierValues()).toEqual([...MOCK_SCHEDULE_ROWS, ['', 'flat', '']]);
  }, 10000);

  it.each([[[]], [null]])('a schedule of %j shows the "Grille vide" message and no tier', async (schedule) => {
    const user = renderBroker({ commission_schedule: schedule });
    await user.click(screen.getByText('Commission'));
    expect(screen.getByText(/Grille vide → commission = 0/i)).toBeInTheDocument();
    expect(tierRows()).toHaveLength(0);
  }, 10000);

  it('saving an unchanged grid sends the broker\'s schedule back and closes the editor', async () => {
    const putSpy = mockPut();
    const user = renderBroker();
    await user.click(screen.getByText('Commission'));
    await saveEditor(user);
    expect(putSpy).toHaveBeenCalledWith('/api/brokers/1/commission', { commission_schedule: MOCK_BROKER.commission_schedule });
    await rtlWaitFor(() => expect(editorPanel()).toBeNull());
  }, 10000);

  it('editing a tier\'s threshold, type and amount sends them, a percent as a fraction', async () => {
    const putSpy = mockPut();
    const user = renderBroker();
    await user.click(screen.getByText('Commission'));
    const [upTo, type, value] = Array.from(tierInputs(tierRows()[0]));
    fireEvent.change(upTo, { target: { value: '500' } });
    await user.selectOptions(type, 'percent');
    fireEvent.change(value, { target: { value: '0.2' } });
    expect(tierRows()[0].querySelector('.gc-tier-unit')).toHaveTextContent('%');
    await saveEditor(user);
    expect(putSpy).toHaveBeenCalledWith('/api/brokers/1/commission', {
      commission_schedule: [{ up_to: 500, type: 'percent', value: 0.002 }, { up_to: null, type: 'percent', value: 0.001 }],
    });
  }, 10000);

  it.each([
    ['the API error', apiError('Bad data'), 'Bad data'],
    ['"Valeur invalide" for a non-Error rejection', { code: 42 }, 'Valeur invalide'],
  ])('a failed save shows %s and keeps the editor open', async (_case, rejection, expected) => {
    vi.spyOn(apiClient, 'put').mockRejectedValueOnce(rejection);
    const user = renderBroker();
    await user.click(screen.getByText('Commission'));
    await saveEditor(user);
    expect(await screen.findByRole('alert')).toHaveTextContent(expected);
    expect(editorPanel()).not.toBeNull();
  }, 10000);

  it('cancel closes the commission editor without saving', async () => {
    const putSpy = vi.spyOn(apiClient, 'put');
    const user = renderBroker();
    await user.click(screen.getByText('Commission'));
    await user.click(within(editorPanel()!).getByRole('button', { name: 'Annuler' }));
    expect(editorPanel()).toBeNull();
    expect(putSpy).not.toHaveBeenCalled();
  }, 10000);

  it.each([['threshold', 0], ['amount', 2]])('focusing a tier\'s %s input selects its text', async (_case, index) => {
    const user = renderBroker();
    await user.click(screen.getByText('Commission'));
    const input = tierInputs(tierRows()[0])[index];
    const selectSpy = vi.spyOn(input, 'select');
    fireEvent.focus(input);
    expect(selectSpy).toHaveBeenCalled();
  }, 10000);
});

describe('GlobalConfigPage — CommissionManager edit panel: Change FX tab', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupBrokerMocks();
  });

  afterEach(() => { vi.restoreAllMocks(); });

  it('the row-level Change FX button opens the editor in fx mode, filled from the broker (rates in %)', async () => {
    const user = renderBroker();
    await user.click(screen.getByText('Change FX'));
    expect(within(editorPanel()!).getByText(/Plafond mensuel gratuit/i)).toBeInTheDocument();
    expect(fxInputs().map(el => (el as HTMLInputElement).value)).toEqual(['1000', '1.00', '1.50']);
  }, 10000);

  it('a broker with null/zero FX fields opens the FX tab with every field empty', async () => {
    const user = renderBroker({ monthly_free_eur: null, above_monthly_rate: 0, weekend_rate: null });
    await user.click(screen.getByText('Commission'));
    await user.click(screen.getByText('Change FX'));
    expect(fxInputs().map(el => (el as HTMLInputElement).value)).toEqual(['', '', '']);
  }, 10000);

  it('switching from the Change FX tab back to Commission shows the tiers again', async () => {
    const user = renderBroker();
    await user.click(screen.getByText('Commission'));
    await user.click(screen.getByText('Change FX'));
    expect(within(editorPanel()!).queryByText("Jusqu'à (€)")).toBeNull();
    await user.click(screen.getByText('Commission'));
    expect(tierValues()).toEqual(MOCK_SCHEDULE_ROWS);
  }, 10000);

  it('saving sends the FX fields as typed and closes the editor', async () => {
    const putSpy = mockPut();
    const user = renderBroker();
    await user.click(screen.getByText('Change FX'));
    const values = ['2000', '0.5', '0.8'];
    for (const [i, input] of fxInputs().entries()) {
      await user.clear(input);
      await user.type(input, values[i]);
    }
    await saveEditor(user);
    expect(putSpy).toHaveBeenCalledWith('/api/brokers/1/fx-commission', { monthly_free_eur: 2000, above_monthly_rate: 0.5, weekend_rate: 0.8 });
    await rtlWaitFor(() => expect(editorPanel()).toBeNull());
  }, 10000);

  it('saving with every FX field cleared sends null/0/null', async () => {
    const putSpy = mockPut();
    const user = renderBroker();
    await user.click(screen.getByText('Commission'));
    await user.click(screen.getByText('Change FX'));
    for (const inp of fxInputs()) await user.clear(inp);
    await saveEditor(user);
    expect(putSpy).toHaveBeenCalledWith(
      `/api/brokers/${MOCK_BROKER.id}/fx-commission`,
      { monthly_free_eur: null, above_monthly_rate: 0, weekend_rate: null },
    );
  }, 10000);

  it('a failed FX save shows the API error and keeps the editor open', async () => {
    vi.spyOn(apiClient, 'put').mockRejectedValueOnce(apiError('FX error'));
    const user = renderBroker();
    await user.click(screen.getByText('Change FX'));
    await saveEditor(user);
    expect(await screen.findByRole('alert')).toHaveTextContent('FX error');
    expect(editorPanel()).not.toBeNull();
  }, 10000);

  it('focusing an FX input selects its text', async () => {
    const user = renderBroker();
    await user.click(screen.getByText('Change FX'));
    const selectSpies = fxInputs().map(input => vi.spyOn(input as HTMLInputElement, 'select'));
    fxInputs().forEach(input => fireEvent.focus(input));
    selectSpies.forEach(spy => expect(spy).toHaveBeenCalled());
  }, 10000);
});
