// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Tests for App.tsx
 * Tests the root component with mocked routing and dependencies.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, fireEvent, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { pfCoreStubs, pfIconStubs } from '../tests/utils/patternfly-mocks';
import { queryResult } from '../tests/utils/queries-mock';
import { makePortfolio } from '../tests/utils/factories';

// Capture navigate mock so tests can assert it was called
const mockNavigate = vi.fn();

// Capture useGitHubUpdateStatus so it can be overridden per-test
const mockUseGitHubUpdateStatus = vi.fn();
// Capture useSearchParams so GlobalLayout can be tested with fromPortfolioId
const mockUseSearchParams = vi.fn();

// Mock react-router-dom — useSearchParams delegates to mockUseSearchParams for per-test control
vi.mock('react-router-dom', () => ({
  BrowserRouter: ({ children }: any) => <>{children}</>,
  Routes: ({ children }: any) => <>{children}</>,
  Route: ({ element }: any) => element ?? null,
  Navigate: ({ to }: any) => <div data-testid="navigate" data-to={to} />,
  useParams: () => ({ portfolioId: '1' }),
  useLocation: () => ({ pathname: '/portfolio/1/dashboard' }),
  useNavigate: () => mockNavigate,
  useSearchParams: (...args: any[]) => mockUseSearchParams(...args),
  NavLink: ({ children, to }: any) => <a href={to}>{children}</a>,
  RouterNavLink: ({ children, to }: any) => <a href={to}>{children}</a>,
  Link: ({ children }: any) => <a>{children}</a>,
  Outlet: () => null,
}));

// Portfolios returned by usePortfolios; a test may list several to check the switcher.
let mockPortfolioList = [makePortfolio({ name: 'Portfolio 1' })];

// Capture FormSelect onChange to test portfolio switching
let capturedFormSelectOnChange: ((e: any, val: string) => void) | null = null;

/** Temporarily overrides window.innerWidth for a narrow/wide-viewport test, restoring it after. */
function withWindowWidth(px: number, run: () => void) {
  const original = window.innerWidth;
  Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: px });
  try {
    run();
  } finally {
    Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: original });
  }
}

/** The sidebar's open-state inline transform. App.tsx sets `translateX(0)`; jsdom 31+
 *  serializes it as `translateX(0px)`, the way browsers do, so accept both spellings. */
const SIDEBAR_OPEN_TRANSFORM = /^translateX\(0(px)?\)$/;

// Mock PatternFly — use shared stubs, override Button and FormSelect to capture callbacks
vi.mock('@patternfly/react-core', () => ({
  ...pfCoreStubs,
  Button: ({ children, onClick }: any) => <button onClick={onClick}>{children}</button>,
  // Capture FormSelect onChange to test portfolio switching. Every portfolio-scoped
  // page renders at once under this test's flattened Routes/Route mocks (no path
  // matching), so more than one FormSelect can mount simultaneously (e.g.
  // MacroContextPage's region selector) — only capture the portfolio switcher
  // itself, identified by its own dedicated className, not whichever FormSelect
  // happens to mount last.
  FormSelect: ({ children, onChange, value, className }: any) => {
    if (className === 'portfolio-switcher-select') capturedFormSelectOnChange = onChange;
    return <select className={className} value={value} onChange={(e: any) => onChange?.(e, e.target.value)}>{children}</select>;
  },
  FormSelectOption: ({ value, label }: any) => <option value={value}>{label}</option>,
}));

vi.mock('@patternfly/react-icons', () => pfIconStubs);

