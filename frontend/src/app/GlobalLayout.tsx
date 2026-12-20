// SPDX-License-Identifier: AGPL-3.0-or-later
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Page } from '@patternfly/react-core';
import AppMasthead from './AppMasthead';

/**
 * The shell of the global pages (configuration, indicators, system): a masthead with the page
 * title and a back button to the portfolio named by ?from= (or home), no sidebar.
 */
export default function GlobalLayout({ title, children }: { title: string; children: React.ReactNode }) {
  const { t } = useTranslation();
  const [searchParams] = useSearchParams();
  const fromPortfolioId = searchParams.get('from');
  const navigate = useNavigate();

  const back = (
    <button
      onClick={() => navigate(fromPortfolioId ? `/portfolio/${fromPortfolioId}/dashboard` : '/')}
      className="cmn-back-btn"
      title={fromPortfolioId ? t('app.backToPortfolio') : t('app.backToHome')}
    >
      {t('app.back')}
    </button>
  );
  return <Page masthead={<AppMasthead start={back} title={title} />}>{children}</Page>;
}
