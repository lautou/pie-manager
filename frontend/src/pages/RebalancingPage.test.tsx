// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Tests for RebalancingPage
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { pfCoreStubs } from '../../tests/utils/patternfly-mocks';
import { queryResult } from '../../tests/utils/queries-mock';

// Mock react-router-dom
vi.mock('react-router-dom', () => ({
  useParams: () => ({ portfolioId: '1' }),
  useNavigate: () => vi.fn(),
}));

// Mock PatternFly core — Tooltip exposes its content as a title
vi.mock('@patternfly/react-core', () => ({
  ...pfCoreStubs,
  Tooltip: ({ children, content }: any) => (
    <div title={typeof content === 'string' ? content : String(content ?? '')}>
      {children}
    </div>
  ),
}));

// Mock SyncBadge
vi.mock('../components/SyncBadge', () => ({
  default: () => <span data-testid="sync-badge" />,
}));

// Mock format utils
vi.mock('../utils/format', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../utils/format')>()),
  formatEUR: (val: number) => `${val.toFixed(2)} €`,
  formatPct1: (val: number, withSign?: boolean) => `${withSign && val > 0 ? '+' : ''}${val.toFixed(1)} %`,
}));

// Mock API client: each test's simulation result is set in beforeEach / givenSimulation
vi.mock('../api/client', () => ({
  default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() },
}));

// Mock API queries
const mockUseDashboard = vi.fn();
/** The saved system settings, by key; none by default. */
const mockSettings = new Map<string, string>();

vi.mock('../api/queries', async (importOriginal) => ({
  // Real API functions (simulateRebalancing, refreshPrices, restoreBackup...) on the mocked apiClient.
  ...(await importOriginal<object>()),
  useDashboard: (...args: any[]) => mockUseDashboard(...args),
  // No rebalancing.tolerance_* rows saved → components fall back to their defaults (1% / 2%).
  useSystemSetting: (key: string) => ({ data: mockSettings.has(key) ? { value: mockSettings.get(key) } : undefined }),
}));

const mockDashboard = {
  total_eur: 100000,
  offensive_eur: 50000,
  defensive_eur: 50000,
  liquidity_eur: 1000,
  last_updated: null,
  pools: [
    { id: 1, name: 'Asie', strategy: 'Offensive', target_pct: 0.25, current_value_eur: 25000, current_pct: 25, gap_pct: 0 },
    { id: 2, name: 'Or', strategy: 'Defensive', target_pct: 0.25, current_value_eur: 20000, current_pct: 20, gap_pct: -5 },
  ],
};

// Both pools are already at target → nothing needed beyond the distributed capital.
const DEFAULT_SIMULATION = {
  total_current: 100000,
  total_apport: 10000,
  total_after: 110000,
  injection_total_needed: 0,
  pools: [
    {
      id: 1, name: 'Asie', strategy: 'Offensive', target_pct: 0.25,
      current_value: 25000, current_pct: 25, injection_amount: 2500,
      hybrid_amount: 2500, rebalance_amount: 0,
      injection_fee: 0, rebalance_fee: 0, hybrid_fee: 0,
      injection_net: 2500, rebalance_net: 0, hybrid_net: 2500,
    },
    {
      id: 2, name: 'Or', strategy: 'Defensive', target_pct: 0.25,
      current_value: 20000, current_pct: 20, injection_amount: 7500,
      hybrid_amount: 7500, rebalance_amount: 5000,
      injection_fee: 0, rebalance_fee: 0, hybrid_fee: 0,
      injection_net: 7500, rebalance_net: 5000, hybrid_net: 7500,
    },
  ],
};

/** One pool of a simulation, at 25 % target, with whatever a test overrides. */
function simPool(overrides: Record<string, unknown>) {
  return {
    id: 1, name: 'Asie', strategy: 'Offensive', target_pct: 0.25,
    current_value: 25000, current_pct: 25,
    injection_amount: 0, hybrid_amount: 0, rebalance_amount: 0,
    ...overrides,
  };
}

import apiClient from '../api/client';
import RebalancingPage from './RebalancingPage';
import { ui } from '../theme/uiColors';

const post = vi.mocked(apiClient.post);
const DEBOUNCE_WAIT = { timeout: 1500 };

function givenSimulation(data: Record<string, unknown>) {
  post.mockResolvedValue({ data });
}