// Mock API queries
vi.mock('./api/queries', async () => (await import('../tests/utils/queries-mock')).withMutationHooks({
  useAppVersion: () => mockUseQuery(),
  usePortfolios: () => queryResult(mockPortfolioList),
  useCreatePortfolio: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useRenamePortfolio: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDeletePortfolio: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDashboard: () => queryResult(undefined),
  useHoldings: () => queryResult(undefined),
  useTransactions: () => queryResult([]),
  useBrokers: () => queryResult([]),
  useProducts: () => queryResult([]),
  useCreateTransaction: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUpdateTransaction: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDeleteTransaction: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useValidateImport: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useCommitImport: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useAccountsSummary: () => queryResult(undefined),
  useDailySnapshots: () => queryResult([]),
  useMonthlySnapshots: () => queryResult([]),
  useDailyWithPools: () => queryResult([]),
  useTRI: () => queryResult(undefined),
  useTWRR: () => queryResult(undefined),
  useHoldingsAtDate: () => queryResult(undefined),
  usePools: () => ({ data: [], refetch: vi.fn() }),
  usePoolProducts: () => ({ data: [], refetch: vi.fn() }),
  useCreatePrice: () => ({ mutateAsync: vi.fn(), isPending: false, isError: false }),
  usePrices: () => queryResult([]),
  useCapitalGains: () => queryResult(undefined),
  useFiscalCarryForwards: () => queryResult([]),
  useCreateCarryForward: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUpdateCarryForward: () => ({ mutate: vi.fn(), isPending: false }),
  useDeleteCarryForward: () => ({ mutate: vi.fn(), isPending: false }),
  useGitHubUpdateStatus: (...args: any[]) => mockUseGitHubUpdateStatus(...args),
  useSystemSetting: () => ({ data: undefined }),
  useSetSystemSetting: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useAllBrokers: () => queryResult([]),
  createBrokerAPI: vi.fn(),
  updateBrokerAPI: vi.fn(),
  deleteBrokerAPI: vi.fn(),
  useEtfComposition: () => queryResult(undefined),
  usePoolAllocation: () => ({ data: undefined }),
  useMacroRegions: () => ({ data: [] }),
  createMacroRegion: vi.fn(),
  updateMacroRegion: vi.fn(),
  deleteMacroRegion: vi.fn(),
  useCountryPerformance: () => queryResult([]),
  useCountryPerfConfigs: () => ({ data: [] }),
  createCountryPerfConfig: vi.fn(),
  updateCountryPerfConfig: vi.fn(),
  deleteCountryPerfConfig: vi.fn(),
  useSectorPerformance: () => queryResult([]),
  useSectorPerfConfigs: () => ({ data: [] }),
  createSectorPerfConfig: vi.fn(),
  updateSectorPerfConfig: vi.fn(),
  deleteSectorPerfConfig: vi.fn(),
  useEquityPremium: () => queryResult([]),
  useEquityPremiumConfigs: () => ({ data: [] }),
  createEquityPremiumConfig: vi.fn(),
  updateEquityPremiumConfig: vi.fn(),
  deleteEquityPremiumConfig: vi.fn(),
  useBondPerformance: () => queryResult([]),
  useBondPerfConfigs: () => ({ data: [] }),
  createBondPerfConfig: vi.fn(),
  updateBondPerfConfig: vi.fn(),
  deleteBondPerfConfig: vi.fn(),
}));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const mockUseQuery = vi.fn((_a?: any, _b?: any) => queryResult(undefined as any));

vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  useQuery: (a: any, b: any) => mockUseQuery(a, b),
  useMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
  QueryClient: class {},
  QueryClientProvider: ({ children }: any) => children,
}));

// Mock hooks
vi.mock('./hooks/useAutoRefresh', () => ({
  useAutoRefresh: vi.fn(),
  REFRESH_KEYS: [],
}));

vi.mock('./hooks/useSyncStatus', () => ({
  useSyncStatus: () => ({ data: undefined }),
  formatSyncDateTime: () => null,
}));

// Mock components
vi.mock('./components/RefreshBanner', () => ({
  default: () => null,
}));

vi.mock('./components/SyncBadge', () => ({
  default: () => null,
}));

vi.mock('./components/FrDatePicker', () => ({
  default: ({ value, onChange }: any) => (
    <input type="date" value={value} onChange={(e) => onChange?.(e.target.value)} />
  ),
}));

// Mock pages to avoid recursive dependencies
vi.mock('./pages/PortfolioSelectPage', () => ({
  default: () => <div data-testid="portfolio-select-page">PortfolioSelectPage</div>,
}));

vi.mock('./pages/DashboardPage', () => ({
  default: () => <div data-testid="dashboard-page">DashboardPage</div>,
}));

vi.mock('./pages/TransactionsPage', () => ({
  default: () => <div data-testid="transactions-page">TransactionsPage</div>,
}));

vi.mock('./pages/PerformancePage', () => ({
  default: () => <div data-testid="performance-page">PerformancePage</div>,
}));

vi.mock('./pages/HoldingsPage', () => ({
  default: () => <div data-testid="positions-page">PositionsPage</div>,
}));

vi.mock('./pages/ManualPricePage', () => ({
  default: () => <div data-testid="manual-price-page">ManualPricePage</div>,
}));

