// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Tests for ConfigGeneralePage — Rééquilibrage (tolerance thresholds).
 * Split out of GlobalConfigPage.test.tsx (which keeps ProductManager) — see that file's own
 * header for why every split file duplicates the full mock setup: GlobalConfigPage always
 * renders every manager on one page, so each test file needs every hook mocked regardless of
 * which manager it focuses on.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { pfCoreStubs, pfTableStubs, pfIconStubs } from '../../tests/utils/patternfly-mocks';
import { queryResult } from '../../tests/utils/queries-mock';
import { MOCK_BOND_COUNTRIES, MOCK_COUNTRIES, MOCK_EQUITY_PREMIUM_COUNTRIES, MOCK_PRODUCTS, MOCK_REGIONS, MOCK_SECTORS } from '../../tests/utils/global-config-fixtures';

vi.mock('react-router-dom', () => ({
  useParams: () => ({}),
  useSearchParams: () => [new URLSearchParams(), vi.fn()],
  useNavigate: () => vi.fn(),
}));

vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));

vi.mock('@patternfly/react-core', () => ({
  ...pfCoreStubs,
  ...pfTableStubs,
  Modal: ({ children, isOpen, onClose }: any) =>
    isOpen ? (
      <div data-testid="modal">
        <div>{children}</div>
        <button onClick={onClose}>Close modal</button>
      </div>
    ) : null,
  ModalHeader: ({ title }: any) => <div data-testid="modal-title">{title}</div>,
  ModalBody: ({ children }: any) => <>{children}</>,
  ModalFooter: ({ children }: any) => <div data-testid="modal-actions">{children}</div>,
  ModalVariant: { medium: 'medium', large: 'large', small: 'small' },
}));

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
const mockUseSetSystemSetting = queriesMock.useSetSystemSetting;
const mockUseAllAccounts = queriesMock.useAllBrokers;
const mockUsePortfolios = queriesMock.usePortfolios;
const mockUseProducts = queriesMock.useProducts;
const mockUseMacroRegions = queriesMock.useMacroRegions;
const mockUseCountryPerfConfigs = queriesMock.useCountryPerfConfigs;
const mockUseSectorPerfConfigs = queriesMock.useSectorPerfConfigs;
const mockUseEquityPremiumConfigs = queriesMock.useEquityPremiumConfigs;
const mockUseBondPerfConfigs = queriesMock.useBondPerfConfigs;

vi.mock('../hooks/useSortable', () => ({
  useSortable: ({ data }: any) => ({
    sorted: data ?? [],
    sortCol: 'name',
    sortDir: 'asc',
    toggle: vi.fn(),
    indicator: () => ' ▲',
    thStyle: () => ({ cursor: 'pointer' }),
  }),
}));

import GlobalConfigPage from './GlobalConfigPage';

function setupDefaultMocks() {
  mockUseSystemSetting.mockReturnValue({ data: { value: '0.004' }, isError: false });
  mockUseSetSystemSetting.mockReturnValue({ mutateAsync: vi.fn().mockResolvedValue({}), isPending: false });
  mockUseAllAccounts.mockReturnValue(queryResult([]));
  mockUsePortfolios.mockReturnValue({ data: [] });
  mockUseProducts.mockReturnValue({ data: MOCK_PRODUCTS, refetch: vi.fn() });
  mockUseMacroRegions.mockReturnValue({ data: MOCK_REGIONS, refetch: vi.fn() });
  mockUseCountryPerfConfigs.mockReturnValue({ data: MOCK_COUNTRIES, refetch: vi.fn() });
  mockUseSectorPerfConfigs.mockReturnValue({ data: MOCK_SECTORS, refetch: vi.fn() });
  mockUseEquityPremiumConfigs.mockReturnValue({ data: MOCK_EQUITY_PREMIUM_COUNTRIES, refetch: vi.fn() });
  mockUseBondPerfConfigs.mockReturnValue({ data: MOCK_BOND_COUNTRIES, refetch: vi.fn() });
}

describe('GlobalConfigPage — Rééquilibrage (tolerance thresholds)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupDefaultMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders the tolerance section with both threshold fields', () => {
    render(<GlobalConfigPage />);
    expect(screen.getByText(/Rééquilibrage — seuils de tolérance/i)).toBeInTheDocument();
    expect(screen.getByLabelText('Seuil OK (%)')).toBeInTheDocument();
    expect(screen.getByLabelText('Seuil alerte (%)')).toBeInTheDocument();
  });

  it('saving the OK threshold calls mutateAsync with the correct key', async () => {
    const mockMutateAsync = vi.fn().mockResolvedValue({});
    mockUseSetSystemSetting.mockReturnValue({ mutateAsync: mockMutateAsync, isPending: false });

    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);

    const okInput = screen.getByLabelText('Seuil OK (%)');
    await user.clear(okInput);
    await user.type(okInput, '1.5');
    // Each SettingField wraps its own <label>/<input>/<button> in one flex div —
    // find the "Enregistrer" button that's a sibling of this specific input.
    const saveBtn = screen.getAllByText('Enregistrer').find((b) => b.closest('div')?.contains(okInput))!;
    await user.click(saveBtn);

    expect(mockMutateAsync).toHaveBeenCalledWith({ key: 'rebalancing.tolerance_ok_pct', value: '1.5' });
  }, 10000);

  it('saving the warning threshold calls mutateAsync with the correct key', async () => {
    const mockMutateAsync = vi.fn().mockResolvedValue({});
    mockUseSetSystemSetting.mockReturnValue({ mutateAsync: mockMutateAsync, isPending: false });

    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);

    const warningInput = screen.getByLabelText('Seuil alerte (%)');
    await user.clear(warningInput);
    await user.type(warningInput, '3');
    const saveBtn = screen.getAllByText('Enregistrer').find((b) => b.closest('div')?.contains(warningInput))!;
    await user.click(saveBtn);

    expect(mockMutateAsync).toHaveBeenCalledWith({ key: 'rebalancing.tolerance_warning_pct', value: '3' });
  }, 10000);
});
