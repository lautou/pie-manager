// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Tests for GlobalConfigPage — the CommissionManager edit panel's Produits tab: a broker's
 * allowed tickers (filtering, adding, removing, unknown tickers, saving).
 * Shared setup: tests/utils/global-config-broker-mocks.tsx.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, within, waitFor } from '@testing-library/react';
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
const column = (i: number) => editorPanel()!.querySelectorAll('.gc-tickers-col')[i] as HTMLElement;
const listedTickers = (i: number) =>
  Array.from(column(i).querySelectorAll('.gc-tickers-item')).map(el => el.firstChild!.textContent!.trim());
const availableTickers = () => listedTickers(0);
const allowedTickers = () => listedTickers(1);
const allowedHeading = () => column(1).querySelector('.gc-tickers-heading')!.textContent;
const item = (i: number, ticker: string) =>
  Array.from(column(i).querySelectorAll('.gc-tickers-item')).find(el => el.firstChild!.textContent!.trim() === ticker) as HTMLElement;

const renderWithAllowed = (allowed: string[] | null) => {
  mockUseAllAccounts.mockReturnValue(queryResult([{ ...MOCK_BROKER, allowed_tickers: allowed }]));
  const user = userEvent.setup({ delay: null });
  render(<GlobalConfigPage />);
  return user;
};
/** Opens the row editor on its Commission tab, then switches to its Produits tab. */
const openTickersTab = async (user: User) => {
  await user.click(screen.getByText('Commission'));
  await user.click(within(editorPanel()!).getByText('Produits'));
};
const saveEditor = (user: User) => user.click(within(editorPanel()!).getByRole('button', { name: 'Enregistrer' }));

describe('GlobalConfigPage — CommissionManager edit panel: Produits tab', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupBrokerMocks();
  });

  afterEach(() => { vi.restoreAllMocks(); });

  it('the editor\'s Produits tab lists the available products left and the allowed ones right', async () => {
    const user = renderWithAllowed(['AAPL']);
    await openTickersTab(user);
    expect(availableTickers()).toEqual(['OR']);
    expect(allowedTickers()).toEqual(['AAPL']);
    expect(allowedHeading()).toBe('Autorisés (1)');
  }, 10000);

  it('the row-level Produits button opens the editor directly in tickers mode', async () => {
    const user = renderWithAllowed(['AAPL']);
    await user.click(screen.getByText('Produits'));
    expect(availableTickers()).toEqual(['OR']);
    expect(allowedTickers()).toEqual(['AAPL']);
  }, 10000);

  it('a broker with no allowed_tickers starts with nothing allowed ("Aucun — tous autorisés")', async () => {
    const user = renderWithAllowed(null);
    await user.click(screen.getByText('Produits'));
    expect(allowedTickers()).toEqual([]);
    expect(availableTickers()).toEqual(['AAPL', 'OR']);
    expect(within(column(1)).getByText('Aucun — tous autorisés')).toBeInTheDocument();
    expect(allowedHeading()).toBe('Autorisés (0)');
  }, 10000);

  it('the left filter narrows the available products by ticker or name, or says nothing matches', async () => {
    const user = renderWithAllowed([]);
    await openTickersTab(user);
    const filter = within(column(0)).getByPlaceholderText('Filtrer…');
    await user.type(filter, 'apple');
    expect(availableTickers()).toEqual(['AAPL']);
    await user.clear(filter);
    await user.type(filter, 'zzz');
    expect(availableTickers()).toEqual([]);
    expect(within(column(0)).getByText('Aucun résultat')).toBeInTheDocument();
  }, 10000);

  it('the right filter narrows the allowed products, unknown tickers included', async () => {
    const user = renderWithAllowed(['AAPL', 'OR', 'UNKNOWN_XYZ']);
    await openTickersTab(user);
    const filter = within(column(1)).getByPlaceholderText('Filtrer…');
    await user.type(filter, 'aapl');
    expect(allowedTickers()).toEqual(['AAPL']);
    await user.clear(filter);
    await user.type(filter, 'unk');
    expect(allowedTickers()).toEqual(['UNKNOWN_XYZ']);
  }, 10000);

  it('clicking an available product moves it to the allowed list', async () => {
    const user = renderWithAllowed([]);
    await openTickersTab(user);
    await user.click(item(0, 'AAPL'));
    expect(allowedTickers()).toEqual(['AAPL']);
    expect(availableTickers()).toEqual(['OR']);
    expect(allowedHeading()).toBe('Autorisés (1)');
  }, 10000);

  it('clicking an allowed product ("Clic pour retirer") moves it back to the available list', async () => {
    const user = renderWithAllowed(['AAPL']);
    await openTickersTab(user);
    const allowed = item(1, 'AAPL');
    expect(allowed).toHaveAttribute('title', 'Clic pour retirer');
    await user.click(allowed);
    expect(allowedTickers()).toEqual([]);
    expect(availableTickers()).toEqual(['AAPL', 'OR']);
  }, 10000);

  it('"Tout autoriser" moves every product to the allowed list', async () => {
    const user = renderWithAllowed([]);
    await openTickersTab(user);
    await user.click(within(column(0)).getByText(/Tout autoriser/));
    expect(allowedTickers()).toEqual(['AAPL', 'OR']);
    expect(within(column(0)).getByText('Tous autorisés')).toBeInTheDocument();
  }, 10000);

  it('"Tout retirer" clears the allowed list', async () => {
    const user = renderWithAllowed(['AAPL']);
    await openTickersTab(user);
    await user.click(within(column(1)).getByText(/← Tout retirer/));
    expect(allowedTickers()).toEqual([]);
    expect(screen.getByText('Aucun — tous autorisés')).toBeInTheDocument();
  }, 10000);

  it('an allowed ticker missing from the products shows as "inconnu", and clicking it removes it', async () => {
    const user = renderWithAllowed(['AAPL', 'UNKNOWN_XYZ']);
    await openTickersTab(user);
    const unknown = item(1, 'UNKNOWN_XYZ');
    expect(within(unknown).getByText('inconnu')).toBeInTheDocument();
    await user.click(unknown);
    expect(allowedTickers()).toEqual(['AAPL']);
    expect(allowedHeading()).toBe('Autorisés (1)');
  }, 10000);

  it.each([
    ['the allowed tickers', false, ['AAPL']],
    ['null once every product was removed', true, null],
  ])('saving sends %s and closes the editor', async (_case, removeAll, expected) => {
    const putSpy = vi.spyOn(apiClient, 'put').mockResolvedValueOnce({ data: {} } as any);
    const user = renderWithAllowed(['AAPL']);
    await openTickersTab(user);
    if (removeAll) await user.click(within(column(1)).getByText(/← Tout retirer/));
    await saveEditor(user);
    expect(putSpy).toHaveBeenCalledWith('/api/brokers/1/allowed-tickers', { allowed_tickers: expected });
    await waitFor(() => expect(editorPanel()).toBeNull());
  }, 10000);

  it('a failed save shows the API error and keeps the editor open', async () => {
    vi.spyOn(apiClient, 'put').mockRejectedValueOnce(apiError('Tickers error'));
    const user = renderWithAllowed(['AAPL']);
    await openTickersTab(user);
    await saveEditor(user);
    expect(await screen.findByText('Tickers error')).toBeInTheDocument();
    expect(editorPanel()).not.toBeNull();
  }, 10000);
});