vi.mock('./pages/AccountsSummaryPage', () => ({
  default: () => <div data-testid="synthese-page">SyntheseComptesPage</div>,
}));

vi.mock('./pages/AdminPage', () => ({
  default: () => <div data-testid="admin-page">AdminPage</div>,
}));

vi.mock('./pages/SystemAdminPage', () => ({
  default: () => <div data-testid="system-admin-page">SystemAdminPage</div>,
}));

vi.mock('./pages/CapitalGainsPage', () => ({
  default: () => <div data-testid="pv-page">PVPage</div>,
}));

vi.mock('./pages/TaxPage', () => ({
  default: () => <div data-testid="fiscalite-page">FiscalitePage</div>,
}));

vi.mock('./pages/IndicatorsPage', () => ({
  default: () => <div data-testid="indicators-page">IndicatorsPage</div>,
}));

// A component that throws so we can test the ErrorBoundary
let shouldThrow = false;
vi.mock('./pages/RebalancingPage', () => ({
  default: () => {
    if (shouldThrow) throw new Error('Simulated crash for ErrorBoundary test');
    return <div data-testid="rebalancing-page">RebalancingPage</div>;
  },
}));

import App from './App';

describe('App', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    shouldThrow = false;
    capturedFormSelectOnChange = null;
    mockPortfolioList = [makePortfolio({ name: 'Portfolio 1' })];
    mockNavigate.mockReset();
    mockUseQuery.mockReturnValue(queryResult(undefined));
    mockUseGitHubUpdateStatus.mockReturnValue({ data: { status: 'up_to_date', current_version: '0.1.0', latest_version: '0.1.0', release_url: null, checked_at: null, error: null } });
    mockUseSearchParams.mockReturnValue([new URLSearchParams(), () => {}]);
  });

  it('renders every page element and redirects / and unknown portfolio paths', () => {
    const { getByTestId, getAllByTestId } = render(<App />);
    for (const id of [
      'portfolio-select-page', 'dashboard-page', 'positions-page', 'rebalancing-page',
      'transactions-page', 'performance-page', 'manual-price-page', 'synthese-page',
      'pv-page', 'fiscalite-page', 'admin-page', 'indicators-page', 'system-admin-page',
    ]) {
      expect(getByTestId(id)).toBeInTheDocument();
    }
    expect(getAllByTestId('navigate').map(n => n.getAttribute('data-to')))
      .toEqual(['/portfolios', '/portfolio/1/dashboard']);
  });

  it('shows the backend version in every masthead once it is known', () => {
    mockUseQuery.mockReturnValue(queryResult({ version: '0.4.0' }));
    render(<App />);
    const versions = Array.from(document.querySelectorAll('.cmn-app-version'), el => el.textContent);
    // Root, portfolio and the three global layouts all render under the flattened route mock.
    expect(versions).toEqual(['v0.4.0', 'v0.4.0', 'v0.4.0', 'v0.4.0', 'v0.4.0']);
  });

  it('shows no version before the backend reports one', () => {
    render(<App />);
    expect(document.querySelector('.cmn-app-version')).toBeNull();
  });

  it('lists the portfolios in the switcher with the current one selected', () => {
    mockPortfolioList = [makePortfolio({ id: 2, name: 'Portfolio 2' }), makePortfolio({ id: 1, name: 'Portfolio 1' })];
    render(<App />);
    const switcher = document.querySelector('select.portfolio-switcher-select') as HTMLSelectElement;
    expect(Array.from(switcher.options, o => [o.value, o.textContent])).toEqual([['2', 'Portfolio 2'], ['1', 'Portfolio 1']]);
    expect(switcher.value).toBe('1');
  });

  it('switching to another portfolio navigates to its dashboard', () => {
    render(<App />);
    expect(capturedFormSelectOnChange).not.toBeNull();
    capturedFormSelectOnChange!({} as any, '2');
    expect(mockNavigate).toHaveBeenCalledWith('/portfolio/2/dashboard');
  });

  it('picking the current portfolio again does not navigate', () => {
    render(<App />);
    expect(capturedFormSelectOnChange).not.toBeNull();
    capturedFormSelectOnChange!({} as any, '1');
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('Gérer les portefeuilles button navigates to /portfolios', () => {
    const { getByRole } = render(<App />);
    fireEvent.click(getByRole('button', { name: 'Gérer les portefeuilles' }));
    expect(mockNavigate).toHaveBeenCalledWith('/portfolios');
  });

  it('the sidebar links every portfolio page and the global pages with ?from=', () => {
    const { getByTestId } = render(<App />);
    const links = Array.from(getByTestId('sidebar').querySelectorAll('a'), a => [a.textContent, a.getAttribute('href')]);
    expect(links).toEqual([
      ['Dashboard', '/portfolio/1/dashboard'],
      ['Positions', '/portfolio/1/positions'],
      ['Rééquilibrage', '/portfolio/1/rebalancing'],
      ['Comptes', '/portfolio/1/synthese'],
      ['Transactions', '/portfolio/1/transactions'],
      ['Import Excel', '/portfolio/1/import'],
      ['Performance', '/portfolio/1/performance'],
      ['Prix manuels', '/portfolio/1/prices'],
      ['Plus-values', '/portfolio/1/pv'],
      ['Fiscalité', '/portfolio/1/fiscalite'],
      ['Contexte macro', '/portfolio/1/macro-context'],
      ['Configuration portefeuille', '/portfolio/1/admin'],
      ['Configuration générale', '/config?from=1'],
      ['Indicateurs macro', '/indicators?from=1'],
      ['Administration système', '/system?from=1'],
    ]);
  });

  it('sidebar toggle shows/hides the sidebar via a direct inline style at narrow widths (issue #118)', async () => {
    // jsdom's default window.innerWidth is 1024 — already narrow, no override needed.
    expect(window.innerWidth).toBeLessThan(1200);
    const user = userEvent.setup({ delay: null });
    render(<App />);
    const toggle = document.querySelector('[aria-label="Afficher ou masquer le menu"]') as HTMLButtonElement;
    const sidebar = document.querySelector('[data-testid="sidebar"]') as HTMLElement;
    expect(toggle).toBeInTheDocument();
    // Starts open — also pushes the main content aside (issue #118 follow-up: PatternFly's
    // own CSS treats the sidebar as an off-canvas overlay below its xl breakpoint by default,
    // which covered the dashboard content with no way to interact with it).
    expect(sidebar.style.transform).toMatch(SIDEBAR_OPEN_TRANSFORM);
    expect(sidebar.getAttribute('data-sidebar-open')).toBe('true');
    expect(sidebar.className).toContain('pie-sidebar-pushing');
    await user.click(toggle);
    expect(sidebar.style.transform).toBe('translateX(-100%)');
    expect(sidebar.getAttribute('data-sidebar-open')).toBe('false');
    expect(sidebar.className).not.toContain('pie-sidebar-pushing');
    await user.click(toggle);
    expect(sidebar.style.transform).toMatch(SIDEBAR_OPEN_TRANSFORM);
    expect(sidebar.className).toContain('pie-sidebar-pushing');
  });

  // Regression: wide viewports used to force the sidebar open, so the toggle did nothing there
  it('sidebar toggle shows/hides the sidebar at wide widths too, with no inline style override', () => {
    withWindowWidth(1400, () => {
      render(<App />);
      const toggle = document.querySelector('[aria-label="Afficher ou masquer le menu"]') as HTMLButtonElement;
      const sidebar = document.querySelector('[data-testid="sidebar"]') as HTMLElement;
      expect(sidebar.getAttribute('data-sidebar-open')).toBe('true');
      fireEvent.click(toggle);
      expect(sidebar.getAttribute('data-sidebar-open')).toBe('false');
      fireEvent.click(toggle);
      expect(sidebar.getAttribute('data-sidebar-open')).toBe('true');
      // Wide viewports rely on PatternFly's own grid column (and its pf-m-collapsed class) for
      // the sidebar, not the inline style or the push-margin override, which only apply while narrow.
      expect(sidebar.getAttribute('style')).toBeFalsy();
      expect(sidebar.className).not.toContain('pie-sidebar-pushing');
    });
  });

  it('narrowness recomputes on a real window resize event, not just at mount', () => {
    withWindowWidth(1400, () => {
      render(<App />);
      const sidebar = document.querySelector('[data-testid="sidebar"]') as HTMLElement;
      expect(sidebar.getAttribute('style')).toBeFalsy();
      Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 1024 });
      act(() => { fireEvent(window, new Event('resize')); });
      expect(sidebar.style.transform).toMatch(SIDEBAR_OPEN_TRANSFORM);
    });
  });

  it('re-checks narrowness for as long as it takes to absorb a slow WebView2 startup, never giving up', () => {
    vi.useFakeTimers();
    withWindowWidth(1400, () => {
      render(<App />);
      let sidebar = document.querySelector('[data-testid="sidebar"]') as HTMLElement;
      expect(sidebar.getAttribute('style')).toBeFalsy();
      // The native launcher does real blocking work at startup (Postgres init,
      // migrations, spawning the backend) before its real window bounds settle, and how
      // long that takes isn't bounded -- confirmed live that neither a single short-delay
      // re-check nor a 10s bounded poll were enough (issue #118). Advance well past both
      // of those previously-tried (and insufficient) windows.
      Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 1024 });
      act(() => { vi.advanceTimersByTime(30000); });
      sidebar = document.querySelector('[data-testid="sidebar"]') as HTMLElement;
      expect(sidebar.style.transform).toMatch(SIDEBAR_OPEN_TRANSFORM);
    });
    vi.useRealTimers();
  });

  // ── ErrorBoundary ─────────────────────────────────────────────────────────

  it('ErrorBoundary shows error message when a child crashes', () => {
    shouldThrow = true;
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { getByText } = render(<App />);
    expect(getByText('Une erreur est survenue')).toBeInTheDocument();
    expect(getByText('Simulated crash for ErrorBoundary test')).toBeInTheDocument();
    spy.mockRestore();
  });

  it('ErrorBoundary Réessayer button renders the page again once it stops crashing', () => {
    shouldThrow = true;
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { getByText, queryByText, queryByTestId } = render(<App />);
    expect(queryByTestId('rebalancing-page')).toBeNull();
    shouldThrow = false;
    fireEvent.click(getByText('Réessayer'));
    expect(queryByText('Une erreur est survenue')).toBeNull();
    expect(queryByTestId('rebalancing-page')).toBeInTheDocument();
    spy.mockRestore();
  });
});

