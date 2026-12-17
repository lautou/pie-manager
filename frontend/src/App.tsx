// SPDX-License-Identifier: AGPL-3.0-or-later
import { Navigate, Route, Routes, useLocation, useNavigate, useParams, useSearchParams, NavLink as RouterNavLink } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Button,
  FormSelect, FormSelectOption,
  Masthead,
  MastheadLogo,
  MastheadMain,
  MastheadContent,
  MastheadToggle, MastheadBrand,
  Nav,
  NavItem,
  NavList,
  Page,
  PageSection, PageSectionVariants,
  PageSidebar,
  PageSidebarBody,
  PageToggleButton,
  SkipToContent,
  Content, ContentVariants,
} from '@patternfly/react-core';
import { Component, useCallback, useEffect, useState } from 'react';
import type { ErrorInfo, ReactNode } from 'react';

import i18n from './i18n';
import LanguageSwitcher from './components/LanguageSwitcher';
import './components/common.css';

function AppVersion() {
  const { data } = useAppVersion();
  if (!data?.version) return null;
  return (
    <span className="cmn-app-version">
      v{data.version}
    </span>
  );
}

class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  constructor(props: { children: ReactNode }) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(_error: Error, _info: ErrorInfo) { /* captured by getDerivedStateFromError */ }
  render() {
    if (this.state.error) {
      return (
        <PageSection hasBodyWrapper={false} variant={PageSectionVariants.default}>
          <Content>
            <Content component={ContentVariants.h2}>{i18n.t('error.generic')}</Content>
            <Content component={ContentVariants.p} className="cmn-error-text">
              {this.state.error.message}
            </Content>
            <Button variant="primary" onClick={() => this.setState({ error: null })}>
              {i18n.t('error.retry')}
            </Button>
          </Content>
        </PageSection>
      );
    }
    return this.props.children;
  }
}
import { usePortfolios, useGitHubUpdateStatus, useAppVersion } from './api/queries';
import { useAutoRefresh } from './hooks/useAutoRefresh';
import RefreshBanner from './components/RefreshBanner';
import PortfolioSelectPage from './pages/PortfolioSelectPage';
import DashboardPage from './pages/DashboardPage';
import TransactionsPage from './pages/TransactionsPage';
import TransactionImportPage from './pages/TransactionImportPage';
import PerformancePage from './pages/PerformancePage';
import HoldingsPage from './pages/HoldingsPage';
import ManualPricePage from './pages/ManualPricePage';
import AccountsSummaryPage from './pages/AccountsSummaryPage';
import AdminPage from './pages/AdminPage';
import SystemAdminPage from './pages/SystemAdminPage';
import GlobalConfigPage from './pages/GlobalConfigPage';
import CapitalGainsPage from './pages/CapitalGainsPage';
import RebalancingPage from './pages/RebalancingPage';
import TaxPage from './pages/TaxPage';
import MacroContextPage from './pages/MacroContextPage';
import IndicatorsPage from './pages/IndicatorsPage';

