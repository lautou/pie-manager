// SPDX-License-Identifier: AGPL-3.0-or-later
import { useLocation, NavLink as RouterNavLink } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Nav, NavItem, NavList } from '@patternfly/react-core';
import UpdateBadge from '../components/UpdateBadge';
import { GLOBAL_PAGES } from './globalPages';
import '../components/common.css';

/** The portfolio-scoped pages, in sidebar order: route segment under /portfolio/:id and label key. */
const PORTFOLIO_NAV_ITEMS: { path: string; labelKey: string }[] = [
  { path: 'dashboard', labelKey: 'nav.dashboard' },
  { path: 'positions', labelKey: 'nav.positions' },
  { path: 'rebalancing', labelKey: 'nav.rebalancing' },
  { path: 'synthese', labelKey: 'nav.accounts' },
  { path: 'transactions', labelKey: 'nav.transactions' },
  { path: 'import', labelKey: 'nav.import' },
  { path: 'performance', labelKey: 'nav.performance' },
  { path: 'prices', labelKey: 'nav.manualPrices' },
  { path: 'pv', labelKey: 'nav.capitalGains' },
  { path: 'fiscalite', labelKey: 'nav.taxation' },
  { path: 'macro-context', labelKey: 'nav.macroContext' },
  { path: 'admin', labelKey: 'nav.portfolioConfig' },
];

/** The sidebar navigation: the portfolio's pages, then the global pages (which remember it via ?from=). */
export default function AppNav({ portfolioId }: { portfolioId: string }) {
  const { t } = useTranslation();
  const location = useLocation();
  const isPath = (path: string) => location.pathname === path;

  return (
    <Nav className="dark-sidebar-nav">
      <NavList>
        {PORTFOLIO_NAV_ITEMS.map(({ path, labelKey }) => (
          <NavItem key={path} isActive={isPath(`/portfolio/${portfolioId}/${path}`)}>
            <RouterNavLink to={`/portfolio/${portfolioId}/${path}`}>{t(labelKey)}</RouterNavLink>
          </NavItem>
        ))}

        {/* Separator: the app-wide pages */}
        <li aria-hidden="true" className="cmn-nav-separator">
          <span className="cmn-nav-separator-label">{t('nav.global')}</span>
        </li>

        {GLOBAL_PAGES.map(({ path, labelKey, updateBadge }) => (
          <NavItem key={path} isActive={isPath(path)}>
            <RouterNavLink to={`${path}?from=${portfolioId}`}>
              {t(labelKey)}
              {updateBadge && <UpdateBadge />}
            </RouterNavLink>
          </NavItem>
        ))}
      </NavList>
    </Nav>
  );
}