// ── Global layout back button and update badge ──────────────────────────────

describe('App — global back button and update badge', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    shouldThrow = false;
    capturedFormSelectOnChange = null;
    mockPortfolioList = [makePortfolio({ name: 'Portfolio 1' })];
    mockNavigate.mockReset();
    mockUseQuery.mockReturnValue(queryResult(undefined));
    mockUseGitHubUpdateStatus.mockReturnValue({ data: { status: 'up_to_date', current_version: '0.1.0', latest_version: '0.1.0', release_url: null, checked_at: null, error: null } });
    mockUseSearchParams.mockReturnValue([new URLSearchParams(), () => {}]);
  });

  it.each([
    ['without ?from=, goes home', '', "Retour à l'accueil", '/'],
    ['with ?from=1, goes back to that portfolio', 'from=1', 'Retour au portefeuille', '/portfolio/1/dashboard'],
  ])('the global back button, %s', (_label, query, title, target) => {
    mockUseSearchParams.mockReturnValue([new URLSearchParams(query), () => {}]);
    const { getAllByRole } = render(<App />);
    // Configuration, indicators and system pages each render their own GlobalLayout.
    const backButtons = getAllByRole('button', { name: '← Retour' });
    expect(backButtons).toHaveLength(3);
    const back = backButtons[0];
    expect(back).toHaveAttribute('title', title);
    fireEvent.click(back);
    expect(mockNavigate).toHaveBeenCalledWith(target);
  });

  it('the global back button highlights on hover and clears on leave', () => {
    const { getAllByRole } = render(<App />);
    const back = getAllByRole('button', { name: '← Retour' })[0];
    fireEvent.mouseEnter(back);
    expect(back.style.backgroundColor).toBe('rgba(255, 255, 255, 0.12)');
    fireEvent.mouseLeave(back);
    expect(back.style.backgroundColor).toBe('transparent');
  });

  it.each([
    ['update_available', true],
    ['up_to_date', false],
  ])('the system admin link shows the update badge only when an update is available (%s)', (status, shown) => {
    mockUseGitHubUpdateStatus.mockReturnValue({
      data: { status, current_version: '0.1.0', latest_version: '0.2.0', release_url: 'https://github.com', checked_at: null, error: null },
    });
    const { getByRole } = render(<App />);
    const badge = getByRole('link', { name: 'Administration système' }).querySelector('[data-testid="update-badge"]');
    expect(badge !== null).toBe(shown);
  });
});