function AppNav({ portfolioId }: { portfolioId: string }) {
  const { t } = useTranslation();
  const location = useLocation();
  const { data: updateStatus } = useGitHubUpdateStatus();
  const hasUpdate = updateStatus?.status === 'update_available';
  const isPath = (path: string) => location.pathname === path;

  return (
    <Nav className="dark-sidebar-nav">
      <NavList>
        <NavItem isActive={isPath(`/portfolio/${portfolioId}/dashboard`)}>
          <RouterNavLink to={`/portfolio/${portfolioId}/dashboard`}>{t('nav.dashboard')}</RouterNavLink>
        </NavItem>
        <NavItem isActive={isPath(`/portfolio/${portfolioId}/positions`)}>
          <RouterNavLink to={`/portfolio/${portfolioId}/positions`}>{t('nav.positions')}</RouterNavLink>
        </NavItem>
        <NavItem isActive={isPath(`/portfolio/${portfolioId}/rebalancing`)}>
          <RouterNavLink to={`/portfolio/${portfolioId}/rebalancing`}>{t('nav.rebalancing')}</RouterNavLink>
        </NavItem>
        <NavItem isActive={isPath(`/portfolio/${portfolioId}/synthese`)}>
          <RouterNavLink to={`/portfolio/${portfolioId}/synthese`}>{t('nav.accounts')}</RouterNavLink>
        </NavItem>
        <NavItem isActive={isPath(`/portfolio/${portfolioId}/transactions`)}>
          <RouterNavLink to={`/portfolio/${portfolioId}/transactions`}>{t('nav.transactions')}</RouterNavLink>
        </NavItem>
        <NavItem isActive={isPath(`/portfolio/${portfolioId}/import`)}>
          <RouterNavLink to={`/portfolio/${portfolioId}/import`}>{t('nav.import')}</RouterNavLink>
        </NavItem>
        <NavItem isActive={isPath(`/portfolio/${portfolioId}/performance`)}>
          <RouterNavLink to={`/portfolio/${portfolioId}/performance`}>{t('nav.performance')}</RouterNavLink>
        </NavItem>
        <NavItem isActive={isPath(`/portfolio/${portfolioId}/prices`)}>
          <RouterNavLink to={`/portfolio/${portfolioId}/prices`}>{t('nav.manualPrices')}</RouterNavLink>
        </NavItem>
        <NavItem isActive={isPath(`/portfolio/${portfolioId}/pv`)}>
          <RouterNavLink to={`/portfolio/${portfolioId}/pv`}>{t('nav.capitalGains')}</RouterNavLink>
        </NavItem>
        <NavItem isActive={isPath(`/portfolio/${portfolioId}/fiscalite`)}>
          <RouterNavLink to={`/portfolio/${portfolioId}/fiscalite`}>{t('nav.taxation')}</RouterNavLink>
        </NavItem>
        <NavItem isActive={isPath(`/portfolio/${portfolioId}/macro-context`)}>
          <RouterNavLink to={`/portfolio/${portfolioId}/macro-context`}>{t('nav.macroContext')}</RouterNavLink>
        </NavItem>
        <NavItem isActive={isPath(`/portfolio/${portfolioId}/admin`)}>
          <RouterNavLink to={`/portfolio/${portfolioId}/admin`}>{t('nav.portfolioConfig')}</RouterNavLink>
        </NavItem>

        {/* ── Séparateur : configuration globale & administration ── */}
        <li aria-hidden="true" className="cmn-nav-separator">
          <span className="cmn-nav-separator-label">{t('nav.global')}</span>
        </li>

        <NavItem isActive={isPath('/config')}>
          <RouterNavLink to={`/config?from=${portfolioId}`}>{t('nav.globalConfig')}</RouterNavLink>
        </NavItem>
        <NavItem isActive={isPath('/indicators')}>
          <RouterNavLink to={`/indicators?from=${portfolioId}`}>{t('nav.indicators')}</RouterNavLink>
        </NavItem>
        <NavItem isActive={isPath('/system')}>
          <RouterNavLink to={`/system?from=${portfolioId}`}>
            {t('nav.systemAdmin')}
            {hasUpdate && (
              <span
                data-testid="update-badge"
                className="cmn-update-badge"
              />
            )}
          </RouterNavLink>
        </NavItem>
      </NavList>
    </Nav>
  );
}

// PatternFly's own `xl` breakpoint (--pf-v6-global--breakpoint--xl: 75rem).
const SIDEBAR_NARROW_BREAKPOINT_PX = 1200;

// How often to re-check window.innerWidth for the lifetime of the component (see the
// doc comment on useNarrowViewport for why a bounded startup window isn't enough).
const NARROW_CHECK_INTERVAL_MS = 500;

/**
 * PatternFly's Page component (isManagedSidebar) tracks "mobile" via a ResizeObserver
 * on its own container, measured once near mount — this races the native WebView2
 * launcher's asynchronous initial window-bounds call and never self-corrects if the
 * window isn't resized again after launch (issue #118: confirmed live that PatternFly's
 * internal isMobile flag stayed false even though window.innerWidth was genuinely
 * narrow). Track narrowness ourselves from window.innerWidth instead, and drive the
 * sidebar's visibility via a direct inline style (higher specificity than PatternFly's
 * own CSS, so it doesn't matter whether PatternFly's own isMobile ever gets detected
 * correctly).
 *
 * A single deferred re-check, and even a bounded 10s startup poll, both confirmed live
 * to still not be enough: window.innerWidth can stay wrong well past either window. The
 * native launcher does real blocking work at startup (Postgres init, migrations,
 * spawning the backend) before it's idle enough to process WM_SIZE and call PutBounds
 * with the real window bounds, and how long that takes isn't bounded or predictable
 * (e.g. slower under virtualization). There is also no guarantee WebView2 dispatches a
 * real 'resize' DOM event for a programmatic PutBounds call the way it does for an
 * end-user drag-resize, so the resize listener alone can't be trusted as a fallback
 * either. Poll for the component's entire lifetime instead of any bounded window — cheap
 * (React bails out of re-rendering when setState receives the same boolean value), and
 * the only way to be correct regardless of how long the native launcher takes to settle.
 */