function renderPage(dashboard: unknown = mockDashboard) {
  mockUseDashboard.mockReturnValue(queryResult(dashboard));
  const user = userEvent.setup({ delay: null });
  const view = render(<RebalancingPage />);
  return { user, ...view };
}

/** Waits for a simulation request whose body contains `body`. */
async function expectSimulationRequest(body: Record<string, unknown>) {
  await waitFor(() => expect(post).toHaveBeenCalledWith(
    '/api/dashboard/rebalancing', expect.objectContaining(body),
  ), DEBOUNCE_WAIT);
}

/** The simulation card of a pool, once the results are shown. */
async function findPoolCard(name: string): Promise<HTMLElement> {
  const title = await screen.findByText(name, { selector: '.pt-rb-pool strong' }, DEBOUNCE_WAIT);
  return title.closest('.pt-rb-pool') as HTMLElement;
}

const banner = () => document.querySelector('.pt-rb-banner') as HTMLElement | null;
const injectionInput = () => document.querySelector('.pt-rb-injection-input') as HTMLInputElement;

describe('RebalancingPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSettings.clear();
    givenSimulation(DEFAULT_SIMULATION);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  // ── Loading and errors ────────────────────────────────────────────────────

  it('shows a spinner while the dashboard loads, without simulating', () => {
    mockUseDashboard.mockReturnValue({ data: undefined, isLoading: true, isError: false });
    render(<RebalancingPage />);
    expect(screen.getByTestId('spinner')).toBeInTheDocument();
    expect(post).not.toHaveBeenCalled();
  });

  it.each([
    ['the dashboard fails to load', { data: undefined, isLoading: false, isError: true }],
    ['the dashboard data is null', queryResult(null)],
  ])('shows the loading error when %s', (_label, result) => {
    mockUseDashboard.mockReturnValue(result);
    render(<RebalancingPage />);
    expect(screen.getByText(/Erreur lors du chargement des données/i)).toBeInTheDocument();
    expect(post).not.toHaveBeenCalled();
  });

  // ── Layout and controls ───────────────────────────────────────────────────

  it('renders the title, sync badge and simulator with "Injection seule" selected', () => {
    renderPage();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Rééquilibrage');
    expect(screen.getByTestId('sync-badge')).toBeInTheDocument();
    expect(screen.getByText(/Simulateur de rééquilibrage/i)).toBeInTheDocument();
    expect(screen.getByTestId('toggle-Injection seule')).toHaveAttribute('data-selected', 'true');
    expect(screen.getByTestId('toggle-Hybride')).toHaveAttribute('data-selected', 'false');
    expect(screen.getByTestId('toggle-Rééquilibrage complet')).toHaveAttribute('data-selected', 'false');
  });

  it('shows the hint and no pool before the first simulation returns', () => {
    post.mockImplementation(() => new Promise(() => {}));
    renderPage();
    expect(screen.getByText(/Saisissez un montant/i)).toBeInTheDocument();
    expect(document.querySelector('.pt-rb-pool')).toBeNull();
  });

  it.each([
    ['the account liquidity', mockDashboard, '+ 1000.00 € liquidités'],
    ['zero when the dashboard has no liquidity_eur', { ...mockDashboard, liquidity_eur: undefined }, '+ 0.00 € liquidités'],
  ])('shows %s next to the capital to inject', (_label, dashboard, hint) => {
    renderPage(dashboard);
    expect(screen.getByText(hint)).toBeInTheDocument();
  });

  it('shows the brokerage fee inputs at zero', () => {
    renderPage();
    expect(screen.getByText(/Frais de courtage/i)).toBeInTheDocument();
    expect(screen.getByLabelText('Commission (%)')).toHaveValue(0);
    expect(screen.getByLabelText('Commission min (€/trade)')).toHaveValue(0);
  });

  it.each([
    ['Hybride', /Meilleur compromis/, true],
    ['Rééquilibrage complet', /Sans injection externe/, false],
  ])('switching to %s shows its description', async (mode, description, hasInjection) => {
    const { user } = renderPage();
    await user.click(screen.getByTestId(`toggle-${mode}`));
    expect(screen.getByTestId(`toggle-${mode}`)).toHaveAttribute('data-selected', 'true');
    expect(screen.getByText(description)).toBeInTheDocument();
    // No capital to inject in the hard mode
    expect(screen.queryByText('Liquidités seules') !== null).toBe(hasInjection);
  });

  it('switching from Hybride back to Injection seule restores its description', async () => {
    const { user } = renderPage();
    await user.click(screen.getByTestId('toggle-Hybride'));
    await user.click(screen.getByTestId('toggle-Injection seule'));
    expect(screen.getByTestId('toggle-Injection seule')).toHaveAttribute('data-selected', 'true');
    expect(screen.getByText(/Proportionnel aux manques individuels/)).toBeInTheDocument();
  });

  // ── Simulation requests ───────────────────────────────────────────────────

  it('simulates "cash only" as soon as the dashboard is loaded', async () => {
    renderPage();
    await expectSimulationRequest({ portfolio_id: 1, external_injection: 0, commission_pct: 0, commission_min: 0 });
    expect(await findPoolCard('Asie')).toBeInTheDocument();
    expect(await findPoolCard('Or')).toBeInTheDocument();
  });

  it.each([
    [/^\+1\sk\s€$/, 1000],
    [/^\+5\sk\s€$/, 5000],
    [/^\+50\sk\s€$/, 50000],
  ])('clicking the %s preset selects it and re-simulates with that injection', async (label, amount) => {
    const { user } = renderPage();
    await user.click(screen.getByText(label));
    expect(screen.getByText(label)).toHaveClass('pt-rb-preset--selected');
    expect(screen.getByText('Liquidités seules')).not.toHaveClass('pt-rb-preset--selected');
    expect(injectionInput()).toHaveValue(amount);
    await expectSimulationRequest({ external_injection: amount });
  });

  it('typing an amount into the injection input re-simulates with it, clearing it falls back to 0', async () => {
    const { user } = renderPage();
    await user.type(injectionInput(), '2000');
    await expectSimulationRequest({ external_injection: 2000 });

    post.mockClear();
    await user.clear(injectionInput());
    expect(injectionInput()).toHaveValue(0);
    await expectSimulationRequest({ external_injection: 0 });
  });

  it.each([
    ['the API error message', { response: { data: { detail: { code: 'x.y', message: 'Boom' } } } }, 'Boom'],
    ['a generic message when the error has no detail', new Error('Network error'), 'La simulation a échoué'],
  ])('a failed simulation shows %s', async (_label, error, message) => {
    post.mockRejectedValueOnce(error);
    renderPage();
    expect(await screen.findByText(message, {}, DEBOUNCE_WAIT)).toBeInTheDocument();
    expect(screen.getByTestId('alert-danger')).toBeInTheDocument();
  });

  it('a successful simulation after a failed one clears the error', async () => {
    post.mockRejectedValueOnce(new Error('Network error'));
    const { user } = renderPage();
    await screen.findByText('La simulation a échoué', {}, DEBOUNCE_WAIT);
    await user.type(injectionInput(), '2000');
    await findPoolCard('Asie');
    expect(screen.queryByText('La simulation a échoué')).not.toBeInTheDocument();
  });

  it('a slow older simulation answering after a newer one is ignored', async () => {
    let answerFirst: (value: unknown) => void = () => {};
    post.mockImplementationOnce(() => new Promise((resolve) => { answerFirst = resolve; }));
    const { user } = renderPage();
    await expectSimulationRequest({ external_injection: 0 });

    await user.type(injectionInput(), '2000');
    await findPoolCard('Asie');
    answerFirst({ data: { ...DEFAULT_SIMULATION, pools: [simPool({ id: 9, name: 'Stale' })] } });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByText('Stale')).not.toBeInTheDocument();
    expect(await findPoolCard('Asie')).toBeInTheDocument();
  });

  it('a slow older simulation failing after a newer one shows no error', async () => {
    let failFirst: (reason: unknown) => void = () => {};
    post.mockImplementationOnce(() => new Promise((_resolve, reject) => { failFirst = reject; }));
    const { user } = renderPage();
    await expectSimulationRequest({ external_injection: 0 });

    await user.type(injectionInput(), '2000');
    await findPoolCard('Asie');
    failFirst(new Error('Network error'));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByText('La simulation a échoué')).not.toBeInTheDocument();
  });

  it('focusing the injection input selects its text', () => {
    renderPage();
    const select = vi.spyOn(injectionInput(), 'select');
    fireEvent.focus(injectionInput());
    expect(select).toHaveBeenCalled();
  });

  it.each([
    ['Commission (%)', '2', { commission_pct: 2, commission_min: 0 }],
    ['Commission min (€/trade)', '1', { commission_pct: 0, commission_min: 1 }],
  ])('changing %s once results are shown re-simulates with it', async (label, typed, body) => {
    const { user } = renderPage();
    await findPoolCard('Asie');
    await user.type(screen.getByLabelText(label), typed);
    await expectSimulationRequest(body);
  });

  it('changing the commission before any result does not re-simulate', async () => {
    post.mockImplementation(() => new Promise(() => {}));
    const { user } = renderPage();
    await user.type(screen.getByLabelText('Commission min (€/trade)'), '1');
    await new Promise((resolve) => setTimeout(resolve, 700));
    // Only the initial "cash only" simulation
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('clearing the minimum commission input falls back to zero', async () => {
    const { user } = renderPage();
    const minInput = screen.getByLabelText('Commission min (€/trade)');
    await user.type(minInput, '1');
    expect(minInput).toHaveValue(1);
    await user.clear(minInput);
    expect(minInput).toHaveValue(0);
  });

  it('issue #109: clears the pending debounce timer on unmount — no post-unmount fetch fires', async () => {
    // Revert the RebalancingPage.tsx cleanup effect and this test fails: the 600ms debounced
    // fetch would fire after unmount and call apiClient.post again.
    const { user, unmount } = renderPage();

    // Arms the 600ms debounce timer via handleInjectionChange.
    await user.click(screen.getByText(/^\+1\sk\s€$/));

    const postCallCountAtUnmount = post.mock.calls.length;
    unmount();

    // Wait past the 600ms debounce window with real timers (see
    // .claude/rules/frontend-test-tooling.md: userEvent needs real timers).
    await new Promise((resolve) => setTimeout(resolve, 700));

    expect(post.mock.calls.length).toBe(postCallCountAtUnmount);
  });

  it('shows "Calcul…" in hard mode while the simulation is pending', async () => {
    post.mockImplementation(() => new Promise(() => {}));
    const { user } = renderPage();
    await user.click(screen.getByTestId('toggle-Rééquilibrage complet'));
    expect(screen.getByText('Calcul…')).toBeInTheDocument();
  });

  // ── Pool cards ────────────────────────────────────────────────────────────

  it('shows each pool with its buy amount, target, before/after shares and values', async () => {
    renderPage();
    const asie = await findPoolCard('Asie');
    const action = within(asie).getByText(/🟢 Acheter/);
    expect(action).toHaveTextContent('🟢 Acheter 2500.00 €');
    expect(action.style.color).toBe(ui.text.success);
    expect(within(asie).getByText('Cible : 25.0 %')).toBeInTheDocument();
    // after = (25000 + 2500) / 110000 = 25.0 %
    expect(within(asie).getByText('25000.00 € → 27500.00 €')).toBeInTheDocument();

    const or = await findPoolCard('Or');
    expect(within(or).getByText(/🟢 Acheter/)).toHaveTextContent('🟢 Acheter 7500.00 €');
    expect(within(or).getByText('20.0 %')).toBeInTheDocument();
    expect(within(or).getByText('25.0 %')).toBeInTheDocument();
  });

  it('shows the fees and net amount of a trade once a commission is set', async () => {
    givenSimulation({
      total_current: 100000, total_apport: 5000, total_after: 105000,
      pools: [simPool({
        injection_amount: 5000, hybrid_amount: 5000,
        injection_fee: 25.0, hybrid_fee: 25.0, injection_net: 4975.0, hybrid_net: 4975.0,
      })],
    });
    const { user } = renderPage();
    const asie = await findPoolCard('Asie');
    expect(asie.querySelector('.pt-rb-fees')).toBeNull();

    await user.type(screen.getByLabelText('Commission (%)'), '0.5');
    expect(asie.querySelector('.pt-rb-fees')?.textContent).toBe('Frais : 25.00 € — Net : 4975.00 €');
  });

  it('shows a sell amount in red in hard mode', async () => {
    givenSimulation({
      total_current: 100000, total_apport: 0, total_after: 100000,
      pools: [simPool({ current_value: 30000, current_pct: 30, rebalance_amount: -5000, rebalance_net: -5000 })],
    });
    const { user } = renderPage();
    await findPoolCard('Asie');
    await user.click(screen.getByTestId('toggle-Rééquilibrage complet'));
    const action = within(await findPoolCard('Asie')).getByText(/🔴 Vendre/);
    expect(action).toHaveTextContent('🔴 Vendre 5000.00 €');
    expect(action.style.color).toBe(ui.text.danger);
  });

  it('shows no fees row in hard mode when a pool omits rebalance_fee/rebalance_net', async () => {
    givenSimulation({
      total_current: 100000, total_apport: 0, total_after: 100000,
      pools: [simPool({
        name: 'Or', strategy: 'Defensive', current_value: 22000, current_pct: 22, rebalance_amount: 3000,
        injection_fee: 15.0, hybrid_fee: 15.0, injection_net: 2985.0, hybrid_net: 2985.0,
      })],
    });
    const { user } = renderPage();
    await user.type(screen.getByLabelText('Commission (%)'), '0.5');
    await findPoolCard('Or');
    await user.click(screen.getByTestId('toggle-Rééquilibrage complet'));

    const or = await findPoolCard('Or');
    expect(within(or).getByText(/🟢 Acheter/)).toHaveTextContent('🟢 Acheter 3000.00 €');
    expect(or.querySelector('.pt-rb-fees')).toBeNull();
  });

  it('hard mode "après" % is computed against total_current, not total_after (leftover liquidity)', async () => {
    // total_apport (existing liquidity) must NOT inflate the denominator in hard mode,
    // which injects nothing: after = (30000 - 5000) / 100000 = 25.0 %, not / 120000 = 20.8 %.
    givenSimulation({
      total_current: 100000, total_apport: 20000, total_after: 120000,
      pools: [simPool({ current_value: 30000, current_pct: 30, rebalance_amount: -5000, rebalance_net: -5000 })],
    });
    const { user } = renderPage();
    await findPoolCard('Asie');
    await user.click(screen.getByTestId('toggle-Rééquilibrage complet'));

    const asie = await findPoolCard('Asie');
    expect(within(asie).getByText('25.0 %')).toBeInTheDocument();
    expect(within(asie).queryByText('20.8 %')).toBeNull();
  });

  it('hard mode with totalCurrent=0 falls back to 0% instead of dividing by zero', async () => {
    givenSimulation({
      total_current: 0, total_apport: 10000, total_after: 10000,
      pools: [simPool({ current_value: 0, current_pct: 12, injection_amount: 2500, hybrid_amount: 2500 })],
    });
    const { user } = renderPage();
    await findPoolCard('Asie');
    await user.click(screen.getByTestId('toggle-Rééquilibrage complet'));

    expect(within(await findPoolCard('Asie')).getByText('0.0 %')).toBeInTheDocument();
  });

  it('shows no banner and no pool when the response omits pools, total_apport and total_current', async () => {
    givenSimulation({ total_after: 100000 });
    renderPage();
    await waitFor(() => expect(screen.queryByText(/Saisissez un montant/i)).toBeNull(), DEBOUNCE_WAIT);
    expect(banner()).toBeNull();
    expect(document.querySelector('.pt-rb-pool')).toBeNull();
  });

  it.each([
    // 2 points over a 25 % target, with the default 1 % / 2 % tolerances
    ['an overweight pool beyond the danger threshold', 27, '🔴 Déséquilibre significatif', ui.text.danger, false],
    ['an underweight pool with no action', 23, '🔴 Déséquilibre significatif', ui.text.danger, true],
    ['a pool between the two thresholds', 26.5, '🟡 Déséquilibre léger', ui.text.warning, false],
    ['a pool on target', 25, '✅ En cible', ui.text.success, false],
  ])('labels %s by severity, explaining the missing action only when underweight', async (_label, currentPct, labelStart, colour, hasTooltip) => {
    givenSimulation({
      total_current: 100000, total_apport: 5000, total_after: 105000,
      pools: [simPool({ current_value: currentPct * 1000, current_pct: currentPct })],
    });
    renderPage();
    const card = await findPoolCard('Asie');
    const severity = card.querySelector('.pt-rb-severity') as HTMLElement;
    expect(severity.textContent?.startsWith(labelStart)).toBe(true);
    expect(severity.style.color).toBe(colour);
    expect(within(card).queryByTitle(/sous-pondéré/i) !== null).toBe(hasTooltip);
  });

  it.each([
    ['the default thresholds', {}, ['En cible : écart < 1%', 'Déséquilibre léger : écart entre 1% et 2%', 'Déséquilibre significatif : écart ≥ 2%']],
    ['the configured thresholds', { 'rebalancing.tolerance_ok_pct': '1.5', 'rebalancing.tolerance_warning_pct': '4' },
      ['En cible : écart < 1.5%', 'Déséquilibre léger : écart entre 1.5% et 4%', 'Déséquilibre significatif : écart ≥ 4%']],
  ])('explains the bar colours above the pools with %s, and the target marker', async (_case, settings, expected) => {
    Object.entries(settings).forEach(([key, value]) => mockSettings.set(key, value));
    renderPage();
    await findPoolCard('Asie');
    const legend = screen.getByRole('note', { name: 'Légende des barres' });
    const items = Array.from(legend.querySelectorAll('.pt-rb-legend-item'));
    expect(items.map(el => el.textContent)).toEqual([...expected, 'Cible du pool']);
    expect(items.slice(0, 3).map(el => (el.querySelector('.pt-rb-legend-swatch') as HTMLElement).style.background))
      .toEqual([ui.status.success, ui.status.warning, ui.status.danger]);
    expect(within(legend).getByText('Seuils réglables dans Configuration générale.')).toBeInTheDocument();
    // Above the cards, not inside one.
    expect(legend.compareDocumentPosition(document.querySelector('.pt-rb-grid')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  // ── Banners ───────────────────────────────────────────────────────────────

  it.each([
    ['enough capital', { injection_total_needed: 0 }, 'pt-rb-banner--ok',
      'Capital suffisant — toutes les cibles sont atteignables.'],
    ['too little capital', { injection_total_needed: 50000 }, 'pt-rb-banner--warning',
      'Capital insuffisant pour atteindre toutes les cibles. Manque : 40000.00 € (disponible : 10000.00 €, nécessaire : 50000.00 €)'],
    ['no reachable target by injection alone', { injection_total_needed: null }, 'pt-rb-banner--warning',
      "Impossible d'atteindre toutes les cibles par simple injection, même avec un capital illimité.Passez en mode Hybride ou Rééquilibrage complet."],
    ['value stuck in an untargeted pool', {
      injection_total_needed: null,
      injection_blocking_pools: [{ id: 9, name: 'Legacy', current_value: 242.94 }, { id: 8, name: 'Old', current_value: 7.06 }],
    }, 'pt-rb-banner--warning',
      '250.00 € sont immobilisés hors cibles actives (Legacy, Old)'],
  ])('"Injection seule" banner with %s', async (_label, simulation, variant, text) => {
    givenSimulation({ ...DEFAULT_SIMULATION, ...simulation });
    renderPage();
    await findPoolCard('Asie');
    expect(banner()).toHaveClass(variant);
    expect(banner()?.textContent).toContain(text);
    expect(banner()?.textContent).toContain('Incluant liquidités à répartir : 10000.00 €.');
  });

  it.each([
    ['liquidity plus an injection', 1039.61],
    ['liquidity alone (same wording, not conditional)', 39.61],
  ])('names the whole capital distributed, %s', async (_label, totalApport) => {
    givenSimulation({ ...DEFAULT_SIMULATION, total_apport: totalApport, injection_total_needed: 0 });
    renderPage();
    await findPoolCard('Asie');
    expect(banner()?.textContent).toContain(`Incluant liquidités à répartir : ${totalApport.toFixed(2)} €.`);
  });

  it.each([
    // Or: 23750 + 2500 = 26250 = 25 % of 105000
    ['every target reached', 23750, 'pt-rb-banner--ok', 'Rééquilibrage complet — tous les pools atteignent leur cible.'],
    // Or: 20000 + 2500 = 22500, 3750 short of 26250
    ['a gap left', 20000, 'pt-rb-banner--warning',
      "Rééquilibrage partiel — un écart de 3750.00 € persiste.Augmentez l'injection ou acceptez un rééquilibrage partiel."],
  ])('shows the hybrid banner with %s once switched to Hybride', async (_label, currentValue, variant, text) => {
    givenSimulation({
      total_current: 100000, total_apport: 5000, total_after: 105000,
      pools: [simPool({
        name: 'Or', strategy: 'Defensive', current_value: currentValue, current_pct: currentValue / 1000,
        hybrid_amount: 2500, injection_amount: 2500,
      })],
    });
    const { user } = renderPage();
    await findPoolCard('Or');
    await user.click(screen.getByTestId('toggle-Hybride'));
    expect(banner()).toHaveClass(variant);
    expect(banner()?.textContent).toContain(text);
    expect(banner()?.textContent).toContain('Incluant liquidités à répartir : 5000.00 €.');
  });
});
