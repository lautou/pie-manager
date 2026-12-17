// SPDX-License-Identifier: AGPL-3.0-or-later
import { Navigate, Route, Routes, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';

import ErrorBoundary from './app/ErrorBoundary';
import GlobalLayout from './app/GlobalLayout';
import PortfolioLayout from './app/PortfolioLayout';
import RootLayout from './app/RootLayout';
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