function useNarrowViewport(): boolean {
  const [isNarrow, setIsNarrow] = useState(() => window.innerWidth < SIDEBAR_NARROW_BREAKPOINT_PX);
  useEffect(() => {
    const check = () => setIsNarrow(window.innerWidth < SIDEBAR_NARROW_BREAKPOINT_PX);
    check();
    const pollId = window.setInterval(check, NARROW_CHECK_INTERVAL_MS);
    window.addEventListener('resize', check);
    return () => {
      window.clearInterval(pollId);
      window.removeEventListener('resize', check);
    };
  }, []);
  return isNarrow;
}

function PortfolioLayout({ children }: { children: React.ReactNode }) {
  const { t } = useTranslation();
  const { portfolioId } = useParams<{ portfolioId: string }>();
  const navigate = useNavigate();
  const { data: allPortfolios = [] } = usePortfolios();
  useAutoRefresh(portfolioId);
  const isNarrow = useNarrowViewport();
  const [isSidebarOpen, setIsSidebarOpen] = useState(true);
  const toggleSidebar = useCallback(() => setIsSidebarOpen((open) => !open), []);

  const masthead = (
    <Masthead className="cmn-masthead">
      <MastheadMain>
        <MastheadToggle>
          <PageToggleButton
            isHamburgerButton
            aria-label={t('app.toggleSidebar')}
            className="sidebar-toggle-button"
            isSidebarOpen={isSidebarOpen}
            onSidebarToggle={toggleSidebar}
          />
        </MastheadToggle>
        <MastheadBrand><MastheadLogo className="cmn-masthead-logo">
          PIE Manager
        </MastheadLogo></MastheadBrand>
        <AppVersion />
      </MastheadMain>
      <MastheadContent>
        <div className="cmn-masthead-end"><LanguageSwitcher /></div>
      </MastheadContent>
    </Masthead>
  );

  return (
    <>
      <RefreshBanner />
    <Page
      masthead={masthead}
      sidebar={
        <PageSidebar
          className={isNarrow && isSidebarOpen ? 'dark-sidebar-container pie-sidebar-pushing' : 'dark-sidebar-container'}
          isSidebarOpen={isNarrow ? isSidebarOpen : true}
          style={isNarrow ? {
            transform: isSidebarOpen ? 'translateX(0)' : 'translateX(-100%)',
            opacity: isSidebarOpen ? 1 : 0,
            transition: 'transform 0.25s ease, opacity 0.25s ease',
          } : undefined}
        >
          <PageSidebarBody>
            {/* Portfolio switcher at top of sidebar */}
            <div className="cmn-switcher">
              <div className="cmn-switcher-label">
                {t('nav.portfolio')}
              </div>
              <FormSelect
                value={portfolioId}
                onChange={(_e, val) => val !== portfolioId && navigate(`/portfolio/${val}/dashboard`)}
                aria-label={t('nav.switchPortfolio')}
                className="portfolio-switcher-select"
              >
                {allPortfolios.map(p => (
                  <FormSelectOption key={p.id} value={String(p.id)} label={p.name}
                    className="cmn-switcher-option" />
                ))}
              </FormSelect>
              <Button variant="link" size="sm" className="cmn-manage-portfolios-btn"
                onClick={() => navigate('/portfolios')}>
                {t('nav.managePortfolios')}
              </Button>
            </div>
            <AppNav portfolioId={portfolioId!} />
          </PageSidebarBody>
        </PageSidebar>
      }
      skipToContent={<SkipToContent href="#main-content">{t('app.skipToContent')}</SkipToContent>}
    >
      {children}
    </Page>
    </>
  );
}

