// SPDX-License-Identifier: AGPL-3.0-or-later
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Masthead,
  MastheadLogo,
  MastheadMain,
  MastheadContent,
  MastheadBrand,
  Page,
} from '@patternfly/react-core';
import LanguageSwitcher from '../components/LanguageSwitcher';
import AppVersion from './AppVersion';
import '../components/common.css';

/**
 * The shell of the global pages (configuration, indicators, system): a masthead with the page
 * title and a back button to the portfolio named by ?from= (or home), no sidebar.
 */
export default function GlobalLayout({ title, children }: { title: string; children: React.ReactNode }) {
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
