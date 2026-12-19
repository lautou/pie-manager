// SPDX-License-Identifier: AGPL-3.0-or-later
import { useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Button,
  FormSelect, FormSelectOption,
  Masthead,
  MastheadLogo,
  MastheadMain,
  MastheadContent,
  MastheadToggle, MastheadBrand,
  Page,
  PageSidebar,
  PageSidebarBody,
  PageToggleButton,
  SkipToContent,
} from '@patternfly/react-core';
import { useCallback, useState } from 'react';
import { usePortfolios } from '../api/queries';
import { useAutoRefresh } from '../hooks/useAutoRefresh';
import RefreshBanner from '../components/RefreshBanner';
import LanguageSwitcher from '../components/LanguageSwitcher';
import AppVersion from './AppVersion';
import AppNav from './AppNav';
import { useNarrowViewport } from './useNarrowViewport';
import '../components/common.css';

/**
 * The shell of every portfolio page: masthead with the sidebar toggle, and a sidebar holding
 * the portfolio switcher and the navigation. The toggle opens and closes the sidebar at every
 * width. Above PatternFly's `xl` breakpoint, PatternFly's own `pf-m-collapsed` class does it;
 * below it, an inline style does (useNarrowViewport), never PatternFly's own mobile detection
 * (issue #118).
 */
export default function PortfolioLayout({ children }: { children: React.ReactNode }) {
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
          isSidebarOpen={isSidebarOpen}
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