function RootLayout() {
  const masthead = (
    <Masthead className="cmn-masthead">
      <MastheadMain>
        <MastheadBrand><MastheadLogo className="cmn-masthead-logo">
          PIE Manager
        </MastheadLogo></MastheadBrand>
        <AppVersion />
      </MastheadMain>
      <MastheadContent>
        <div className="cmn-masthead-end"><LanguageSwitcher /></div>
      </MastheadContent>
    </Masthead>
  );
  return (
    <Page masthead={masthead}>
      <PortfolioSelectPage />
    </Page>
  );
}

function GlobalLayout({ title, children }: { title: string; children: React.ReactNode }) {
  const { t } = useTranslation();
  const [searchParams] = useSearchParams();
  const fromPortfolioId = searchParams.get('from');
  const navigate = useNavigate();

  const masthead = (
    <Masthead className="cmn-masthead">
      <MastheadMain>
        <div className="cmn-global-header">
          <button
            onClick={() => fromPortfolioId
              ? navigate(`/portfolio/${fromPortfolioId}/dashboard`)
              : navigate('/')}
            className="cmn-back-btn"
            onMouseEnter={e => (e.currentTarget.style.background = 'rgba(255,255,255,0.12)')}
            onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
            title={fromPortfolioId ? t('app.backToPortfolio') : t('app.backToHome')}
          >
            {t('app.back')}
          </button>
          <MastheadBrand><MastheadLogo className="cmn-masthead-logo cmn-masthead-logo--global">
            PIE Manager
          </MastheadLogo></MastheadBrand>
          <span className="cmn-global-title">
            — {title}
          </span>
          <div className="cmn-spacer" />
          <AppVersion />
        </div>
      </MastheadMain>
      <MastheadContent>
        <div className="cmn-masthead-end"><LanguageSwitcher /></div>
      </MastheadContent>
    </Masthead>
  );
  return <Page masthead={masthead}>{children}</Page>;
}

function SystemLayout({ children }: { children: React.ReactNode }) {
  const { t } = useTranslation();
  return <GlobalLayout title={t('nav.systemAdmin')}>{children}</GlobalLayout>;
}

function PortfolioRoutes() {
  const { portfolioId } = useParams<{ portfolioId: string }>();
  return (
    <PortfolioLayout>
      <Routes>
        <Route path="dashboard" element={<DashboardPage />} />
        <Route path="positions" element={<HoldingsPage />} />
        <Route path="rebalancing" element={<RebalancingPage />} />
        <Route path="transactions" element={<TransactionsPage />} />
        <Route path="import" element={<TransactionImportPage />} />
        <Route path="performance" element={<PerformancePage />} />
        <Route path="prices" element={<ManualPricePage />} />
        <Route path="synthese" element={<AccountsSummaryPage />} />
        <Route path="pv" element={<CapitalGainsPage />} />
        <Route path="fiscalite" element={<TaxPage />} />
        <Route path="macro-context" element={<MacroContextPage />} />
        <Route path="admin" element={<AdminPage />} />
        <Route path="*" element={<Navigate to={`/portfolio/${portfolioId}/dashboard`} replace />} />
      </Routes>
    </PortfolioLayout>
  );
}

function ConfigLayout({ children }: { children: React.ReactNode }) {
  const { t } = useTranslation();
  return <GlobalLayout title={t('nav.globalConfig')}>{children}</GlobalLayout>;
}

function IndicatorsLayout({ children }: { children: React.ReactNode }) {
  const { t } = useTranslation();
  return <GlobalLayout title={t('nav.indicators')}>{children}</GlobalLayout>;
}

export default function App() {
  const { i18n: { language } } = useTranslation();
  // Remount the whole tree on a language change, so memoised labels and formatted figures
  // (charts, tables) are rebuilt in the new language. Cached queries are kept.
  return (
    <ErrorBoundary key={language}>
      <Routes>
        <Route path="/" element={<Navigate to="/portfolios" replace />} />
        <Route path="/portfolios" element={<RootLayout />} />
        <Route path="/portfolio/:portfolioId/*" element={<PortfolioRoutes />} />
        <Route path="/config" element={<ConfigLayout><GlobalConfigPage /></ConfigLayout>} />
        <Route path="/indicators" element={<IndicatorsLayout><IndicatorsPage /></IndicatorsLayout>} />
        <Route path="/system" element={<SystemLayout><SystemAdminPage /></SystemLayout>} />
      </Routes>
    </ErrorBoundary>
  );
}
